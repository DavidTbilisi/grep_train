import { test } from "node:test";
import assert from "node:assert/strict";
import { runCommandLine } from "../js/shell.js";
import { generateTree } from "../js/find-track.js";
import { makeRng } from "../js/generator.js";
import { detectSkills } from "../js/skills.js";
import { diagnose } from "../js/diagnose.js";
import { runBash, comparable } from "./bash.mjs";

const COMMANDS = [
  "ls -l", "ls -l scripts", "ls -ld scripts logs", "ls -l secrets.env latest.log", "ls -la tmp",
  "find . -perm -g=w", "find . -type f -perm 644", "find . -perm /o=w", "find . -type f -perm -u=x,g=x", "find . -type d -perm 750",
  "chmod -v 640 notes.txt", "chmod -v u+x,g-w,o= scripts/*.sh", "chmod -c 644 README.md notes.txt", "chmod -v a=r secrets.env",
  "chmod -v ug+rw,o-rwx latest.log", "chmod -v go=u notes.txt", "chmod -v +x scripts/check.sh", "chmod -v =w notes.txt",
  "chmod -v u+X,g+X scripts src", "chmod 600 notes.txt; ls -l notes.txt", "chmod -v 700 scripts && ls -ld scripts",
  "umask", "umask -S", "umask 0077; umask", "umask u=rwx,g=rx,o=; umask", "umask 027; touch new.txt; mkdir new; ls -ld new.txt new",
  "umask 077; chmod -v +r README.md", "touch README.md; ls -l README.md", "mkdir -p tmp/x; ls -ld tmp/x",
];

test("permission commands match real bash on generated trees", () => {
  const failures = [];
  for (const seed of [1, 2, 3]) {
    const { files, tree } = generateTree(makeRng(seed));
    const real = runBash(files, COMMANDS, tree);
    COMMANDS.forEach((cmd, i) => {
      const result = runCommandLine(cmd, files, tree);
      const sim = result.error ? [] : result.output;
      if (JSON.stringify(comparable(sim)) !== JSON.stringify(comparable(real[i]))) {
        failures.push(`seed ${seed}: ${cmd}\n  bash: ${JSON.stringify(real[i])}\n  sim:  ${JSON.stringify(result.error || sim)}`);
      }
    });
  }
  assert.deepEqual(failures, []);
});

test("each command line starts from the challenge's files", () => {
  const { files, tree } = generateTree(makeRng(4));
  const before = runCommandLine("ls -l notes.txt", files, tree).output;
  runCommandLine("chmod 777 notes.txt; touch extra.txt", files, tree);
  assert.deepEqual(runCommandLine("ls -l notes.txt", files, tree).output, before);
  assert.ok(runCommandLine("ls extra.txt", files, tree).error);
});

test("chown is simulated, and permission errors explain themselves", () => {
  const { files, tree } = generateTree(makeRng(1));
  const run = (cmd) => runCommandLine(cmd, files, tree);
  assert.deepEqual(run("chown -v bob notes.txt").output, ["changed ownership of 'notes.txt' from alice:dev to bob:dev"]);
  assert.deepEqual(run("chown -v :adm notes.txt").output, ["changed ownership of 'notes.txt' from alice:dev to alice:adm"]);
  assert.deepEqual(run("chown -v alice:dev notes.txt").output, ["ownership of 'notes.txt' retained as alice:dev"]);
  assert.match(run("chown bob nope").error, /cannot access 'nope'/);
  assert.match(run("chmod 4755 notes.txt").error, /setuid/);
  assert.match(run("chmod u+q notes.txt").error, /invalid mode/);
  assert.match(run("chmod 640").error, /missing operand/);
  assert.match(run("mkdir src").error, /File exists/);
  assert.match(run("touch nope/x").error, /cannot touch/);
  assert.match(run("ls ; ; ls").error, /syntax error/);
  assert.match(runCommandLine("chmod 640 app.log", { "app.log": "" }).error, /permissions challenge/);
});

test("detectSkills and diagnosis for permissions", () => {
  assert.deepEqual(detectSkills("chmod -v 640 f"), ["chmod-octal"]);
  assert.deepEqual(detectSkills("chmod -v u+x,g-w f"), ["chmod-symbolic"]);
  assert.deepEqual(new Set(detectSkills("umask 027; touch f; ls -l f")), new Set(["umask", "perm-read"]));
  assert.deepEqual(new Set(detectSkills("find . -type f -perm -g=w | wc -l")), new Set(["perm-read", "find-type", "pipes", "wc"]));
  assert.equal(diagnose([], ["x"], "chmod 640 f", "chmod -v 640 f").kind, "chmod-silent");
  assert.equal(diagnose([], ["x"], "umask 027", "umask 027; umask -S").kind, "umask-silent");
});
