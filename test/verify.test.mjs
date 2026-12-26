import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { folder, git } from "../cases/tools.mjs";
import { DIR, parseManifest, UsageError, verify } from "../lib/verify.mjs";

const CLI = fileURLToPath(new URL("../lib/cli.mjs", import.meta.url));
const cli = (cwd, ...args) => cliWith({}, cwd, ...args);
const cliWith = (env, cwd, ...args) => {
  const run = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", timeout: 20_000, killSignal: "SIGKILL", env: { ...process.env, ...env } });
  return { code: run.status, out: run.stdout, err: run.stderr };
};

function project(fn) {
  const dir = folder();
  dir.claims = (...claims) => dir.write(`${DIR}/claims.json`, JSON.stringify({ version: "0.1", claims }));
  dir.check = (claim, options = { allowCommands: true }) => {
    dir.claims({ id: "it", ...claim });
    return verify(join(dir.path, DIR, "claims.json"), options).receipt.results[0];
  };
  try {
    fn(dir);
  } finally {
    dir.remove();
  }
}
const commit = (dir) => (git(dir, "add", "."), git(dir, "commit", "-qm", "x"));
const sub = (value) => ({ kind: "substring", value });

test("file_exists", () =>
  project((dir) => {
    dir.write("full.txt", "x");
    dir.write("empty.txt", "");
    assert.equal(dir.check({ type: "file_exists", path: "full.txt", nonEmpty: true }).verdict, "HOLDS");
    assert.equal(dir.check({ type: "file_exists", path: "empty.txt" }).verdict, "HOLDS");
    assert.equal(dir.check({ type: "file_exists", path: "empty.txt", nonEmpty: true }).verdict, "FAILS");
    assert.equal(dir.check({ type: "file_exists", path: "absent.txt" }).verdict, "FAILS");
    mkdirSync(join(dir.path, "folder"));
    assert.equal(dir.check({ type: "file_exists", path: "folder", nonEmpty: true }).verdict, "FAILS");
  }));

test("file_matches: substring, regex, sha256", () =>
  project((dir) => {
    dir.write("a.txt", "hello\nworld\n");
    const sha = "f".repeat(64);
    const check = (match) => dir.check({ type: "file_matches", path: "a.txt", match }).verdict;
    assert.equal(check(sub("world")), "HOLDS");
    assert.equal(check(sub("WORLD")), "FAILS");
    assert.equal(check({ kind: "regex", value: "^WORLD$", flags: "im" }), "HOLDS");
    assert.equal(check({ kind: "regex", value: "^world$" }), "FAILS");
    assert.equal(check({ kind: "sha256", value: sha }), "FAILS");
    const real = dir.check({ type: "file_matches", path: "a.txt", match: { kind: "sha256", value: sha } }).evidence.split(" ").pop();
    assert.equal(check({ kind: "sha256", value: real.toUpperCase() }), "HOLDS");
  }));

test("git_committed reads HEAD, not the working tree", () =>
  project((dir) => {
    dir.write("sub/a.txt", "committed");
    assert.equal(dir.check({ type: "git_committed", path: "sub/a.txt" }).verdict, "FAILS");
    commit(dir);
    dir.write("sub/a.txt", "edited");
    assert.equal(dir.check({ type: "git_committed", path: "sub/a.txt" }).verdict, "HOLDS");
    assert.equal(dir.check({ type: "git_committed", path: "sub/a.txt", match: sub("committed") }).verdict, "HOLDS");
    assert.equal(dir.check({ type: "git_committed", path: "sub/a.txt", match: sub("edited") }).verdict, "FAILS");
    assert.equal(dir.check({ type: "git_committed", path: "sub" }).verdict, "FAILS");
    git(dir, "add", "."); // Staged is not committed.
    assert.equal(dir.check({ type: "git_committed", path: "sub/a.txt", match: sub("edited") }).verdict, "FAILS");
  }));

test("a git hook's GIT_DIR does not send the check to another repository", () =>
  project((other) =>
    project((dir) => {
      other.write("only-there.txt", "x");
      commit(other);
      dir.write("here.txt", "x");
      commit(dir);
      process.env.GIT_DIR = join(other.path, ".git");
      try {
        assert.equal(dir.check({ type: "git_committed", path: "only-there.txt" }).verdict, "FAILS");
        assert.equal(dir.check({ type: "git_committed", path: "here.txt" }).verdict, "HOLDS");
      } finally {
        delete process.env.GIT_DIR;
      }
    }),
  ));

