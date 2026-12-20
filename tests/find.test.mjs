import { test } from "node:test";
import assert from "node:assert/strict";
import { runCommandLine } from "../js/shell.js";
import { generateTree } from "../js/find-track.js";
import { makeRng } from "../js/generator.js";
import { detectSkills } from "../js/skills.js";
import { diagnose } from "../js/diagnose.js";
import { runBash, normalizeSpaces } from "./bash.mjs";

const COMMANDS = [
  "find .", "find", "find src", "find src/", "find ./src -type f", "find . -name '*.js'", "find . -iname '*.TXT'",
  "find . -name '[A-Z]*'", "find . -name 'app.log?'", "find . -name *.md", "find . -name [A-Z]*", "grep -c TODO [n]*", "find . -type l", "find . -type d -empty",
  "find . -empty", "find . -maxdepth 1", "find . -mindepth 2 -type f", "find . -not -name '*.js' -type f", "find . ! -type d",
  "find . -type f -size +20k", "find . -type f -size -1k", "find . -type f -size -1024c", "find . -type f -size +2", "find . -type f -size -3M",
  "find . -type f -mtime +7", "find . -mtime -12", "find . -type f -mmin -20", "find . -type f -mmin +30",
  "find . -name '*.js' -exec grep -l TODO {} +", "find . -name '*.js' -exec grep -c TODO {} \\;", "find src docs -type f -exec wc -l {} +",
  "find . -exec grep -h TODO {} +", "find . -type f -name '*.log' -print", "find logs -type f | sort | head -n 2",
  "cat latest.log", "grep -c ERROR ./latest.log logs/app.log", "ls", "ls src",
];

test("find matches real GNU find on generated trees", () => {
  const failures = [];
  for (const seed of [1, 2, 3]) {
    const { files, tree } = generateTree(makeRng(seed));
    const real = runBash(files, COMMANDS, tree);
    COMMANDS.forEach((cmd, i) => {
      const result = runCommandLine(cmd, files, tree);
      const sim = result.error ? [] : result.output;
      // find lists in directory order on disk; ls and pipes into sort are already sorted.
      const shape = (lines) => normalizeSpaces(lines).sort();
      if (JSON.stringify(shape(sim)) !== JSON.stringify(shape(real[i]))) {
        failures.push(`seed ${seed}: ${cmd}\n  bash: ${JSON.stringify(real[i])}\n  sim:  ${JSON.stringify(result.error || sim)}`);
      }
    });
  }
  assert.deepEqual(failures, []);
});

test("find explains the classic mistakes", () => {
  const { files, tree } = generateTree(makeRng(1));
  const error = (cmd) => runCommandLine(cmd, files, tree).error;
  assert.match(error("find . -name *.*"), /paths must precede expression.*Quote it/);
  assert.match(error("find . -exec wc -l {} ;"), /missing argument to `-exec'/);
  assert.match(error("find . -exec wc -l {}"), /missing argument to `-exec'/);
  assert.match(error("find . -delete -name '*.tmp'"), /deletes EVERY file/);
  assert.match(error("find . -name '*.tmp' -delete"), /doesn't delete/);
  assert.match(error("find . -type x"), /Unknown argument to -type/);
  assert.match(error("find nope"), /No such file/);
  assert.match(runCommandLine("find .", { "a.log": "" }).error, /no folder tree/);
});

test("detectSkills reads find", () => {
  assert.deepEqual(detectSkills("find . -name '*.js'"), ["find-name"]);
  assert.deepEqual(new Set(detectSkills("find . -type f -size +10k -mtime +7")), new Set(["find-type", "find-size-time"]));
  assert.deepEqual(new Set(detectSkills("find . -name '*.js' -exec grep -l TODO {} + | wc -l")), new Set(["find-name", "find-exec", "pipes", "wc"]));
});

test("an unquoted -name pattern is diagnosed", () => {
  const d = diagnose(["./README.md"], ["./README.md", "./docs/faq.md"], "find . -name *.md", "find . -name '*.md'");
  assert.equal(d.kind, "unquoted-glob");
  assert.equal(d.skill, "find-name");
  assert.notEqual(diagnose(["x"], ["y"], "find . -name '*.md'", "find . -name '*.md'").kind, "unquoted-glob");
});
