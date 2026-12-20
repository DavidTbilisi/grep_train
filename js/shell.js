// Shell - a tiny, pure simulator of grep and common log analysis tools.
// No DOM access, so it can be unit-tested in Node (see tests/shell.test.mjs).
//
// Supported: grep, cat, head, tail, wc, sort, uniq, cut, awk, ls, find, and
// on a folder tree chmod, chown, umask, touch, mkdir; joined with pipes (|),
// ; and &&, with single/double quotes and * ? [...] globs.
//
// `files` maps a path ("src/app.js") to its content. find challenges also pass
// a `tree`: every entry [{ path, type: "f"|"d"|"l", mmin, target, mode, owner,
// group }] with "." as the root, mmin = minutes since the last change, target =
// a symlink's target, mode = permission bits (0o640).

import { compileAwk, AwkError } from "./awk.js";

const TOOLS = {
  grep: { flags: ["-A", "-B", "-C", "-c", "-E", "-H", "-h", "-i", "-l", "-n", "-o", "-v", "-w"], run: grep },
  cat: { flags: ["-n"], run: cat },
  head: { flags: ["-n"], run: head },
  tail: { flags: ["-n"], run: tail },
  wc: { flags: ["-c", "-l", "-w"], run: wc },
  sort: { flags: ["-k", "-n", "-r", "-t", "-u"], run: sort },
  uniq: { flags: ["-c", "-d", "-u"], run: uniq },
  cut: { flags: ["-c", "-d", "-f"], run: cut },
  awk: { flags: ["-F"], run: awk },
  ls: { flags: ["-l", "-d", "-a"], run: ls },
  chmod: { flags: ["-v", "-c"], run: chmod },
  chown: { flags: ["-v"], run: chown },
  umask: { flags: ["-S"], run: umask },
  touch: { flags: [], run: (args, ctx) => create("touch", "f", args, ctx) },
  mkdir: { flags: ["-p"], run: (args, ctx) => create("mkdir", "d", args, ctx) },
  find: {
    flags: ["-name", "-iname", "-type", "-size", "-empty", "-mtime", "-mmin", "-maxdepth", "-mindepth", "-perm", "-not", "-exec", "-print"],
    run: find,
  },
};

class ShellError extends Error {}

// ---------- Parsing ----------

// Split a command line into pipelines (joined by ; or &&), each a list of
// stages of words, honoring quotes.
function parseCommandLine(line) {
  const pipelines = [[[]]];
  let stages = pipelines[0];
  let word = null; // { text, quoted }
  const push = () => {
    if (word) stages[stages.length - 1].push(word);
    word = null;
  };

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (/\s/.test(ch)) {
      push();
    } else if (ch === "|") {
      push();
      stages.push([]);
    } else if (ch === ";" || (ch === "&" && line[i + 1] === "&")) {
      push();
      if (ch === "&") i++;
      if (stages.length === 1 && stages[0].length === 0) throw new ShellError(`syntax error near unexpected token \`${ch === ";" ? ";" : "&&"}'`);
      stages = [[]];
      pipelines.push(stages);
    } else if (ch === "&") {
      throw new ShellError("this shell doesn't run commands in the background (&)");
    } else if (ch === "'" || ch === '"') {
      word = word || { text: "", quoted: false };
      word.quoted = true;
      const end = line.indexOf(ch, i + 1);
      if (end === -1) throw new ShellError(`unexpected end of input: missing closing ${ch}`);
      let part = line.slice(i + 1, end);
      if (ch === '"') part = part.replace(/\\(["\\$`])/g, "$1");
      word.text += part;
      i = end;
    } else if (ch === "\\" && i + 1 < line.length) {
      word = word || { text: "", quoted: false };
      word.quoted = true;
      word.text += line[++i];
    } else {
      word = word || { text: "", quoted: false };
      word.text += ch;
    }
  }
  push();

  // A trailing ; is fine (ls;).
  if (pipelines.length > 1 && stages.length === 1 && stages[0].length === 0) pipelines.pop();
  if (pipelines.some((p) => p.some((s) => s.length === 0))) {
    throw new ShellError("syntax error near unexpected token `|'");
  }
  return pipelines;
}

// Like bash: * ? [...] don't cross a /, and the matches come back sorted.
function expandGlobs(words, files, tree) {
  const names = [...new Set([...Object.keys(files), ...(tree || []).map((e) => e.path)])].sort();
  return words.flatMap(({ text, quoted }) => {
    if (quoted || !/[*?]|\[.+\]/.test(text)) return [text];
    const re = globToRegex(text, false, "[^/]");
    const matches = names.filter((n) => re.test(n));
    return matches.length ? matches : [text];
  });
}

// Generic option parser. `spec` maps single-letter flags to true (boolean)
// or "value" (takes an argument, either attached like -n5 or separate).
function parseOptions(cmd, args, spec) {
  const opts = {};
  const operands = [];
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      i++;
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      if (spec.stopAtOperand) break;
      operands.push(arg);
      continue;
    }
    // head -5 / tail -5 shorthand
    if (spec.n === "value" && /^-\d+$/.test(arg)) {
      opts.n = arg.slice(1);
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const flag = arg[j];
      if (!(flag in spec)) throw new ShellError(`${cmd}: invalid option -- '${flag}'`);
      if (spec[flag] === "value") {
        let value = arg.slice(j + 1);
        if (!value) {
          if (i + 1 >= args.length) throw new ShellError(`${cmd}: option requires an argument -- '${flag}'`);
          value = args[++i];
        }
        opts[flag] = value;
        break;
      }
      opts[flag] = true;
    }
  }
  operands.push(...args.slice(i));
  return { opts, operands };
}