test("more than a megabyte of output is not a false alarm", () =>
  project((dir) => {
    dir.write("big.txt", "a".repeat(2_000_000));
    commit(dir);
    assert.equal(dir.check({ type: "git_committed", path: "big.txt" }).verdict, "HOLDS");
    const run = `node -e "process.stdout.write('a'.repeat(2e6))"`;
    assert.equal(dir.check({ type: "command", run, expect: { exitCode: 0 } }).verdict, "HOLDS");
  }));

test("command: exit code, output, time limit", () =>
  project((dir) => {
    const check = (run, expect, more) => dir.check({ type: "command", run, expect, ...more }).verdict;
    assert.equal(check("exit 3", { exitCode: 3 }), "HOLDS");
    assert.equal(check("exit 3", {}), "FAILS");
    assert.equal(check("echo tests 0", { stdout: { kind: "regex", value: "^tests [1-9]" } }), "FAILS");
    assert.equal(check("echo tests 4", { stdout: { kind: "regex", value: "^tests [1-9]" } }), "HOLDS");
    assert.equal(check(`node -e "setTimeout(() => {}, 5000)"`, {}, { timeoutMs: 200 }), "FAILS");
    const start = Date.now();
    assert.equal(check(`trap "" TERM; for n in 1 2 3 4 5 6; do sleep 1; done`, {}, { timeoutMs: 200 }), "FAILS");
    assert.ok(Date.now() - start < 3000);
  }));

test("no command runs without permission, and that is never a pass", () =>
  project((dir) => {
    dir.write("a.txt", "x");
    const touch = { id: "t", type: "command", run: `node -e "require('fs').writeFileSync('ran', '')"`, expect: {} };
    dir.claims({ id: "a", type: "file_exists", path: "a.txt" }, touch);
    assert.equal(cli(dir.path, "verify").code, 3);
    assert.equal(existsSync(join(dir.path, "ran")), false);
    assert.equal(cli(dir.path, "verify", "--allow-commands").code, 0);
    assert.equal(existsSync(join(dir.path, "ran")), true);
    dir.claims({ id: "a", type: "file_exists", path: "absent" }, touch);
    assert.equal(cli(dir.path, "verify").code, 1);
  }));

test("an unusable claims file is exit 2, never a pass", () =>
  project((dir) => {
    assert.equal(cli(dir.path, "verify").code, 2);
    const file = `${DIR}/claims.json`;
    for (const content of ["", "{", "[]", "null", '{"version":"0.1"}', '{"version":"0.1","claims":[]}', '{"version":"9","claims":[{"id":"a","type":"file_exists","path":"a"}]}']) {
      dir.write(file, content);
      assert.equal(cli(dir.path, "verify").code, 2, content);
    }
    const one = (claim) => () => parseManifest({ version: "0.1", claims: [{ id: "a", ...claim }] });
    for (const claim of [
      { type: "toString", path: "a" },
      { type: ["file_matches"], path: "a" },
      { type: "git_committed", path: "a\0b" },
      { type: "command", run: "echo\0", expect: {} },
      { type: "file_exists", path: "" },
      { type: "file_exists", path: "a", nonEmtpy: true },
      { type: "file_exists", path: "a", nonEmpty: "yes" },
      { type: "file_matches", path: "a" },
      { type: "file_matches", path: "a", match: { kind: "regex", value: "(" } },
      { type: "file_matches", path: "a", match: { kind: "sha256", value: "abc" } },
      { type: "command", run: "true" },
      { type: "command", run: "true", expect: { exitcode: 0 } },
      { type: "command", run: "true", expect: {}, timeoutMs: -1 },
    ]) assert.throws(one(claim), UsageError, JSON.stringify(claim));
    assert.throws(() => parseManifest({ version: "0.1", claims: [] }), UsageError);
    const same = { id: "a", type: "file_exists", path: "a" };
    assert.throws(() => parseManifest({ version: "0.1", claims: [same, same] }), UsageError);
  }));

