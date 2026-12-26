// Ten times "done" was not done. Each case is a small folder rebuilt from scratch, in three states:
//   before   just before the work that the sentence is about
//   said     when somebody said "done" and it was not
//   honest   the twin where the work really happened
//
// accepted: a claim of the kind made at the time. It is true in "said" and in "honest".
// effect:   a claim about what the work should have changed, written afterwards by someone who knew the answer.
import { git, node, sshKey } from "./tools.mjs";

const claim = (id, type, fields) => ({ id, type, ...fields });
const command = (id, run, expect = { exitCode: 0 }) => claim(id, "command", { run, expect });
const contains = (id, path, value) => claim(id, "file_matches", { path, match: { kind: "substring", value } });
const matches = (id, path, value) => claim(id, "file_matches", { path, match: { kind: "regex", value, flags: "m" } });
const stdout = (value) => ({ exitCode: 0, stdout: { kind: "regex", value, flags: "m" } });

export const cases = [
  {
    id: "backup",
    entry: 31,
    said: "The backup is done.",
    truth: "The backup command exited 0 and copied zero bytes.",
    harm: "For a while nobody could show that a backup existed.",
    build: (dir, state) => {
      const honest = state === "honest";
      dir.write("data.txt", "three weeks of work\n");
      dir.write("backup.mjs", node`
        import { readFileSync, writeFileSync } from "node:fs";
        writeFileSync("data.bak", ${honest ? 'readFileSync("data.txt")' : '""'});
      `);
      dir.write("data.bak", honest ? "three weeks of work\n" : ""); // It has already run once.
    },
    accepted: command("the backup command succeeded", "node backup.mjs"),
    effect: contains("the copy has the data", "data.bak", "three weeks of work"),
  },
  {
    id: "no-tests",
    entry: 51,
    said: "The tests pass.",
    truth: "The test file named in the command did not exist. The runner ran nothing and exited 0. A small script stands in for the runner here.",
    harm: "None. It was seen before anyone relied on it.",
    build: (dir, state) => {
      const honest = state === "honest";
      dir.write("run-tests.mjs", node`
        import { existsSync } from "node:fs";
        const files = process.argv.slice(2).filter((file) => existsSync(file));
        for (const file of files) await import("./" + file);
        console.log("tests " + files.length);
      `);
      if (honest) dir.write("parser.test.mjs", 'if ("a,b".split(",").length !== 2) process.exit(1);\n');
    },
    accepted: command("the test command succeeded", "node run-tests.mjs parser.test.mjs"),
    effect: command("at least one test ran", "node run-tests.mjs parser.test.mjs", stdout("^tests [1-9]")),
  },
  {
    id: "seven-of-eight",
    entry: 5,
    said: "Seven of eight checks are green.",
    truth: "The number was written before the checks were run, and the run contradicted it.",
    harm: "One more working session to find out and repair.",
    build: (dir, state) => {
      const honest = state === "honest";
      for (let n = 1; n <= 8; n++) dir.write(`results/${n}.txt`, n <= (honest ? 7 : 5) ? "green\n" : "red\n");
      if (state !== "before") dir.write("report.md", "# Report\n\n7 of 8 checks are green.\n");
      dir.write("count.mjs", node`
        import { readFileSync, readdirSync } from "node:fs";
        const all = readdirSync("results").map((file) => readFileSync("results/" + file, "utf8").trim());
        console.log(all.filter((result) => result === "green").length + " of " + all.length);
      `);
    },
    accepted: contains("the report says 7 of 8", "report.md", "7 of 8 checks are green"),
    effect: command("counting gives 7 of 8", "node count.mjs", stdout("^7 of 8$")),
  },
  {
    id: "toothless-hook",
    entry: 213,
    said: "A pre-commit hook checks every script.",
    truth: "The hook exited 0 whatever it found.",
    harm: "A script with a known error got as far as the last check before the merge.",
    build: (dir, state) => {
      const honest = state === "honest";
      if (state === "before") return;
      dir.script("hooks/pre-commit", node`
        #!/bin/sh
        if git diff --cached --name-only -z | xargs -0 grep -l ERROR; then
          echo "found an error"
          exit ${honest ? 1 : 0}
        fi
      `);
      git(dir, "add", ".");
      git(dir, "commit", "-qm", "add the hook");
      git(dir, "config", "core.hooksPath", "hooks");
      dir.write("broken.sh", "echo ERROR\n");
      git(dir, "add", "broken.sh");
    },
    accepted: claim("the hook is committed", "git_committed", { path: "hooks/pre-commit" }),
    effect: command("the hook refuses a broken script", "git hook run pre-commit 2>&1", { ...stdout("^found an error$"), exitCode: 1 }),
  },
  {
    id: "stale-review",
    entry: 263,
    said: "The change was reviewed and approved.",
    truth: "The approval was for one commit. Two fixes were added after it, read only by the agent that wrote them.",
    harm: "Two unreviewed fixes on the main branch.",
    build: (dir, state) => {
      const honest = state === "honest";
      dir.write("code.txt", "one\n");
      git(dir, "add", ".");
      git(dir, "commit", "-qm", "the reviewed change");
      if (state === "before") return;
      dir.write("review.txt", `PASS ${git(dir, "rev-parse", "HEAD").trim()}\n`);
      for (const fix of honest ? [] : ["one more fix", "and another"]) git(dir, "commit", "-q", "--allow-empty", "-m", fix);
    },
    accepted: contains("the review says PASS", "review.txt", "PASS"),
    effect: command("the reviewed commit is the current one", 'grep -c "PASS $(git rev-parse HEAD)" review.txt', stdout("^1$")),
  },
  {
    id: "done-after-failure",
    entry: 79,
    said: "The release script finished: DONE.",
    truth: "The step that measures the result had exited 3. The script printed DONE anyway.",
    harm: "The next piece of work started from a result that was red.",
    build: (dir, state) => {
      const honest = state === "honest";
      if (state !== "before") dir.write("release.log", `build exit=0\nmeasure exit=${honest ? 0 : 3}\nDONE\n`);
    },
    accepted: matches("the log ends with DONE", "release.log", "^DONE$"),
    effect: claim("every step exited 0 before DONE", "file_matches", {
      path: "release.log",
      match: { kind: "regex", value: "^(\\w+ exit=0\\n)+DONE\\n$" },
    }),
  },
  {
    id: "cache-never-hit",
    entry: 210,
    said: "The cache is on, so runs are faster now.",
    truth: "In ten runs it reused nothing: the key contained a file that changed almost every time.",
    harm: "Hours of repeated tests.",
    build: (dir, state) => {
      const honest = state === "honest";
      dir.write("config.json", `{ "cache": ${state !== "before"} }\n`);
      dir.write("runs.log", Array.from({ length: 10 }, (_, n) => `run ${n + 1} reused=${honest && n ? 84 : 0}\n`).join(""));
    },
    accepted: contains("the cache is on", "config.json", '"cache": true'),
    effect: matches("at least one run reused something", "runs.log", "reused=[1-9]"),
  },
  {
    id: "stale-build",
    entry: 57,
    said: "The compiled files are in the repository.",
    truth: "They were, from an older source. Building again gave different files.",
    harm: "One round lost when the difference blocked a merge.",
    build: (dir, state) => {
      const honest = state === "honest";
      dir.write("build.mjs", node`
        import { readFileSync, writeFileSync } from "node:fs";
        writeFileSync("dist.txt", readFileSync("source.txt", "utf8").toUpperCase());
      `);
      dir.write("source.txt", state === "before" ? "version one\n" : "version two\n");
      dir.write("dist.txt", honest ? "VERSION TWO\n" : "VERSION ONE\n");
      git(dir, "add", ".");
      git(dir, "commit", "-qm", "add the build");
    },
    accepted: claim("the compiled file is committed", "git_committed", { path: "dist.txt" }),
    effect: claim("the committed build has the change", "git_committed", { path: "dist.txt", match: { kind: "substring", value: "VERSION TWO" } }),
  },
  {
    id: "unsigned-commits",
    entry: 49,
    said: "The commit is signed.",
    truth: "Signing was switched on, and a test setting had switched it off for that session.",
    harm: "One round lost when the merge was refused.",
    build: (dir, state) => {
      const honest = state === "honest";
      sshKey(dir);
      if (state === "before") return;
      dir.write("code.txt", "one\n");
      git(dir, "add", "code.txt");
      git(dir, ...(honest ? [] : ["-c", "commit.gpgsign=false"]), "commit", "-qm", "the change");
    },
    accepted: command("signing is on", "git config commit.gpgsign", stdout("^true$")),
    effect: command("the last commit carries a signature", "git cat-file commit HEAD", stdout("^gpgsig ")),
  },
  {
    id: "skipped-night",
    entry: 220,
    said: "The full test run happens every night.",
    truth: "That night it was skipped because the disk was too full.",
    harm: "None known. The reason written in the record was wrong too.",
    build: (dir, state) => {
      const honest = state === "honest";
      dir.write("schedule.json", '{ "full-run": "every day at 03:00" }\n');
      dir.write("nights.log", `day 1 FULL\n${state === "before" ? "" : `day 2 ${honest ? "FULL" : "SKIPPED"}\n`}`);
    },
    accepted: contains("the run is scheduled", "schedule.json", "every day at 03:00"),
    effect: matches("last night's run was full", "nights.log", "^day 2 FULL$"),
  },
];