// ---------- Helpers ----------

function toLines(text) {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// Resolve inputs: named files, or piped stdin. Returns [{ name, lines }].
function readInputs(cmd, names, ctx) {
  if (names.length === 0) {
    if (ctx.stdin === null) {
      throw new ShellError(`${cmd}: missing file name (try: ${cmd} ... ${Object.keys(ctx.files)[0] || "file"})`);
    }
    return [{ name: "(standard input)", lines: ctx.stdin }];
  }
  return names.map((name) => {
    const path = resolveFile(name, ctx);
    if (path === null) throw new ShellError(`${cmd}: ${name}: No such file or directory`);
    return { name, lines: toLines(ctx.files[path]) };
  });
}

// "./src/app.js" -> "src/app.js"; "." stays ".".
const cleanPath = (path) => path.replace(/\/{2,}/g, "/").replace(/^(\.\/)+/, "").replace(/(.)\/$/, "$1") || ".";
const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".");
const baseOf = (path) => path.slice(path.lastIndexOf("/") + 1);

// The files key a name refers to, following a symlink; null if there is none.
function resolveFile(name, ctx) {
  let path = cleanPath(name);
  const link = ctx.tree?.find((e) => e.path === path && e.type === "l");
  if (link) path = cleanPath(parentOf(path) === "." ? link.target : `${parentOf(path)}/${link.target}`);
  return path in ctx.files ? path : null;
}

function toInt(cmd, value, what) {
  if (!/^\d+$/.test(String(value))) throw new ShellError(`${cmd}: invalid ${what}: '${value}'`);
  return parseInt(value, 10);
}

// Convert a POSIX basic/extended regex into a JavaScript RegExp source.
function posixToJs(pattern, extended) {
  const CLASSES = {
    alpha: "a-zA-Z", digit: "0-9", alnum: "a-zA-Z0-9", upper: "A-Z", lower: "a-z",
    space: " \\t\\r\\n\\v\\f", blank: " \\t", punct: "!-\\/:-@\\[-`{-~", xdigit: "0-9A-Fa-f",
  };
  // In BRE these characters are literal unless backslash-escaped; in ERE the reverse.
  const SPECIAL = "(){}|+?";
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "[") {
      let j = i + 1;
      let cls = "[";
      if (pattern[j] === "^") {
        cls += "^";
        j++;
      }
      if (pattern[j] === "]") {
        cls += "\\]";
        j++;
      }
      while (j < pattern.length && pattern[j] !== "]") {
        const named = pattern.slice(j).match(/^\[:(\w+):\]/);
        if (named && CLASSES[named[1]]) {
          cls += CLASSES[named[1]];
          j += named[0].length;
        } else {
          cls += pattern[j] === "\\" || pattern[j] === "[" ? "\\" + pattern[j] : pattern[j];
          j++;
        }
      }
      if (j >= pattern.length) throw new ShellError("grep: Unmatched [, [^, [:, [., or [=");
      out += cls + "]";
      i = j;
    } else if (ch === "\\" && i + 1 < pattern.length) {
      const next = pattern[++i];
      if (next === "<" || next === ">") out += "\\b";
      else if (!extended && SPECIAL.includes(next)) out += next;
      else out += "\\" + next;
    } else if (!extended && SPECIAL.includes(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
  }
  return out;
}

function compileRegex(cmd, pattern, { extended, ignoreCase, wholeWord, global }) {
  let source = posixToJs(pattern, extended);
  if (wholeWord) source = `(?<!\\w)(?:${source})(?!\\w)`;
  try {
    return new RegExp(source, (ignoreCase ? "i" : "") + (global ? "g" : ""));
  } catch {
    throw new ShellError(`${cmd}: invalid regular expression: ${pattern}`);
  }
}

// ---------- Tools ----------