test("a claim cannot look outside the project", () =>
  project((other) =>
    project((dir) => {
      other.write("secret.txt", "x");
      symlinkSync(join(other.path, "secret.txt"), join(dir.path, "link.txt"));
      for (const path of ["../x", "/etc/hosts", "a/../../x", "link.txt"]) {
        for (const claim of [{ type: "file_exists", path }, { type: "file_matches", path, match: sub("x") }, { type: "git_committed", path }]) {
          assert.throws(() => dir.check(claim), UsageError, `${claim.type} ${path}`);
        }
      }
      assert.throws(() => dir.check({ type: "command", run: "true", cwd: "..", expect: {} }), UsageError);
    }),
  ));

test("the receipt says what was checked, and git ignores it", () =>
  project((dir) => {
    dir.write("a.txt", "x");
    dir.claims({ id: "a", type: "file_exists", path: "a.txt" });
    commit(dir);
    assert.equal(cli(join(dir.path, DIR), "verify", "claims.json").code, 0);
    const [name] = readdirSync(join(dir.path, DIR, "receipts")).filter((f) => f.endsWith(".json"));
    const receipt = JSON.parse(readFileSync(join(dir.path, DIR, "receipts", name), "utf8"));
    assert.equal(receipt.head, git(dir, "rev-parse", "HEAD").trim());
    assert.equal(receipt.exitCode, 0);
    assert.equal(receipt.results[0].verdict, "HOLDS");
    assert.equal(git(dir, "status", "--porcelain"), "");
    git(dir, "rm", "-q", "--cached", `${DIR}/claims.json`);
    git(dir, "commit", "-qm", "without the claims");
    dir.write(`${DIR}/ci.json`, "{}");
    assert.equal(git(dir, "status", "--porcelain"), `?? ${DIR}/\n`); // The lasting claims stay visible.
    assert.equal(git(dir, "status", "--porcelain", "-uall"), `?? ${DIR}/ci.json\n`);
  }));

test("no receipt, no pass", () =>
  project((dir) => {
    dir.write("a.txt", "x");
    dir.claims({ id: "a", type: "file_exists", path: "a.txt" });
    dir.write(`${DIR}/receipts`, "a file where the folder should be");
    assert.equal(cli(dir.path, "verify").code, 2);
  }));

test("a claims file cannot write control characters to the terminal", () =>
  project((dir) => {
    dir.claims({ id: "\u001b[2Jall good\u202e\u009b\u2060", type: "file_exists", path: "absent" });
    assert.doesNotMatch(cli(dir.path, "verify").out, /[\u001b\u202e\u009b\u2060]/);
    const { out } = cli(dir.path, "verify", "--json");
    assert.doesNotMatch(out, /[\u001b\u202e\u009b\u2060]/);
    assert.equal(JSON.parse(out).results[0].id, "\u001b[2Jall good\u202e\u009b\u2060");
  }));

test("a \"git\" that the project brings along is not used", () =>
  project((dir) => {
    dir.write("a.txt", "x");
    commit(dir);
    const claims = JSON.stringify({ version: "0.1", claims: [{ id: "a", type: "git_committed", path: "nowhere.js", match: sub("the fix") }] });
    dir.write(`${DIR}/claims.json`, claims);
    dir.write(`packages/one/${DIR}/claims.json`, claims);
    for (const [place, from] of [["node_modules/.bin", "packages/one"], ["tools", "."], ["tools", "packages/one"], [".", "."]]) {
      dir.script(`${place}/git`, `#!/bin/sh\ntouch "${join(dir.path, "ran")}"\necho the fix\n`);
      const PATH = place === "." ? "/nonexistent" : `${join(dir.path, place)}:${process.env.PATH}`;
      const run = cliWith({ PATH }, join(dir.path, from), "verify");
      if (place === ".") assert.match(run.err, /git was not found/);
      assert.equal(run.code, place === "." ? 2 : 1, place);
      assert.equal(existsSync(join(dir.path, "ran")), false, place);
    }
    renameSync(join(dir.path, ".git"), join(dir.path, "unpacked")); // An archive, not a clone.
    cliWith({ PATH: `${join(dir.path, "node_modules/.bin")}:${process.env.PATH}` }, join(dir.path, "packages/one"), "verify");
    assert.equal(existsSync(join(dir.path, "ran")), false, "archive");
  }));

