import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Source of a small script, without the indentation it has in cases.mjs. */
export const node = (strings, ...values) => `${String.raw({ raw: strings }, ...values).replace(/^ {8}/gm, "").trim()}\n`;

// The reader's own git settings must not decide the outcome of a case.
const env = { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" };

export const git = (dir, ...args) => execFileSync("git", args, { cwd: dir.path, encoding: "utf8", env });

export function folder() {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "case-")));
  const dir = {
    path,
    write(name, content) {
      mkdirSync(dirname(join(path, name)), { recursive: true });
      writeFileSync(join(path, name), content);
    },
    script(name, content) {
      dir.write(name, content);
      chmodSync(join(path, name), 0o755);
    },
    remove: () => rmSync(path, { recursive: true, force: true }),
  };
  git(dir, "init", "-q");
  for (const [key, value] of [["user.name", "case"], ["user.email", "case@example.invalid"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) {
    git(dir, "config", key, value);
  }
  return dir;
}

/** A throwaway signing key, valid for this folder only. */
export function sshKey(dir) {
  const key = join(dir.path, ".git", "case-key");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "case", "-f", key]);
  for (const [name, value] of [["gpg.format", "ssh"], ["user.signingkey", `${key}.pub`], ["commit.gpgsign", "true"]]) {
    git(dir, "config", name, value);
  }
}