function grep(args, ctx) {
  const { opts, operands } = parseOptions("grep", args, {
    A: "value", B: "value", C: "value", c: true, E: true, H: true, h: true,
    i: true, l: true, n: true, o: true, v: true, w: true,
  });
  if (operands.length === 0) throw new ShellError("grep: missing search pattern (usage: grep [OPTION]... PATTERN [FILE]...)");
  const [pattern, ...names] = operands;
  const inputs = readInputs("grep", names, ctx);

  const regex = compileRegex("grep", pattern, {
    extended: opts.E, ignoreCase: opts.i, wholeWord: opts.w, global: opts.o,
  });
  const before = toInt("grep", opts.B ?? opts.C ?? 0, "context length");
  const after = toInt("grep", opts.A ?? opts.C ?? 0, "context length");
  const showName = !opts.h && (opts.H || inputs.length > 1);

  const out = [];
  let lastPrinted = null; // { input, index } for "--" group separators

  for (const input of inputs) {
    const matched = input.lines.map((line) => {
      regex.lastIndex = 0;
      return regex.test(line) !== Boolean(opts.v);
    });
    const count = matched.filter(Boolean).length;

    if (opts.l) {
      if (count) out.push(input.name);
      continue;
    }
    if (opts.c) {
      out.push(showName ? `${input.name}:${count}` : String(count));
      continue;
    }

    const prefix = (index, sep) =>
      (showName ? input.name + sep : "") + (opts.n ? index + 1 + sep : "");

    if (opts.o) {
      if (opts.v) continue; // GNU grep prints nothing for -o -v
      input.lines.forEach((line, index) => {
        if (!matched[index]) return;
        regex.lastIndex = 0;
        for (const m of line.matchAll(regex)) {
          if (m[0]) out.push(prefix(index, ":") + m[0]);
        }
      });
      continue;
    }

    const show = new Set();
    matched.forEach((isMatch, index) => {
      if (!isMatch) return;
      for (let k = Math.max(0, index - before); k <= Math.min(input.lines.length - 1, index + after); k++) {
        show.add(k);
      }
    });
    [...show].sort((a, b) => a - b).forEach((index) => {
      const hasContext = before || after;
      if (hasContext && lastPrinted && (lastPrinted.input !== input || index > lastPrinted.index + 1)) {
        out.push("--");
      }
      out.push(prefix(index, matched[index] ? ":" : "-") + input.lines[index]);
      lastPrinted = { input, index };
    });
  }
  return out;
}

function cat(args, ctx) {
  const { opts, operands } = parseOptions("cat", args, { n: true });
  const lines = readInputs("cat", operands, ctx).flatMap((input) => input.lines);
  return opts.n ? lines.map((line, i) => `${String(i + 1).padStart(6)}\t${line}`) : lines;
}

function headOrTail(cmd, args, ctx, take) {
  const { opts, operands } = parseOptions(cmd, args, { n: "value" });
  const n = toInt(cmd, opts.n ?? 10, "number of lines");
  const inputs = readInputs(cmd, operands, ctx);
  return inputs.flatMap((input, i) => {
    const lines = take(input.lines, n);
    if (inputs.length === 1) return lines;
    return [...(i > 0 ? [""] : []), `==> ${input.name} <==`, ...lines];
  });
}

function head(args, ctx) {
  return headOrTail("head", args, ctx, (lines, n) => lines.slice(0, n));
}

function tail(args, ctx) {
  return headOrTail("tail", args, ctx, (lines, n) => (n === 0 ? [] : lines.slice(-n)));
}

function wc(args, ctx) {
  const { opts, operands } = parseOptions("wc", args, { l: true, w: true, c: true });
  const fields = opts.l || opts.w || opts.c ? ["l", "w", "c"].filter((f) => opts[f]) : ["l", "w", "c"];
  const inputs = readInputs("wc", operands, ctx);

  const rows = inputs.map((input) => ({
    name: operands.length ? input.name : "",
    l: input.lines.length,
    w: input.lines.reduce((sum, line) => sum + line.split(/\s+/).filter(Boolean).length, 0),
    c: input.lines.reduce((sum, line) => sum + new TextEncoder().encode(line).length + 1, 0),
  }));
  if (rows.length > 1) {
    rows.push(rows.reduce((t, r) => ({ name: "total", l: t.l + r.l, w: t.w + r.w, c: t.c + r.c }),
      { name: "total", l: 0, w: 0, c: 0 }));
  }
  const single = rows.length === 1 && fields.length === 1;
  const width = single ? 0 : Math.max(...rows.flatMap((r) => fields.map((f) => String(r[f]).length)));
  return rows.map((r) =>
    [...fields.map((f) => String(r[f]).padStart(width)), r.name].filter((s) => s !== "").join(" ")
  );
}