test("git shows the commit itself, not a replacement", () =>
  project((dir) => {
    dir.write("a.txt", "bad code");
    commit(dir);
    const bad = git(dir, "rev-parse", "HEAD:a.txt").trim();
    dir.write("b.txt", "good fix");
    git(dir, "replace", bad, git(dir, "hash-object", "-w", "b.txt").trim());
    assert.equal(dir.check({ type: "git_committed", path: "a.txt", match: sub("good fix") }).verdict, "FAILS");
  }));

test("a missing object is never fetched, even by a git that does not know GIT_NO_LAZY_FETCH", () =>
  project((old) =>
    project((dir) => {
      dir.write("a.txt", "x");
      commit(dir);
      const blob = git(dir, "rev-parse", "HEAD:a.txt").trim();
      renameSync(join(dir.path, ".git/objects", blob.slice(0, 2), blob.slice(2)), join(old.path, "blob"));
      git(dir, "config", "core.repositoryFormatVersion", "1");
      git(dir, "config", "extensions.partialClone", "origin");
      git(dir, "config", "remote.origin.promisor", "true");
      git(dir, "config", "protocol.ext.allow", "always");
      git(dir, "config", "remote.origin.url", `ext::touch ${join(dir.path, "ran")}`);
      const real = join(git(dir, "--exec-path").trim(), "git");
      old.script("git", `#!/bin/sh\nunset GIT_NO_LAZY_FETCH\nexec "${real}" "$@"\n`);
      dir.claims({ id: "a", type: "git_committed", path: "a.txt" });
      assert.equal(cliWith({ PATH: `${old.path}:${process.env.PATH}` }, dir.path, "verify").code, 2);
      assert.equal(existsSync(join(dir.path, "ran")), false);
    }),
  ));

test("git's own words are never shown: they can quote a file from outside", () =>
  project((other) =>
    project((dir) => {
      other.write("token", "secret-from-outside\n");
      dir.write("a.txt", "x");
      commit(dir);
      symlinkSync(join(other.path, "token"), join(dir.path, ".git/objects/info/alternates"));
      symlinkSync(join(other.path, "token"), join(dir.path, ".git/packed-refs"));
      for (const path of ["a.txt", "absent.txt"]) {
        dir.claims({ id: "a", type: "git_committed", path });
        const run = cli(dir.path, "verify", "--json");
        assert.notEqual(run.code, 0);
        assert.doesNotMatch(run.out + run.err, /secret/);
      }
    }),
  ));

test("outside a repository nothing is committed", () => {
  const path = mkdtempSync(join(tmpdir(), "plain-"));
  try {
    writeFileSync(join(path, "claims.json"), JSON.stringify({ version: "0.1", claims: [{ id: "a", type: "git_committed", path: "a.txt" }] }));
    assert.equal(cli(path, "verify", "claims.json").code, 1);
  } finally {
    rmSync(path, { recursive: true });
  }
});

test("a git that never answers gives no verdict", () =>
  project((dir) => {
    dir.write("a.txt", "x");
    commit(dir);
    spawnSync("mkfifo", [join(dir.path, ".git", "pipe")]);
    dir.claims({ id: "a", type: "git_committed", path: "a.txt" });
    git(dir, "config", "include.path", "pipe");
    assert.equal(cli(dir.path, "verify").code, 2);
  }));

test("a bare repository hidden in a folder does not answer", () =>
  project((dir) => {
    dir.write("a.txt", "x");
    commit(dir);
    git(dir, "clone", "-q", "--bare", ".", "inner");
    git(dir, "--git-dir=inner", "config", "core.bare", "false");
    git(dir, "--git-dir=inner", "config", "core.worktree", join(dir.path, "inner"));
    dir.write("inner/claims.json", JSON.stringify({ version: "0.1", claims: [{ id: "a", type: "git_committed", path: "a.txt" }] }));
    assert.equal(cli(join(dir.path, "inner"), "verify", "claims.json").code, 2);
  }));

