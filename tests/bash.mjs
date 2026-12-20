// Run commands with real bash + GNU tools (LC_ALL=C) against a virtual file set.
// With a `tree` (find challenges), folders, symlinks, and modification times are made too.

import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, utimesSync, lutimesSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

function makeTree(dir, files, tree) {
  for (const e of tree) if (e.type === "d") mkdirSync(join(dir, e.path), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  for (const e of tree) if (e.type === "l") symlinkSync(e.target, join(dir, e.path));
  // Times last, deepest first: creating an entry touches its folder.
  const now = Date.now() / 1000;
  for (const e of [...tree].sort((a, b) => b.path.split("/").length - a.path.split("/").length || (a.path === "." ? 1 : -1))) {
    const t = now - e.mmin * 60;
    (e.type === "l" ? lutimesSync : utimesSync)(join(dir, e.path), t, t);
  }
}

export function runBash(files, commands, tree = null) {
  const dir = mkdtempSync(join(tmpdir(), "grep-master-test-"));
  try {
    if (tree) makeTree(dir, files, tree);
    else for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
    return commands.map((cmd) => {
      // grep exits 1 when nothing matches, so read stdout regardless of status.
      const out = spawnSync("bash", ["-c", cmd], { cwd: dir, env: { ...process.env, LC_ALL: "C" }, encoding: "utf8" }).stdout;
      return out === "" ? [] : out.replace(/\n$/, "").split("\n");
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
}

export const normalizeSpaces = (lines) => lines.map((l) => l.trim().replace(/\s+/g, " "));
