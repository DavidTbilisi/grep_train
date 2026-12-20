// Find track - a seeded folder tree and the find challenge templates. Pure (no DOM).
//
// generateTree(r) returns { files, tree } for runCommandLine (see shell.js).
// Ages sit half a unit off whole minutes and days, and the thresholds the
// templates use stay at least a unit away from every age, so real find and
// the simulator agree however each rounds.

const MINUTE_AGES = [3, 8, 15, 25, 40]; // + 0.5 minutes
const DAY_AGES = [2, 4, 9, 15, 30, 45]; // + 0.5 days
const MINUTE_LIMITS = [5, 12, 20, 30];
const DAY_LIMITS = [7, 12, 20, 40];
const KIB_LIMITS = [10, 20, 30, 40]; // big files are 12-64 KiB, text files < 1 KiB

const CODE = [
  "const config = require('./config');",
  "function handle(req, res) {",
  "  res.send(200);",
  "}",
  "module.exports = { handle };",
  "let retries = 3;",
  "export default function start() {}",
];
const TODOS = ["// TODO: handle errors", "// TODO: add tests", "// TODO: remove this hack"];

function jsFile(r, todo) {
  const lines = r.shuffle(CODE).slice(0, r.int(3, 5));
  if (todo) lines.splice(r.int(0, lines.length), 0, r.pick(TODOS));
  return lines.join("\n") + "\n";
}

function logFile(r) {
  const levels = r.shuffle(["ERROR", "INFO", "INFO", "WARN", "INFO", r.pick(["ERROR", "INFO"])]);
  return levels.map((level, i) => `2024-05-0${r.int(1, 9)} 10:0${i}:00 ${level} event ${r.int(100, 999)}`).join("\n") + "\n";
}

// Exactly `size` bytes of filler, in 65-byte lines.
function filler(size) {
  const line = "0123456789abcdef".repeat(4) + "\n";
  const rest = size % line.length;
  return line.repeat(Math.floor(size / line.length)) + (rest ? "x".repeat(rest - 1) + "\n" : "");
}

const half = (n) => n + 0.5;

function generateTree(r) {
  const files = {};
  const tree = [];
  const age = () => (r.next() < 0.35 ? half(r.pick(MINUTE_AGES)) : half(r.pick(DAY_AGES)) * 1440);
  const dir = (path) => tree.push({ path, type: "d", mmin: half(r.pick(DAY_AGES)) * 1440 });
  const file = (path, content, mmin = age()) => {
    files[path] = content;
    tree.push({ path, type: "f", mmin });
  };

  [".", "src", "src/lib", "docs", "logs", "build", "backup", "tmp", r.pick(["uploads", "spool", "archive"])].forEach(dir);

  file("README.md", `# ${r.pick(["shop", "api", "site"])}\n\nRun npm start.\n`);
  file("notes.txt", `TODO: ${r.pick(["rotate logs", "renew the certificate", "clean tmp"])}\n`);
  file("package.json", `{ "name": "${r.pick(["shop", "api", "site"])}", "version": "1.${r.int(0, 9)}.0" }\n`);

  const js = [
    ...r.shuffle(["app.js", "api.js", "db.js", "util.js", "config.js"]).slice(0, r.int(2, 4)).map((n) => `src/${n}`),
    ...r.shuffle(["parser.js", "format.js", "cache.js"]).slice(0, r.int(1, 2)).map((n) => `src/lib/${n}`),
  ];
  // At least one file with a TODO and one without.
  const todos = new Set(r.shuffle(js).slice(0, r.int(1, js.length - 1)));
  for (const path of js) file(path, jsFile(r, todos.has(path)));

  for (const name of r.shuffle(["guide.md", "faq.md", "api.md"]).slice(0, r.int(1, 2))) file(`docs/${name}`, `# ${name}\n\nSee README.md.\n`);
  file(`docs/${r.pick(["TODO.TXT", "NOTES.TXT", "CHANGES.TXT"])}`, "Written on an old machine.\n");

  const logs = ["app.log", ...r.shuffle(["error.log", "access.log"]).slice(0, r.int(1, 2))];
  for (const name of logs) file(`logs/${name}`, logFile(r));
  file("logs/app.log.1", logFile(r), half(r.pick(DAY_AGES.slice(2))) * 1440);

  file("build/bundle.js", filler(r.int(12, 40) * 1024 + r.int(1, 1000)));
  file("build/bundle.js.map", filler(r.int(41, 63) * 1024 + r.int(1, 1000)));
  file(`backup/${r.pick(["site.tar.gz", "db.sql.gz"])}`, filler(r.int(20, 63) * 1024 + r.int(1, 1000)), half(r.pick(DAY_AGES.slice(3))) * 1440);

  const tmp = r.shuffle(["cache.tmp", "upload.tmp", "session.tmp"]).slice(0, 2);
  file(`tmp/${tmp[0]}`, "");
  file(`tmp/${tmp[1]}`, `session=${r.int(4096, 65535).toString(16)}\n`);

  tree.push({ path: "latest.log", type: "l", target: "logs/app.log", mmin: half(r.pick(MINUTE_AGES)) });

  // Permissions (perm-track.js): scripts to run, a secret, and a few odd modes.
  dir("scripts");
  for (const name of ["deploy.sh", "backup.sh", "check.sh"]) file(`scripts/${name}`, `#!/bin/sh\necho ${name.replace(".sh", "")}\n`);
  file("secrets.env", "DB_PASSWORD=hunter2\n");
  for (const e of tree) Object.assign(e, { mode: e.type === "d" ? 0o755 : e.type === "l" ? 0o777 : 0o644, owner: "alice", group: "dev" });
  const set = (path, mode, owner = "alice", group = "dev") => Object.assign(tree.find((e) => e.path === path), { mode, owner, group });
  set("secrets.env", r.pick([0o600, 0o640, 0o644]));
  set("notes.txt", r.pick([0o640, 0o644, 0o664]));
  set("scripts/deploy.sh", r.pick([0o755, 0o750, 0o775]));
  set("scripts/backup.sh", r.pick([0o744, 0o750, 0o700]));
  set("scripts/check.sh", r.pick([0o644, 0o664]));
  set(tree.find((e) => e.path.startsWith("docs/") && e.path.endsWith(".md")).path, 0o664);
  for (const e of tree.filter((x) => x.path.startsWith("logs/"))) set(e.path, 0o640, "root", "adm");
  set("logs", 0o750, "root", "adm");
  for (const e of tree.filter((x) => x.path.startsWith("backup"))) set(e.path, e.type === "d" ? 0o700 : 0o600, "root", "root");
  set("tmp", 0o777);
  set(`tmp/${tmp[0]}`, 0o644, "www-data", "www-data");
  set(`tmp/${tmp[1]}`, 0o666, "www-data", "www-data");

  tree.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files, tree };
}