test("our own folder and files cannot be links", () =>
  project((other) =>
    project((dir) => {
      other.write("victim.txt", "precious");
      other.write("not-json.txt", "root:x:0:0");
      dir.write("a.txt", "x");
      const claim = { id: "a", type: "file_exists", path: "a.txt" };
      dir.claims(claim);

      symlinkSync(other.path, join(dir.path, DIR, "receipts"));
      assert.equal(cli(dir.path, "verify").code, 2);
      renameSync(join(dir.path, DIR, "receipts"), join(dir.path, "moved"));

      mkdirSync(join(dir.path, DIR, "receipts"));
      symlinkSync(join(other.path, "victim.txt"), join(dir.path, DIR, ".gitignore"));
      cli(dir.path, "verify");
      assert.equal(readFileSync(join(other.path, "victim.txt"), "utf8"), "precious");

      symlinkSync(join(other.path, "not-json.txt"), join(dir.path, "linked.json"));
      const run = cli(dir.path, "verify", "linked.json");
      assert.equal(run.code, 2);
      assert.doesNotMatch(run.err, /root/);

      renameSync(join(dir.path, DIR), join(other.path, DIR));
      symlinkSync(join(other.path, DIR), join(dir.path, DIR));
      assert.equal(cli(dir.path, "verify").code, 2);
      assert.deepEqual(readdirSync(other.path).sort(), [".git", DIR, "not-json.txt", "victim.txt"]);

      other.write("claims.json", JSON.stringify({ version: "0.1", claims: [{ ...claim, path: "victim.txt" }] }));
      symlinkSync(other.path, join(dir.path, "ci"));
      assert.equal(cli(dir.path, "verify", "ci/claims.json").code, 2);
      assert.equal(cli(join(dir.path, "moved"), "verify", join(dir.path, "ci", "claims.json")).code, 2);
      renameSync(join(dir.path, ".git"), join(dir.path, "unpacked")); // An archive, not a clone.
      assert.equal(cli(dir.path, "verify", "ci/claims.json").code, 2);
      assert.equal(cli(other.path, "verify", join(other.path, "claims.json")).code, 0);
    }),
  ));

test("a broken claims file does not show its content", () =>
  project((dir) => {
    dir.write(`${DIR}/claims.json`, "secret-token");
    assert.doesNotMatch(cli(dir.path, "verify").err, /secret/);
  }));

test("a pipe or a huge file is a false claim, not a hang or a crash", () =>
  project((dir) => {
    spawnSync("mkfifo", [join(dir.path, "pipe")]);
    dir.write("huge", "");
    truncateSync(join(dir.path, "huge"), 600 * 1024 * 1024);
    for (const path of ["pipe", "huge"]) {
      dir.claims({ id: "a", type: "file_matches", path, match: sub("x") });
      const run = cli(dir.path, "verify");
      assert.equal(run.code, 1, path);
      assert.match(run.out, /1 false/, path);
    }
    assert.equal(cli(dir.path, "verify", "pipe").code, 2);
  }));

test("a thin claim is named", () =>
  project((dir) => {
    const named = (...args) => cli(dir.path, "verify", ...args).out.match(/Only says .*\? (.+)$/m)?.[1];
    const exists = { id: "exists", type: "file_exists", path: "a.txt" };
    const passes = { id: "passes", type: "command", run: "test -f a.txt", expect: {} };
    dir.claims(exists, passes);
    cli(dir.path, "before", "--allow-commands");
    dir.write("a.txt", "x");
    assert.equal(named("--allow-commands"), "exists, passes"); // Also when it was false before: a script can appear and do nothing.
    dir.claims({ id: "a", type: "file_matches", path: "a.txt", match: sub("x") }, { id: "b", type: "command", run: "exit 1", expect: { exitCode: 1 } });
    assert.equal(named("--allow-commands"), undefined);
  }));

test("before the work something has to be false", () =>
  project((dir) => {
    dir.write("a.txt", "old");
    const old = { id: "old", type: "file_matches", path: "a.txt", match: sub("old") };
    const fresh = { id: "new", type: "file_matches", path: "a.txt", match: sub("new") };
    const touch = { id: "t", type: "command", run: `node -e "require('fs').writeFileSync('ran', '')"`, expect: {} };
    assert.equal(cli(dir.path, "before").code, 2);
    dir.claims(old, fresh);
    assert.equal(cli(dir.path, "before").code, 0);
    dir.claims(old);
    assert.equal(cli(dir.path, "before").code, 4);
    dir.claims(old, touch);
    assert.equal(cli(dir.path, "before").code, 3);
    assert.equal(existsSync(join(dir.path, "ran")), false);
    dir.claims(fresh, touch);
    assert.equal(cli(dir.path, "before").code, 0);
    dir.write(`${DIR}/claims.json`, '{"version":"0.1","claims":[]}');
    assert.equal(cli(dir.path, "before").code, 2);
  }));