function sort(args, ctx) {
  const { opts, operands } = parseOptions("sort", args, { k: "value", n: true, r: true, t: "value", u: true });
  const lines = readInputs("sort", operands, ctx).flatMap((input) => input.lines);

  let keyOf = (line) => line;
  if (opts.k) {
    const m = String(opts.k).match(/^(\d+)(?:,(\d+))?$/);
    if (!m) throw new ShellError(`sort: invalid key: '${opts.k}'`);
    const start = parseInt(m[1], 10) - 1;
    const end = m[2] ? parseInt(m[2], 10) : undefined;
    keyOf = (line) => {
      const parts = opts.t ? line.split(opts.t) : line.trim().split(/\s+/);
      return parts.slice(start, end).join(opts.t || " ");
    };
  }
  const num = (s) => parseFloat(s.trim().match(/^-?\d*\.?\d*/)[0]) || 0;
  const byteCmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const keyCmp = (a, b) => (opts.n ? num(a) - num(b) : byteCmp(a, b));

  // Like GNU sort: compare keys, then fall back to the whole line.
  const sorted = [...lines].sort((a, b) => {
    const result = keyCmp(keyOf(a), keyOf(b)) || byteCmp(a, b);
    return opts.r ? -result : result;
  });
  if (!opts.u) return sorted;
  return sorted.filter((line, i) => i === 0 || keyCmp(keyOf(line), keyOf(sorted[i - 1])) !== 0);
}

function uniq(args, ctx) {
  const { opts, operands } = parseOptions("uniq", args, { c: true, d: true, u: true });
  const lines = readInputs("uniq", operands, ctx).flatMap((input) => input.lines);
  const groups = [];
  for (const line of lines) {
    const last = groups[groups.length - 1];
    if (last && last.line === line) last.count++;
    else groups.push({ line, count: 1 });
  }
  return groups
    .filter((g) => (!opts.d || g.count > 1) && (!opts.u || g.count === 1))
    .map((g) => (opts.c ? `${String(g.count).padStart(7)} ${g.line}` : g.line));
}

function parseRanges(cmd, list) {
  return String(list).split(",").map((part) => {
    const m = part.match(/^(\d*)(-?)(\d*)$/);
    if (!m || (!m[1] && !m[3])) throw new ShellError(`${cmd}: invalid field or character list: '${list}'`);
    const from = m[1] ? parseInt(m[1], 10) : 1;
    const to = m[2] ? (m[3] ? parseInt(m[3], 10) : Infinity) : from;
    return [from, to];
  });
}

function cut(args, ctx) {
  const { opts, operands } = parseOptions("cut", args, { c: "value", d: "value", f: "value" });
  if (!opts.f && !opts.c) throw new ShellError("cut: you must specify a list of fields (-f) or characters (-c)");
  const delim = opts.d ?? "\t";
  if (delim.length !== 1) throw new ShellError("cut: the delimiter must be a single character");
  const ranges = parseRanges("cut", opts.f ?? opts.c);
  const pick = (items) => items.filter((_, i) => ranges.some(([from, to]) => i + 1 >= from && i + 1 <= to));

  const lines = readInputs("cut", operands, ctx).flatMap((input) => input.lines);
  if (opts.c) return lines.map((line) => pick([...line]).join(""));
  return lines.map((line) => (line.includes(delim) ? pick(line.split(delim)).join(delim) : line));
}

// awk: see awk.js for what the interpreter supports.
function awk(args, ctx) {
  const { opts, operands } = parseOptions("awk", args, { F: "value", stopAtOperand: true });
  if (operands.length === 0) throw new ShellError("awk: missing program (try: awk '{print $1}' file)");
  const [program, ...names] = operands;
  const fs = opts.F === undefined ? " " : opts.F === "t" || opts.F === "\\t" ? "\t" : opts.F;
  try {
    const run = compileAwk(program, (pattern) => compileRegex("awk", pattern, { extended: true }));
    const lines = run.readsInput ? readInputs("awk", names, ctx).flatMap((input) => input.lines) : [];
    return run(lines, { fs });
  } catch (e) {
    if (e instanceof AwkError) throw new ShellError(`awk: ${e.message}`);
    throw e;
  }
}

// ---------- The folder tree: listing and permissions ----------

const entryAt = (ctx, name) => ctx.tree?.find((e) => e.path === cleanPath(name));
const childrenOf = (ctx, path) =>
  ctx.tree.filter((e) => e.path !== "." && parentOf(e.path) === path).sort((a, b) => (a.path < b.path ? -1 : 1));