// ---------- Helpers for templates ----------

const ofType = (w, type) => w.tree.filter((e) => e.type === type && e.path !== ".");
const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);
const hint3 = (a, b, solution) => [a, b, solution];

// ---------- Templates ----------
// make(r, world, run) returns { title, description, files, solution, hints }
// or null when this tree doesn't suit the template. `files` is ignored: a find
// challenge always shows the whole tree.

const t = (skills, difficulty, make) => ({ skills, difficulty, make, tree: true });

const FIND_TEMPLATES = [
  // find-name
  t(["find-name"], 1, (r) => {
    const ext = r.pick(["js", "md", "tmp"]);
    return {
      title: `Every .${ext} file`,
      description: `List every file whose name ends in .${ext}, in every folder.`,
      solution: `find . -name '*.${ext}'`,
      hints: hint3("find FOLDER -name PATTERN lists what matches, folder by folder. . is the current folder.", `The pattern is *.${ext}: quote it so the shell leaves the * for find.`, `find . -name '*.${ext}'`),
    };
  }),
  t(["find-name"], 1, (r, w) => {
    const names = ofType(w, "f").map((e) => baseName(e.path));
    const name = r.pick(names.filter((n) => names.indexOf(n) === names.lastIndexOf(n) && n.endsWith(".js")));
    return {
      title: `Where is ${name}?`,
      description: `Somewhere in this project there is a file called ${name}. Print its path.`,
      solution: `find . -name ${name}`,
      hints: hint3("find searches every folder under the one you give it.", `An exact name needs no * at all: -name ${name}.`, `find . -name ${name}`),
    };
  }),
  t(["find-name"], 1, (r, w) => {
    const stems = ofType(w, "f").map((e) => baseName(e.path).split(".")[0]);
    const shared = [...new Set(stems)].filter((s) => stems.filter((x) => x === s).length >= 2);
    if (!shared.length) return null;
    const stem = r.pick(shared);
    return {
      title: `Names starting with ${stem}`,
      description: `List everything whose name starts with ${stem}.`,
      solution: `find . -name '${stem}*'`,
      hints: hint3("* matches any run of characters, so put it where the name can go on.", `The pattern is ${stem}*. Quote it.`, `find . -name '${stem}*'`),
    };
  }),
  t(["find-name"], 2, () => ({
    title: "Text files, any case",
    description: "List every .txt file, whether the name says .txt or .TXT.",
    solution: "find . -iname '*.txt'",
    hints: hint3("-name is case-sensitive.", "-iname is -name that ignores case.", "find . -iname '*.txt'"),
  })),
  t(["find-name"], 2, (r) => {
    const folder = r.pick(["src", "logs", "docs"]);
    const ext = { src: "js", logs: "log", docs: "md" }[folder];
    return {
      title: `Only inside ${folder}`,
      description: `List the .${ext} files inside the ${folder} folder (not the rest of the project).`,
      solution: `find ${folder} -name '*.${ext}'`,
      hints: hint3("The first argument is where find starts looking.", `Start in ${folder} instead of .`, `find ${folder} -name '*.${ext}'`),
    };
  }),
  t(["find-name"], 2, (r) => {
    const ext = r.pick(["js", "md", "log"]);
    return {
      title: `How many .${ext}?`,
      description: `How many names in the project end in .${ext}? Print just the number.`,
      solution: `find . -name '*.${ext}' | wc -l`,
      hints: hint3("find prints one path per line.", "Count lines with wc -l.", `find . -name '*.${ext}' | wc -l`),
    };
  }),
  t(["find-name"], 3, () => ({
    title: "Watch the quotes",
    description: "List every Markdown file (.md) in the project, including the ones in docs. README.md sits in the top folder, which matters if the pattern isn't quoted.",
    solution: "find . -name '*.md'",
    hints: hint3("Unquoted, the shell turns *.md into README.md before find even runs.", "Quote the pattern: '*.md'.", "find . -name '*.md'"),
  })),
  t(["find-name"], 3, () => ({
    title: "Capital letters first",
    description: "List every name that starts with a capital letter (A to Z).",
    solution: "find . -name '[A-Z]*'",
    hints: hint3("[A-Z] matches one capital letter, like in grep.", "Follow it with * for the rest of the name.", "find . -name '[A-Z]*'"),
  })),
  t(["find-name"], 3, (r) => {
    const folder = r.pick(["docs", "logs"]);
    const ext = { docs: "md", logs: "log" }[folder];
    return {
      title: `${folder} without .${ext}`,
      description: `List everything inside ${folder} whose name does NOT end in .${ext} (the folder itself counts too).`,
      solution: `find ${folder} -not -name '*.${ext}'`,
      hints: hint3("-not flips the test right after it.", `-not -name '*.${ext}'`, `find ${folder} -not -name '*.${ext}'`),
    };
  }),

  // find-type
  t(["find-type"], 1, () => ({
    title: "Every folder",
    description: "List every folder in the project, the top one (.) included.",
    solution: "find . -type d",
    hints: hint3("-type picks the kind of entry.", "d is for directory.", "find . -type d"),
  })),
  t(["find-type"], 1, () => ({
    title: "Symbolic links",
    description: "One name in this project is a symbolic link (a shortcut to another file). Find it.",
    solution: "find . -type l",
    hints: hint3("-type f is a regular file, -type d a folder.", "l is for link.", "find . -type l"),
  })),
  t(["find-type"], 1, () => ({
    title: "Files at the top",
    description: "List the regular files in the top folder only, without going into any subfolder.",
    solution: "find . -maxdepth 1 -type f",
    hints: hint3("-maxdepth 1 stays in the folder you start from.", "Add -type f for regular files.", "find . -maxdepth 1 -type f"),
  })),
  t(["find-type", "find-name"], 2, () => ({
    title: "Real log files",
    description: "List the .log files that are real files, not symbolic links.",
    solution: "find . -name '*.log' -type f",
    hints: hint3("-name '*.log' also finds latest.log, which is a link.", "Two tests in a row must both be true: add -type f.", "find . -name '*.log' -type f"),
  })),
  t(["find-type"], 2, () => ({
    title: "How many files?",
    description: "How many regular files does the project have? Print just the number.",
    solution: "find . -type f | wc -l",
    hints: hint3("-type f lists only regular files.", "Count the lines with wc -l.", "find . -type f | wc -l"),
  })),
  t(["find-type"], 2, () => ({
    title: "Top-level folders",
    description: "List the folders directly in the top folder (and . itself), without going deeper.",
    solution: "find . -maxdepth 1 -type d",
    hints: hint3("-maxdepth 1 stops one level down.", "-type d keeps the folders.", "find . -maxdepth 1 -type d"),
  })),
  t(["find-type", "find-name"], 3, (r) => {
    const folder = r.pick(["docs", "logs"]);
    const ext = { docs: "md", logs: "log" }[folder];
    return {
      title: `Odd files in ${folder}`,
      description: `List the regular files in ${folder} whose name does NOT end in .${ext}.`,
      solution: `find ${folder} -type f -not -name '*.${ext}'`,
      hints: hint3("-type f, then a flipped -name test.", `-not -name '*.${ext}'`, `find ${folder} -type f -not -name '*.${ext}'`),
    };
  }),
  t(["find-type"], 3, () => ({
    title: "Folders below the top",
    description: "List every folder except the top one (.).",
    solution: "find . -mindepth 1 -type d",
    hints: hint3(". is at depth 0, its folders at depth 1.", "-mindepth 1 skips depth 0.", "find . -mindepth 1 -type d"),
  })),
  t(["find-type", "find-name"], 3, (r) => {
    const ext = r.pick(["js", "log"]);
    return {
      title: `Count the .${ext} files`,
      description: `How many regular files end in .${ext}? Links don't count. Print just the number.`,
      solution: `find . -type f -name '*.${ext}' | wc -l`,
      hints: hint3("Combine -type f with -name.", "Then count the lines.", `find . -type f -name '*.${ext}' | wc -l`),
    };
  }),

  // find-size-time
  t(["find-size-time"], 1, (r) => {
    const k = r.pick(KIB_LIMITS);
    return {
      title: `Bigger than ${k} KiB`,
      description: `List the files bigger than ${k} KiB.`,
      solution: `find . -type f -size +${k}k`,
      hints: hint3("-size +N means more than N, -size -N less than N.", `k means KiB: -size +${k}k. Add -type f.`, `find . -type f -size +${k}k`),
    };
  }),
  t(["find-size-time"], 1, (r) => {
    const n = r.pick(MINUTE_LIMITS);
    return {
      title: `Changed in the last ${n} minutes`,
      description: `Which files were changed in the last ${n} minutes?`,
      solution: `find . -type f -mmin -${n}`,
      hints: hint3("-mmin counts minutes since the last change.", `-${n} means less than ${n}. Add -type f.`, `find . -type f -mmin -${n}`),
    };
  }),
  t(["find-size-time"], 1, () => ({
    title: "Empty things",
    description: "List every empty file and every empty folder.",
    solution: "find . -empty",
    hints: hint3("One test covers both.", "It's called -empty.", "find . -empty"),
  })),
  t(["find-size-time"], 2, (r) => {
    const n = r.pick(DAY_LIMITS);
    return {
      title: `Untouched for ${n} days`,
      description: `List the files that haven't changed for more than ${n} days.`,
      solution: `find . -type f -mtime +${n}`,
      hints: hint3("-mtime counts whole days since the last change.", `+${n} means more than ${n}. Add -type f.`, `find . -type f -mtime +${n}`),
    };
  }),
  t(["find-size-time"], 2, (r) => {
    const n = r.pick(DAY_LIMITS);
    return {
      title: `This ${n}-day stretch`,
      description: `List the files changed in the last ${n} days.`,
      solution: `find . -type f -mtime -${n}`,
      hints: hint3("-mtime counts whole days.", `-${n} means less than ${n}. Add -type f.`, `find . -type f -mtime -${n}`),
    };
  }),
  t(["find-size-time", "find-type"], 2, () => ({
    title: "Empty folders",
    description: "List only the empty folders.",
    solution: "find . -type d -empty",
    hints: hint3("-empty matches empty files too.", "Keep just the folders with -type d.", "find . -type d -empty"),
  })),
  t(["find-size-time"], 3, (r) => {
    const k = r.pick(KIB_LIMITS);
    const n = r.pick(DAY_LIMITS);
    return {
      title: "Cleanup candidates",
      description: `List the files bigger than ${k} KiB that haven't changed for more than ${n} days.`,
      solution: `find . -type f -size +${k}k -mtime +${n}`,
      hints: hint3("Tests in a row must all be true.", `-size +${k}k and -mtime +${n}.`, `find . -type f -size +${k}k -mtime +${n}`),
    };
  }),
  t(["find-size-time"], 3, () => ({
    title: "Under 1 KiB",
    description: "List the files smaller than 1 KiB (1024 bytes). Careful: find rounds sizes up to whole units.",
    solution: "find . -type f -size -1024c",
    hints: hint3("-size -1k rounds every size up to whole KiB, so only empty files are 'less than 1'.", "Count in bytes instead: the c unit.", "find . -type f -size -1024c"),
  })),
  t(["find-size-time", "find-name"], 3, (r) => {
    const n = r.pick(DAY_LIMITS);
    return {
      title: "Old, but not backups",
      description: `List the files older than ${n} days, leaving out the .gz backups.`,
      solution: `find . -type f -mtime +${n} -not -name '*.gz'`,
      hints: hint3(`-mtime +${n} finds the old ones.`, "-not -name '*.gz' leaves out the backups.", `find . -type f -mtime +${n} -not -name '*.gz'`),
    };
  }),

  // find-exec
  t(["find-exec"], 1, () => ({
    title: "Which files have a TODO?",
    description: "Print the paths of the .js files that contain TODO.",
    solution: "find . -name '*.js' -exec grep -l TODO {} +",
    hints: hint3("-exec runs a command on what find found; {} stands for the paths.", "grep -l prints only the names of matching files. End -exec with {} +.", "find . -name '*.js' -exec grep -l TODO {} +"),
  })),
  t(["find-exec"], 1, () => ({
    title: "Errors per log",
    description: "For each real .log file, print how many lines contain ERROR (file:count).",
    solution: "find . -type f -name '*.log' -exec grep -c ERROR {} +",
    hints: hint3("Find the real log files first: -type f -name '*.log'.", "grep -c counts; with several files it prints file:count.", "find . -type f -name '*.log' -exec grep -c ERROR {} +"),
  })),
  t(["find-exec"], 1, () => ({
    title: "One file at a time",
    description: "Run wc -l on each .md file separately (one wc per file).",
    solution: "find . -name '*.md' -exec wc -l {} \\;",
    hints: hint3("-exec ... {} \\; runs the command once per file.", "Escape the ; with a backslash, or the shell eats it.", "find . -name '*.md' -exec wc -l {} \\;"),
  })),
  t(["find-exec"], 2, () => ({
    title: "The ERROR lines",
    description: "Show the ERROR lines from every real .log file, with the file name in front.",
    solution: "find . -type f -name '*.log' -exec grep ERROR {} +",
    hints: hint3("Real .log files: -type f -name '*.log'.", "With several files, grep puts the name in front by itself.", "find . -type f -name '*.log' -exec grep ERROR {} +"),
  })),
  t(["find-exec"], 2, () => ({
    title: "Lines of code",
    description: "Count the lines of every file in src, with a total at the end.",
    solution: "find src -type f -exec wc -l {} +",
    hints: hint3("{} + hands all the paths to one wc.", "One wc with several files prints a total.", "find src -type f -exec wc -l {} +"),
  })),
  t(["find-exec"], 2, () => ({
    title: "Read the text files",
    description: "Print the contents of every .txt file, whatever the case of its name.",
    solution: "find . -iname '*.txt' -exec cat {} \\;",
    hints: hint3("-iname '*.txt' finds .txt and .TXT.", "-exec cat {} \\; prints each one.", "find . -iname '*.txt' -exec cat {} \\;"),
  })),
  t(["find-exec", "pipes"], 3, () => ({
    title: "How many have a TODO?",
    description: "How many .js files contain TODO? Print just the number.",
    solution: "find . -name '*.js' -exec grep -l TODO {} + | wc -l",
    hints: hint3("grep -l prints one name per matching file.", "Pipe the names into wc -l.", "find . -name '*.js' -exec grep -l TODO {} + | wc -l"),
  })),
  t(["find-exec", "find-size-time"], 3, (r, w) => {
    const days = r.pick(DAY_LIMITS);
    if (!ofType(w, "f").some((e) => e.path.endsWith(".js") && e.mmin / 1440 < days && w.files[e.path].includes("TODO"))) return null;
    return {
      title: "Fresh TODOs",
      description: `Which .js files changed in the last ${days} days still contain TODO?`,
      solution: `find . -name '*.js' -mtime -${days} -exec grep -l TODO {} +`,
      hints: hint3(`-mtime -${days} keeps the recent ones.`, "Then -exec grep -l TODO {} +.", `find . -name '*.js' -mtime -${days} -exec grep -l TODO {} +`),
    };
  }),
  t(["find-exec"], 3, () => ({
    title: "Just the TODO lines",
    description: "Collect the TODO lines from all .js files, without the file names.",
    solution: "find . -name '*.js' -exec grep -h TODO {} +",
    hints: hint3("With several files, grep adds names.", "grep -h hides them.", "find . -name '*.js' -exec grep -h TODO {} +"),
  })),
];

export { generateTree, FIND_TEMPLATES };