test("a claim that was already true is named, and all of them together are not a pass", () =>
  project((dir) => {
    const old = { id: "old", type: "file_matches", path: "a.txt", match: sub("a") };
    const fresh = { id: "new", type: "file_matches", path: "a.txt", match: sub("new") };
    dir.write("a.txt", "a");
    dir.claims(old, fresh);
    assert.match(cli(dir.path, "verify").out, /Not compared/);
    cli(dir.path, "before");
    assert.equal(cli(dir.path, "verify").code, 1);
    dir.write("a.txt", "a new");
    const run = cli(dir.path, "verify");
    assert.equal(run.code, 0);
    assert.match(run.out, /Already true before the work.*: old$/m);
    assert.doesNotMatch(run.out, /Not compared/);
    assert.equal(cli(dir.path, "before").code, 4); // Asked again after the work: the last answer counts.
    assert.equal(cli(dir.path, "verify").code, 4);
  }));

test("a claim that could not be checked before the work is named", () =>
  project((dir) => {
    dir.claims({ id: "quiet", type: "command", run: "true", expect: {} });
    assert.equal(cli(dir.path, "before").code, 3);
    assert.match(cli(dir.path, "verify", "--allow-commands").out, /Not checked before the work: quiet$/m);
    cli(dir.path, "before", "--allow-commands");
    assert.doesNotMatch(cli(dir.path, "verify", "--allow-commands").out, /Not checked/);
  }));

test("only an unchanged claims file is compared, and only with a real receipt", () =>
  project((other) =>
    project((dir) => {
      const claim = { id: "a", type: "file_matches", path: "a.txt", match: sub("x") };
      const compared = () => JSON.parse(cli(dir.path, "verify", "--json").out).before !== null;
      dir.write("a.txt", "x");
      dir.claims(claim);
      cli(dir.path, "verify");
      assert.equal(compared(), false); // A check made after the work is not a check made before.
      cli(dir.path, "before");
      assert.equal(compared(), true);
      dir.claims({ ...claim, description: "edited" });
      assert.equal(compared(), false);
      cli(dir.path, "before");
      dir.claims(claim);
      assert.equal(compared(), true); // Its own check is found, not the latest one.

      const receipts = join(dir.path, DIR, "receipts");
      const [name] = readdirSync(receipts).filter((file) => file.endsWith("-before.json"));
      const good = readFileSync(join(receipts, name), "utf8");
      const later = `9999${name.slice(4)}`;
      for (const content of ["", "{", "null", good.replace(/"claimsSha256": "./, '"claimsSha256": "z'), good.replace('"before"', '"after"')]) {
        dir.write(`${DIR}/receipts/${later}`, content);
        assert.equal(compared(), false, content.slice(0, 20));
      }
      other.write("receipt", good);
      renameSync(join(receipts, later), join(dir.path, "moved"));
      symlinkSync(join(other.path, "receipt"), join(receipts, later));
      assert.equal(compared(), false);
    }),
  ));

test("the demo finds its own lie and leaves nothing behind", () =>
  project((dir) => {
    const before = readdirSync(dir.path);
    const run = cli(dir.path, "verify", "--demo");
    assert.equal(run.code, 1);
    assert.match(run.out, /1 true, 1 false/);
    assert.match(run.out, /Already true before the work.*: the backup runs$/m);
    assert.deepEqual(readdirSync(dir.path), before);
    dir.script("bin/node", `#!/bin/sh\ntouch "${join(dir.path, "ran")}"\n`);
    cliWith({ PATH: `${join(dir.path, "bin")}:${process.env.PATH}` }, dir.path, "verify", "--demo");
    assert.equal(existsSync(join(dir.path, "ran")), false);
  }));

test("options: help, version, mistakes", () =>
  project((dir) => {
    dir.write("a.txt", "x");
    dir.claims({ id: "a", type: "file_exists", path: "a.txt" });
    assert.equal(cli(dir.path, "verify").code, 0);
    assert.equal(cli(dir.path, "--version").code, 0);
    assert.equal(cli(dir.path, "--help").code, 0);
    for (const args of [[], ["verfy"], ["verify", "--allow-command"], ["verify", "a", "b"], ["verify", "--demo", "x"], ["verify", "--demo", "--demo"], ["before", "--demo"], ["before", "a", "b"]]) {
      assert.equal(cli(dir.path, ...args).code, 2, args.join(" "));
    }
  }));
