// Permissions track - templates on the folder tree from find-track.js. Pure (no DOM).
//
// chmod solutions use -v so the change shows up as output; umask solutions
// create something and list it with ls -l, so any umask that works passes.

const rwx = (mode) => [6, 3, 0].map((s) => ((mode >> s) & 4 ? "r" : "-") + ((mode >> s) & 2 ? "w" : "-") + ((mode >> s) & 1 ? "x" : "-")).join("");
const oct = (mode) => mode.toString(8).padStart(3, "0");
const modeOf = (w, path) => w.tree.find((e) => e.path === path).mode;
const filesWhere = (w, pred) => w.tree.filter((e) => e.type === "f" && pred(e.mode)).map((e) => e.path);
// A random file whose mode passes `pred`, or null (the template then returns null).
const pickFile = (r, w, pred) => {
  const paths = filesWhere(w, pred);
  return paths.length ? r.pick(paths) : null;
};
const hint3 = (a, b, solution) => [a, b, solution];

const t = (skills, difficulty, make) => ({ skills, difficulty, make, tree: true });

const PERM_TEMPLATES = [
  // perm-read
  t(["perm-read"], 1, () => ({
    title: "Scripts you can run",
    description: "Which files in scripts can their owner run (owner has x)?",
    solution: "find scripts -type f -perm -u=x",
    hints: hint3("ls -l scripts shows rwx for owner, group, others.", "find -perm -u=x keeps entries whose owner has x.", "find scripts -type f -perm -u=x"),
  })),
  t(["perm-read"], 1, () => ({
    title: "World-writable",
    description: "List the files that ANY user on the machine could change (others have w).",
    solution: "find . -type f -perm -o=w",
    hints: hint3("The last three letters of rwxrwxrwx are for others.", "find -perm -o=w keeps entries others may write.", "find . -type f -perm -o=w"),
  })),
  t(["perm-read"], 1, () => ({
    title: "Owner only",
    description: "List the files whose mode is exactly rw------- (only the owner can read and write).",
    solution: "find . -type f -perm 600",
    hints: hint3("r=4, w=2, x=1: rw- is 6, --- is 0.", "find -perm 600 (no - or /) means exactly 600.", "find . -type f -perm 600"),
  })),
  t(["perm-read"], 2, () => ({
    title: "The group can edit",
    description: "List the files the group may write to.",
    solution: "find . -type f -perm -g=w",
    hints: hint3("The middle three letters are the group's.", "-perm -g=w: the group has w.", "find . -type f -perm -g=w"),
  })),
  t(["perm-read"], 2, () => ({
    title: "Runnable by someone",
    description: "List the files that at least someone (owner, group, or others) can execute.",
    solution: "find . -type f -perm /111",
    hints: hint3("111 is an x in each of the three places.", "-perm /MODE means ANY of these bits, -perm -MODE ALL of them.", "find . -type f -perm /111"),
  })),
  t(["perm-read"], 2, () => ({
    title: "Readable by everyone",
    description: "List the files that owner, group, AND others can all read.",
    solution: "find . -type f -perm -444",
    hints: hint3("r is 4 in each place: 444.", "-perm -444 needs all three r bits.", "find . -type f -perm -444"),
  })),
  t(["perm-read", "find-type"], 3, () => ({
    title: "How many can others read?",
    description: "How many files can others read? Print just the number.",
    solution: "find . -type f -perm -o=r | wc -l",
    hints: hint3("-perm -o=r: others have r.", "Count the lines with wc -l.", "find . -type f -perm -o=r | wc -l"),
  })),
  t(["perm-read"], 3, () => ({
    title: "Hidden from others",
    description: "List the files others can NOT read.",
    solution: "find . -type f -not -perm -o=r",
    hints: hint3("Start from the files others can read.", "-not flips the test after it.", "find . -type f -not -perm -o=r"),
  })),
  t(["perm-read"], 3, () => ({
    title: "Locked folders",
    description: "List the folders others can't enter (x on a folder means you may go in).",
    solution: "find . -type d -not -perm -o=x",
    hints: hint3("For a folder, x means enter it, r means list it.", "Others lack x: -not -perm -o=x.", "find . -type d -not -perm -o=x"),
  })),

  // chmod-octal
  t(["chmod-octal"], 1, (r, w) => {
    const options = [[0o600, "its owner reads and writes, nobody else gets anything"], [0o640, "its owner reads and writes, the group reads, others get nothing"], [0o644, "its owner reads and writes, everyone else only reads"]];
    const [mode, words] = r.pick(options.filter(([m]) => m !== modeOf(w, "secrets.env")));
    return {
      title: "secrets.env by the numbers",
      description: `Set secrets.env so ${words}. Use a number and chmod -v, so it reports the change.`,
      solution: `chmod -v ${oct(mode)} secrets.env`,
      hints: hint3("r=4, w=2, x=1. Add them per place: owner, group, others.", `That's ${rwx(mode)}.`, `chmod -v ${oct(mode)} secrets.env`),
    };
  }),
  t(["chmod-octal"], 1, () => ({
    title: "Make it rwxr-xr-x",
    description: "Give scripts/check.sh the mode rwxr-xr-x, with a number and chmod -v.",
    solution: "chmod -v 755 scripts/check.sh",
    hints: hint3("rwx = 4+2+1 = 7, r-x = 4+1 = 5.", "Owner, group, others: 7, 5, 5.", "chmod -v 755 scripts/check.sh"),
  })),
  t(["chmod-octal"], 1, () => ({
    title: "Private notes",
    description: "Make notes.txt private: only its owner may read and write it. Use a number and chmod -v.",
    solution: "chmod -v 600 notes.txt",
    hints: hint3("rw- is 4+2 = 6, nothing is 0.", "Owner 6, group 0, others 0.", "chmod -v 600 notes.txt"),
  })),
  t(["chmod-octal"], 2, () => ({
    title: "A team folder",
    description: "Set the scripts folder to rwxr-x---: you do everything, the group can go in and list it, others are locked out. Use chmod -v.",
    solution: "chmod -v 750 scripts",
    hints: hint3("rwx is 7, r-x is 5, --- is 0.", "chmod works on folders too.", "chmod -v 750 scripts"),
  })),
  t(["chmod-octal"], 2, () => ({
    title: "Lock every script",
    description: "Set every .sh file in scripts to rwx------ in one command, with chmod -v.",
    solution: "chmod -v 700 scripts/*.sh",
    hints: hint3("rwx------ is 7, 0, 0.", "A glob like scripts/*.sh hands chmod all of them.", "chmod -v 700 scripts/*.sh"),
  })),
  t(["chmod-octal"], 2, () => ({
    title: "Two files at once",
    description: "Set both secrets.env and notes.txt to rw-r----- in one chmod -v.",
    solution: "chmod -v 640 secrets.env notes.txt",
    hints: hint3("rw- is 6, r-- is 4, --- is 0.", "chmod takes several files.", "chmod -v 640 secrets.env notes.txt"),
  })),
  t(["chmod-octal"], 3, (r, w) => {
    const mode = modeOf(w, "scripts/deploy.sh");
    return {
      title: "Copy the mode",
      description: "Give scripts/check.sh exactly the permissions scripts/deploy.sh has. Use a number and chmod -v.",
      solution: `chmod -v ${oct(mode)} scripts/check.sh`,
      hints: hint3("Read deploy.sh's mode with ls -l scripts.", `It's ${rwx(mode)}.`, `chmod -v ${oct(mode)} scripts/check.sh`),
    };
  }),
  t(["chmod-octal"], 3, (r, w) => {
    const path = pickFile(r, w, (m) => m & 0o007 && m & 0o070);
    if (!path) return null;
    const mode = modeOf(w, path) & ~0o007;
    return {
      title: "Shut out others",
      description: `Take every permission away from others on ${path}, and keep the owner's and group's as they are. Use a number and chmod -v.`,
      solution: `chmod -v ${oct(mode)} ${path}`,
      hints: hint3(`It's ${rwx(modeOf(w, path))} now (ls -l).`, "Keep the first two digits, make the last 0.", `chmod -v ${oct(mode)} ${path}`),
    };
  }),
  t(["chmod-octal"], 3, (r, w) => {
    const path = pickFile(r, w, (m) => !(m & 0o020));
    if (!path) return null;
    const mode = modeOf(w, path) | 0o020;
    return {
      title: "Let the group write",
      description: `Let the group write to ${path} too, changing nothing else. Use a number and chmod -v.`,
      solution: `chmod -v ${oct(mode)} ${path}`,
      hints: hint3(`It's ${rwx(modeOf(w, path))} now (ls -l).`, "w is 2: add 2 to the middle digit.", `chmod -v ${oct(mode)} ${path}`),
    };
  }),

  // chmod-symbolic
  t(["chmod-symbolic"], 1, () => ({
    title: "Run it, owner",
    description: "Let the owner run scripts/check.sh, with letters and chmod -v.",
    solution: "chmod -v u+x scripts/check.sh",
    hints: hint3("u is the owner (user), + adds.", "u+x adds execute for the owner.", "chmod -v u+x scripts/check.sh"),
  })),
  t(["chmod-symbolic"], 1, (r, w) => {
    const path = pickFile(r, w, (m) => m & 0o004);
    if (!path) return null;
    return {
      title: "Stop others reading",
      description: `Stop others from reading ${path}, with letters and chmod -v.`,
      solution: `chmod -v o-r ${path}`,
      hints: hint3("o is others, - removes.", "o-r removes read for others.", `chmod -v o-r ${path}`),
    };
  }),
  t(["chmod-symbolic"], 1, (r, w) => {
    const path = pickFile(r, w, (m) => !(m & 0o020));
    if (!path) return null;
    return {
      title: "Let the group edit",
      description: `Let the group write to ${path}, with letters and chmod -v.`,
      solution: `chmod -v g+w ${path}`,
      hints: hint3("g is the group.", "g+w adds write for the group.", `chmod -v g+w ${path}`),
    };
  }),
  t(["chmod-symbolic"], 2, (r, w) => {
    const path = pickFile(r, w, (m) => m & 0o077);
    if (!path) return null;
    return {
      title: "Group and others out",
      description: `Take every permission away from the group and others on ${path}, in one clause.`,
      solution: `chmod -v go-rwx ${path}`,
      hints: hint3("Letters can be combined: go means group and others.", "go-rwx removes all three.", `chmod -v go-rwx ${path}`),
    };
  }),
  t(["chmod-symbolic"], 2, (r, w) => {
    const path = pickFile(r, w, (m) => m & 0o020);
    if (!path) return null;
    return {
      title: "Two changes, one command",
      description: `On ${path}: let the owner run it and stop the group writing, in one chmod -v.`,
      solution: `chmod -v u+x,g-w ${path}`,
      hints: hint3("Join clauses with a comma, no spaces.", "u+x and g-w.", `chmod -v u+x,g-w ${path}`),
    };
  }),
  t(["chmod-symbolic"], 2, (r, w) => {
    const path = pickFile(r, w, (m) => !(m & 0o004));
    if (!path) return null;
    return {
      title: "Everyone may read",
      description: `Let everyone (owner, group, others) read ${path}, with letters and chmod -v.`,
      solution: `chmod -v a+r ${path}`,
      hints: hint3("a means all three.", "a+r adds read for everybody.", `chmod -v a+r ${path}`),
    };
  }),
  t(["chmod-symbolic"], 3, (r, w) => {
    const path = pickFile(r, w, (m) => m & 0o002);
    if (!path) return null;
    return {
      title: "Exactly nothing",
      description: `Others must have no permissions at all on ${path}. Set it exactly with =, and chmod -v.`,
      solution: `chmod -v o= ${path}`,
      hints: hint3("= sets exactly, removing whatever isn't listed.", "o= with nothing after it means none.", `chmod -v o= ${path}`),
    };
  }),
  t(["chmod-symbolic"], 3, () => ({
    title: "Set all three",
    description: "Set scripts/backup.sh exactly: owner everything, group read and run, others nothing. Use letters and chmod -v.",
    solution: "chmod -v u=rwx,g=rx,o= scripts/backup.sh",
    hints: hint3("Use = for each of u, g, o.", "u=rwx,g=rx,o=", "chmod -v u=rwx,g=rx,o= scripts/backup.sh"),
  })),
  t(["chmod-symbolic"], 3, (r, w) => (((modeOf(w, "scripts/check.sh") >> 3) & 7) === modeOf(w, "scripts/check.sh") >> 6 ? null : {
    title: "Group like owner",
    description: "Give the group of scripts/check.sh the same permissions its owner has, without spelling them out.",
    solution: "chmod -v g=u scripts/check.sh",
    hints: hint3("After =, a class letter copies that class.", "g=u: group gets what the user has.", "chmod -v g=u scripts/check.sh"),
  })),

  // umask
  t(["umask"], 1, () => ({
    title: "The current umask",
    description: "Print the umask: the permissions new files and folders will NOT get.",
    solution: "umask",
    hints: hint3("It's a shell builtin.", "With no arguments it prints the mask.", "umask"),
  })),
  t(["umask"], 1, () => ({
    title: "The umask in letters",
    description: "Print what the umask allows, as letters (u=...,g=...,o=...).",
    solution: "umask -S",
    hints: hint3("umask has a flag for symbolic output.", "-S", "umask -S"),
  })),
  t(["umask"], 1, (r) => {
    const mask = r.pick(["077", "027", "002"]);
    return {
      title: `Try umask ${mask}`,
      description: `Set the umask to ${mask}, then print what it allows as letters. (Join two commands with ;)`,
      solution: `umask ${mask}; umask -S`,
      hints: hint3(`umask ${mask} sets it.`, "Then umask -S shows what's allowed.", `umask ${mask}; umask -S`),
    };
  }),
  t(["umask"], 2, (r) => {
    const [mask, mode] = r.pick([["027", 0o640], ["077", 0o600], ["002", 0o664]]);
    return {
      title: `New files: ${rwx(mode)}`,
      description: `New files must come out ${rwx(mode)}. Set a umask, create report.txt with touch, and show it with ls -l report.txt.`,
      solution: `umask ${mask}; touch report.txt; ls -l report.txt`,
      hints: hint3("Files start from 666 (rw-rw-rw-); the umask takes bits away.", `666 minus ${oct(mode)} leaves the bits to mask.`, `umask ${mask}; touch report.txt; ls -l report.txt`),
    };
  }),
  t(["umask"], 2, (r) => {
    const [mask, mode] = r.pick([["027", 0o750], ["077", 0o700], ["002", 0o775]]);
    return {
      title: `New folders: ${rwx(mode)}`,
      description: `New folders must come out ${rwx(mode)}. Set a umask, create the folder reports with mkdir, and show it with ls -ld reports.`,
      solution: `umask ${mask}; mkdir reports; ls -ld reports`,
      hints: hint3("Folders start from 777; the umask takes bits away.", `777 minus ${oct(mode)} is the mask.`, `umask ${mask}; mkdir reports; ls -ld reports`),
    };
  }),
  t(["umask"], 2, (r) => {
    const mask = r.pick(["026", "007", "037"]);
    return {
      title: `What umask ${mask} leaves`,
      description: `Set the umask to ${mask}, create draft.txt, and show it with ls -l draft.txt.`,
      solution: `umask ${mask}; touch draft.txt; ls -l draft.txt`,
      hints: hint3("Join the commands with ;", "touch creates the file.", `umask ${mask}; touch draft.txt; ls -l draft.txt`),
    };
  }),
  t(["umask"], 3, () => ({
    title: "Files and folders together",
    description: "One umask must give new files rw-r----- AND new folders rwxr-x---. Set it, create a.txt (touch) and the folder d (mkdir), then ls -ld a.txt d.",
    solution: "umask 027; touch a.txt; mkdir d; ls -ld a.txt d",
    hints: hint3("Several umasks give rw-r----- files, but only one also gives rwxr-x--- folders.", "777 minus 750 is 027.", "umask 027; touch a.txt; mkdir d; ls -ld a.txt d"),
  })),
  t(["umask"], 3, (r) => {
    const [letters, mode] = r.pick([["u=rwx,g=rx,o=", "rwxr-x---"], ["u=rwx,g=,o=", "rwx------"], ["u=rwx,g=rwx,o=rx", "rwxrwxr-x"]]);
    return {
      title: "Letters in, number out",
      description: `Set the umask in letter form so new folders get ${mode}, then print the umask as a number.`,
      solution: `umask ${letters}; umask`,
      hints: hint3("umask u=...,g=...,o=... lists what's ALLOWED.", `${mode} is ${letters}.`, `umask ${letters}; umask`),
    };
  }),
  t(["umask", "chmod-symbolic"], 3, () => ({
    title: "+x obeys the umask",
    description: "Set umask 077, then run chmod -v +x on scripts/check.sh (no u, g, or o). Who gets execute?",
    solution: "umask 077; chmod -v +x scripts/check.sh",
    hints: hint3("Without u/g/o, chmod only adds what the umask allows.", "Join with ;", "umask 077; chmod -v +x scripts/check.sh"),
  })),
];

export { PERM_TEMPLATES };