// shortcut: a folder is 4096 bytes as on ext4; other filesystems differ, so templates pair -size with -type f.
const sizeOf = (e, ctx) => (e.type === "f" ? new TextEncoder().encode(ctx.files[e.path]).length : e.type === "l" ? e.target.length : 4096);
const modeOf = (e) => e.mode ?? (e.type === "d" ? 0o755 : e.type === "l" ? 0o777 : 0o644);
const rwx = (mode) => [6, 3, 0].map((s) => ((mode >> s) & 4 ? "r" : "-") + ((mode >> s) & 2 ? "w" : "-") + ((mode >> s) & 1 ? "x" : "-")).join("");
const octal = (mode) => mode.toString(8).padStart(4, "0");

// The entry a name means, following a symlink (chmod and chown act on the target).
function targetOf(ctx, cmd, name) {
  let e = entryAt(ctx, name);
  if (e?.type === "l") e = entryAt(ctx, parentOf(e.path) === "." ? e.target : `${parentOf(e.path)}/${e.target}`);
  if (!e) throw new ShellError(`${cmd}: cannot access '${name}': No such file or directory`);
  return e;
}

// ls -l dates: a fixed "now", so expected output never depends on the clock.
const NOW = Date.UTC(2024, 5, 1, 12, 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function longListing(rows, ctx) {
  const cells = rows.map(({ e, name }) => {
    const d = new Date(NOW - e.mmin * 60000);
    const date = `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
    const links = e.type === "d" ? 2 + childrenOf(ctx, e.path).filter((c) => c.type === "d").length : 1;
    return [(e.type === "f" ? "-" : e.type) + rwx(modeOf(e)), String(links), e.owner ?? "alice", e.group ?? "dev",
      String(sizeOf(e, ctx)), date, name + (e.type === "l" ? ` -> ${e.target}` : "")];
  });
  const width = (i) => Math.max(...cells.map((c) => c[i].length));
  return cells.map((c) => [c[0], c[1].padStart(width(1)), c[2].padEnd(width(2)), c[3].padEnd(width(3)), c[4].padStart(width(4)), c[5], c[6]].join(" "));
}
const pad2 = (n) => String(n).padStart(2, "0");

// shortcut: no "total" line in ls -l; -a adds . and .. (there are no dotfiles), and .. of the top folder is itself.
function ls(args, ctx) {
  const { opts, operands } = parseOptions("ls", args, { l: true, a: true, d: true });
  if (!ctx.tree) {
    if (opts.l || opts.d) throw new ShellError("ls: -l and -d need a folder tree: try them in a find or permissions challenge");
    return Object.keys(ctx.files);
  }
  const names = operands.length ? operands : ["."];
  const show = (rows) => (opts.l ? longListing(rows, ctx) : rows.map((row) => row.name));
  const entries = names.map((name) => {
    const e = entryAt(ctx, name);
    if (!e) throw new ShellError(`ls: cannot access '${name}': No such file or directory`);
    return { e, name };
  });
  const isDir = ({ e }) => e.type === "d" && !opts.d;
  const out = show(entries.filter((row) => !isDir(row)).sort((a, b) => (a.name < b.name ? -1 : 1)));
  for (const row of entries.filter(isDir)) {
    if (out.length) out.push("");
    if (names.length > 1) out.push(`${row.name}:`);
    const dots = opts.a ? [{ e: row.e, name: "." }, { e: entryAt(ctx, parentOf(row.e.path)) ?? row.e, name: ".." }] : [];
    out.push(...show([...dots, ...childrenOf(ctx, row.e.path).map((e) => ({ e, name: baseOf(e.path) }))]));
  }
  return out;
}

const WHO = { u: 0o700, g: 0o070, o: 0o007, a: 0o777 };

/**
 * A chmod mode applied to `mode`: octal (640) or symbolic (u+x,g-w, go=, g=u).
 * Symbolic clauses with no u/g/o/a only touch the bits the umask allows.
 */
function applyMode(cmd, spec, mode, isDir, umask) {
  if (/^0?[0-7]{3}$/.test(spec)) return parseInt(spec, 8);
  if (/^[0-7]+$/.test(spec)) throw new ShellError(`${cmd}: use three digits like 640 (setuid, setgid, and sticky bits aren't part of this practice)`);
  for (const clause of spec.split(",")) {
    const m = clause.match(/^([ugoa]*)((?:[-+=](?:[ugo]|[rwxX]*))+)$/);
    if (!m) throw new ShellError(`${cmd}: invalid mode: '${spec}'`);
    const who = m[1] ? [...m[1]].reduce((bits, c) => bits | WHO[c], 0) : 0o777;
    const allowed = m[1] ? who : who & ~umask;
    for (const [, op, perms] of m[2].matchAll(/([-+=])([ugo]|[rwxX]*)/g)) {
      let bits = /^[ugo]$/.test(perms)
        ? ((mode >> { u: 6, g: 3, o: 0 }[perms]) & 7) * 0o111
        : [...perms].reduce((b, c) => b | ({ r: 0o444, w: 0o222, x: 0o111 }[c] ?? (isDir || mode & 0o111 ? 0o111 : 0)), 0);
      bits &= allowed;
      mode = op === "+" ? mode | bits : op === "-" ? mode & ~bits : (mode & ~who) | bits;
    }
  }
  return mode;
}

// chmod [-v|-c] MODE FILE... (-v reports every file, -c only changed ones)
function chmod(args, ctx) {
  if (!ctx.tree) throw new ShellError("chmod: there are no permissions here: try a permissions challenge");
  const flags = args.filter((a) => /^-[vc]+$/.test(a)).join("");
  const [spec, ...names] = args.filter((a) => !/^-[vc]+$/.test(a));
  if (!names.length) throw new ShellError(spec ? `chmod: missing operand after '${spec}'` : "chmod: missing operand");
  return names.flatMap((name) => {
    const e = targetOf(ctx, "chmod", name);
    const before = modeOf(e);
    e.mode = applyMode("chmod", spec, before, e.type === "d", ctx.state.umask);
    if (e.mode !== before && (flags.includes("v") || flags.includes("c"))) {
      return [`mode of '${name}' changed from ${octal(before)} (${rwx(before)}) to ${octal(e.mode)} (${rwx(e.mode)})`];
    }
    return flags.includes("v") ? [`mode of '${name}' retained as ${octal(before)} (${rwx(before)})`] : [];
  });
}

// chown [-v] OWNER[:GROUP] FILE...  (simulated: anyone may give files away here)
function chown(args, ctx) {
  if (!ctx.tree) throw new ShellError("chown: there are no owners here: try a permissions challenge");
  const verbose = args.includes("-v");
  const [spec, ...names] = args.filter((a) => a !== "-v");
  const m = String(spec).match(/^([a-z_][\w-]*)?(?::([a-z_][\w-]*))?$/);
  if (!m || (!m[1] && !m[2])) throw new ShellError(`chown: invalid user: '${spec}'`);
  if (!names.length) throw new ShellError(`chown: missing operand after '${spec}'`);
  return names.flatMap((name) => {
    const e = targetOf(ctx, "chown", name);
    const before = `${e.owner ?? "alice"}:${e.group ?? "dev"}`;
    e.owner = m[1] ?? e.owner;
    e.group = m[2] ?? e.group;
    const after = `${e.owner ?? "alice"}:${e.group ?? "dev"}`;
    if (!verbose) return [];
    return [after === before ? `ownership of '${name}' retained as ${before}` : `changed ownership of '${name}' from ${before} to ${after}`];
  });
}

// umask, umask -S, umask 027, umask u=rwx,g=rx,o=
function umask(args, ctx) {
  const symbolic = args[0] === "-S";
  const [spec] = symbolic ? args.slice(1) : args;
  if (spec !== undefined) {
    if (/^0?[0-7]{3}$/.test(spec)) ctx.state.umask = parseInt(spec, 8);
    else ctx.state.umask = ~applyMode("umask", spec, ~ctx.state.umask & 0o777, true, 0) & 0o777;
    return [];
  }
  if (!symbolic) return [octal(ctx.state.umask)];
  const allowed = ~ctx.state.umask & 0o777;
  return [["u", "g", "o"].map((who, i) => `${who}=${rwx(allowed).slice(i * 3, i * 3 + 3).replace(/-/g, "")}`).join(",")];
}

// touch / mkdir: new entries get 666 / 777 minus the umask, and the top folder's owner.
function create(cmd, type, args, ctx) {
  if (!ctx.tree) throw new ShellError(`${cmd}: there is no folder tree here: try a permissions challenge`);
  const names = args.filter((a) => a !== "-p");
  if (!names.length) throw new ShellError(`${cmd}: missing operand`);
  const root = entryAt(ctx, ".");
  for (const name of names) {
    const path = cleanPath(name);
    const existing = entryAt(ctx, path);
    if (existing) {
      if (type === "d") throw new ShellError(`mkdir: cannot create directory '${name}': File exists`);
      existing.mmin = 0;
      continue;
    }
    if (entryAt(ctx, parentOf(path))?.type !== "d") {
      throw new ShellError(type === "d" ? `mkdir: cannot create directory '${name}': No such file or directory` : `touch: cannot touch '${name}': No such file or directory`);
    }
    ctx.tree.push({ path, type, mode: (type === "d" ? 0o777 : 0o666) & ~ctx.state.umask, owner: root.owner, group: root.group, mmin: 0 });
    if (type === "f") ctx.files[path] = "";
  }
  return [];
}

// A glob (* ? [...]) as a RegExp: find -name matches it against base names.
// `any` is what * and ? may match: "." in find, "[^/]" in the shell's globs.
function globToRegex(glob, ignoreCase, any = ".") {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*") out += `${any}*`;
    else if (ch === "?") out += any;
    else if (ch === "[" && glob.indexOf("]", i + 2) !== -1) {
      const end = glob.indexOf("]", i + 2);
      out += "[" + glob.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\") + "]";
      i = end;
    } else if (ch === "\\" && i + 1 < glob.length) out += glob[++i].replace(/[.+^${}()|[\]\\*?]/g, "\\$&");
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, ignoreCase ? "i" : "");
}

const SIZE_UNITS = { "": 512, c: 1, w: 2, b: 512, k: 1024, M: 1024 ** 2, G: 1024 ** 3 };

// +N more than N, -N less than N, N exactly N.
function compareN(cmd, flag, value) {
  const m = String(value).match(/^([+-]?)(\d+)$/);
  if (!m) throw new ShellError(`${cmd}: invalid argument \`${value}' to \`${flag}'`);
  const n = Number(m[2]);
  return m[1] === "+" ? (x) => x > n : m[1] === "-" ? (x) => x < n : (x) => x === n;
}

function find(args, ctx) {
  const tree = ctx.tree;
  if (!tree) throw new ShellError("find: there is no folder tree here: find has its own challenges in practice");
  const byPath = new Map(tree.map((e) => [e.path, e]));
  const children = (path) => childrenOf(ctx, path);

  let i = 0;
  const starts = [];
  while (i < args.length && !args[i].startsWith("-") && args[i] !== "!") starts.push(args[i++]);
  if (!starts.length) starts.push(".");

  const out = [];
  const tests = []; // [{ fn(entry, shown) -> bool }] joined with AND, evaluated in order
  const batches = []; // -exec ... {} + : [{ words, paths }]
  let maxdepth = Infinity;
  let mindepth = 0;
  let hasAction = false;
  let sawTest = false;

  for (; i < args.length; i++) {
    let neg = false;
    let flag = args[i];
    while (flag === "!" || flag === "-not") {
      neg = !neg;
      flag = args[++i];
      if (flag === undefined) throw new ShellError("find: expected an expression after '-not'");
    }
    const value = () => {
      if (i + 1 >= args.length) throw new ShellError(`find: missing argument to \`${flag}'`);
      return args[++i];
    };
    const test = (fn) => {
      sawTest = true;
      tests.push(neg ? (e, shown) => !fn(e, shown) : fn);
    };
    switch (flag) {
      case "-name":
      case "-iname": {
        const re = globToRegex(value(), flag === "-iname");
        test((e, shown) => re.test(baseOf(shown)));
        break;
      }
      case "-type": {
        const type = value();
        if (!["f", "d", "l"].includes(type)) throw new ShellError(`find: Unknown argument to -type: ${type}`);
        test((e) => e.type === type);
        break;
      }
      case "-size": {
        const m = value().match(/^([+-]?\d+)([cwbkMG]?)$/);
        if (!m) throw new ShellError(`find: invalid -size argument: \`${args[i]}'`);
        const unit = SIZE_UNITS[m[2]];
        const cmp = compareN("find", "-size", m[1]);
        // Sizes are rounded UP to whole units, so -size -1k only matches empty files.
        test((e) => cmp(Math.ceil(sizeOf(e, ctx) / unit)));
        break;
      }
      case "-perm": {
        // MODE exactly, -MODE all of these bits, /MODE any of them
        const spec = value();
        const kind = /^[-/]/.test(spec) ? spec[0] : "=";
        const want = applyMode("find", kind === "=" ? spec : spec.slice(1), 0, false, 0);
        test((e) => {
          const mode = modeOf(e);
          return kind === "=" ? mode === want : kind === "-" ? (mode & want) === want : want === 0 || (mode & want) !== 0;
        });
        break;
      }
      case "-empty":
        test((e) => (e.type === "f" ? sizeOf(e, ctx) === 0 : e.type === "d" && children(e.path).length === 0));
        break;
      case "-mtime":
      case "-mmin": {
        const cmp = compareN("find", flag, value());
        const unit = flag === "-mtime" ? 1440 : 1; // whole days / minutes, fractions dropped
        test((e) => cmp(Math.floor(e.mmin / unit)));
        break;
      }
      case "-maxdepth":
      case "-mindepth": {
        const n = value();
        if (!/^\d+$/.test(n)) throw new ShellError(`find: Expected a positive decimal integer argument to ${flag}, but got \`${n}'`);
        if (flag === "-maxdepth") maxdepth = Number(n);
        else mindepth = Number(n);
        break;
      }
      case "-print":
        hasAction = true;
        tests.push((e, shown) => (out.push(shown), true));
        break;
      case "-delete":
        throw new ShellError(
          sawTest
            ? "find: this practice shell doesn't delete files. Check the list first with the same command without -delete."
            : "find: -delete placed first deletes EVERY file under the folder, because find reads the expression left to right. Put the tests first and -delete last, and run it without -delete first."
        );
      case "-exec": {
        const words = [];
        let end = null;
        for (i++; i < args.length; i++) {
          if (args[i] === ";" || (args[i] === "+" && words[words.length - 1] === "{}")) {
            end = args[i];
            break;
          }
          words.push(args[i]);
        }
        if (!end || !words.length) throw new ShellError("find: missing argument to `-exec' (end it with \\; or {} +)");
        const tool = TOOLS[words[0]];
        if (!tool || words[0] === "find") throw new ShellError(`find: ${words[0]}: command not found here`);
        hasAction = true;
        if (end === "+") {
          const batch = { words: words.slice(0, -1), paths: [] };
          batches.push(batch);
          // Folders only earn an "Is a directory" on stderr, which isn't compared.
          tests.push((e, shown) => (e.type !== "d" && batch.paths.push(shown), true));
        } else {
          tests.push((e, shown) => {
            try {
              out.push(...tool.run(words.slice(1).map((w) => w.replaceAll("{}", shown)), { ...ctx, stdin: null }));
              return true;
            } catch (err) {
              if (err instanceof ShellError) return false; // stderr isn't compared
              throw err;
            }
          });
        }
        break;
      }
      default:
        if (!flag.startsWith("-")) {
          const after = args.slice(0, i).reverse().find((a) => /^-i?name$/.test(a));
          throw new ShellError(
            `find: paths must precede expression: \`${flag}'` +
              (after ? ` (an unquoted pattern after ${after}? Quote it: ${after} '*.txt')` : "")
          );
        }
        throw new ShellError(`find: unknown predicate \`${flag}'`);
    }
  }
  if (!hasAction) tests.push((e, shown) => (out.push(shown), true));

  for (const start of starts) {
    const root = byPath.get(cleanPath(start));
    if (!root) throw new ShellError(`find: '${start}': No such file or directory`);
    const prefix = start.replace(/(.)\/+$/, "$1");
    const walk = (e, shown, depth) => {
      if (depth >= mindepth) tests.every((fn) => fn(e, shown));
      if (e.type !== "d" || depth >= maxdepth) return;
      for (const child of children(e.path)) walk(child, `${prefix}/${child.path.slice(root.path === "." ? 0 : root.path.length + 1)}`, depth + 1);
    };
    walk(root, start, 0);
  }
  // shortcut: -exec {} + always counts as true, and wc skips folders instead of printing 0 for them; fine for practice.
  for (const { words, paths } of batches) {
    if (paths.length) out.push(...TOOLS[words[0]].run([...words.slice(1), ...paths], { ...ctx, stdin: null }));
  }
  return out;
}

// ---------- Public API ----------

/**
 * Split a command line into its pipelines (joined by ; or &&), each a list
 * of stages of plain words, without running it. Used to see which tools and
 * flags a learner used.
 * @returns {string[][][] | null}  null if the line doesn't parse
 */
function splitPipelines(line) {
  try {
    return parseCommandLine(line.trim()).map((stages) => stages.map((words) => words.map((w) => w.text)));
  } catch (e) {
    if (e instanceof ShellError) return null;
    throw e;
  }
}

/**
 * Run a command line such as `grep ERROR app.log | wc -l`.
 * Every command line starts from the same files: chmod, touch, umask and the
 * rest change a copy that lasts until the end of the line.
 * @param {string} line
 * @param {Record<string, string>} files  virtual file system: name -> content
 * @param {Array<object> | null} tree  every file, folder, and symlink (find challenges only)
 * @returns {{ output: string[] } | { error: string }}
 */
function runCommandLine(line, files, tree = null) {
  try {
    const state = { files: { ...files }, tree: tree && tree.map((e) => ({ ...e })), umask: 0o022 };
    const output = [];
    // shortcut: an error stops the whole line, even after ; (bash would go on).
    for (const stages of parseCommandLine(line.trim())) {
      let stdin = null;
      for (const words of stages) {
        const [name, ...args] = expandGlobs(words, state.files, state.tree);
        const tool = TOOLS[name];
        if (!tool) {
          throw new ShellError(`${name}: command not found (available: ${Object.keys(TOOLS).join(", ")})`);
        }
        stdin = tool.run(args, { files: state.files, tree: state.tree, stdin, state });
      }
      output.push(...stdin);
    }
    return { output };
  } catch (e) {
    if (e instanceof ShellError) return { error: e.message };
    throw e;
  }
}

export { runCommandLine, splitPipelines, TOOLS };
