// The whole checker. Node built-ins only, no build step: this file is what runs.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
export const NAME = pkg.name;
export const VERSION = pkg.version;
export const DIR = `.${NAME}`;
export const DEFAULT_MANIFEST = `${DIR}/claims.json`;

export const HOLDS = "HOLDS";
export const FAILS = "FAILS";
export const NOT_RUN = "NOT RUN";

const FORMAT = "0.1";
const MAX_BYTES = 256 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const GIT_TIMEOUT_MS = 10_000;

/** The claims file cannot be used. Never a verdict: exit code 2. */
export class UsageError extends Error {}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const bad = (message) => {
  throw new UsageError(message);
};

// ---------------------------------------------------------------- claims file

const FIELDS = {
  file_exists: ["path", "nonEmpty"],
  file_matches: ["path", "match"],
  git_committed: ["path", "match"],
  command: ["run", "cwd", "timeoutMs", "expect"],
};

function only(object, allowed, where) {
  if (typeof object !== "object" || object === null || Array.isArray(object)) bad(`${where} must be an object`);
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) bad(`${where} has an unknown field "${key}"`);
  }
}

function text(value, where) {
  if (typeof value !== "string" || value === "" || value.includes("\0")) bad(`${where} must be a non-empty string`);
}

function matcher(match, where) {
  only(match, ["kind", "value", "flags"], where);
  text(match.value, `${where}.value`);
  if (match.kind === "regex") {
    try {
      new RegExp(match.value, match.flags);
    } catch (error) {
      bad(`${where}: ${error.message}`);
    }
  } else if (match.flags !== undefined) {
    bad(`${where}.flags only applies to a regex`);
  } else if (match.kind === "sha256") {
    if (!/^[0-9a-f]{64}$/i.test(match.value)) bad(`${where}.value is not a sha256`);
  } else if (match.kind !== "substring") {
    bad(`${where}.kind must be substring, regex or sha256`);
  }
}

/** Throws UsageError unless the object is a claims file with at least one claim. */
export function parseManifest(data) {
  only(data, ["version", "claims"], "the claims file");
  if (data.version !== FORMAT) bad(`version must be "${FORMAT}"`);
  if (!Array.isArray(data.claims) || data.claims.length === 0) bad("no claims to check: an empty list is not a pass");
  const seen = new Set();
  for (const [index, claim] of data.claims.entries()) {
    const where = `claim ${index + 1}`;
    if (typeof claim !== "object" || claim === null) bad(`${where} must be an object`);
    if (typeof claim.type !== "string" || !Object.hasOwn(FIELDS, claim.type)) bad(`${where} has an unknown type "${claim.type}"`);
    only(claim, ["id", "type", "description", ...FIELDS[claim.type]], where);
    text(claim.id, `${where}.id`);
    if (seen.has(claim.id)) bad(`two claims share the id "${claim.id}"`);
    seen.add(claim.id);
    if (claim.type === "command") {
      text(claim.run, `${where}.run`);
      if (claim.cwd !== undefined) text(claim.cwd, `${where}.cwd`);
      if (claim.timeoutMs !== undefined && !(Number.isInteger(claim.timeoutMs) && claim.timeoutMs > 0)) {
        bad(`${where}.timeoutMs must be a positive whole number`);
      }
      only(claim.expect, ["exitCode", "stdout"], `${where}.expect`);
      if (claim.expect.exitCode !== undefined && !Number.isInteger(claim.expect.exitCode)) {
        bad(`${where}.expect.exitCode must be a whole number`);
      }
      if (claim.expect.stdout !== undefined) matcher(claim.expect.stdout, `${where}.expect.stdout`);
    } else {
      text(claim.path, `${where}.path`);
      if (claim.nonEmpty !== undefined && typeof claim.nonEmpty !== "boolean") bad(`${where}.nonEmpty must be true or false`);
      if (claim.type === "file_matches" || claim.match !== undefined) matcher(claim.match, `${where}.match`);
    }
  }
  return data;
}

// --------------------------------------------------------------------- checks

const holds = (evidence) => ({ verdict: HOLDS, evidence });
const fails = (evidence) => ({ verdict: FAILS, evidence });

function test(buf, match) {
  if (match.kind === "sha256") {
    const digest = sha256(buf);
    return digest === match.value.toLowerCase() ? holds(`sha256 ${digest}`) : fails(`sha256 is ${digest}`);
  }
  const content = buf.toString("utf8");
  const found = match.kind === "substring" ? content.includes(match.value) : new RegExp(match.value, match.flags).test(content);
  const what = match.kind === "substring" ? JSON.stringify(match.value) : `/${match.value}/${match.flags ?? ""}`;
  return found ? holds(`found ${what}`) : fails(`did not find ${what} in ${buf.length} bytes`);
}

const outside = (target, root) => {
  const rel = relative(root, target);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
};

/** A claim may only look inside the folder it is about, links included. */
function inside(base, path) {
  const target = resolve(base, path);
  if (isAbsolute(path) || outside(target, base)) bad(`"${path}" is outside the project`);
  let real;
  try {
    real = realpathSync(target);
  } catch {
    return target; // Missing. The check itself reports that.
  }
  if (outside(real, realpathSync(base))) bad(`"${path}" is a link that leaves the project`);
  return target;
}

const GIT_ENV = {
  GIT_ALLOW_PROTOCOL: "none", // Never fetch a missing object.
  GIT_NO_LAZY_FETCH: "1",
  GIT_NO_REPLACE_OBJECTS: "1", // The commit as it is, not a stand-in.
  GIT_OPTIONAL_LOCKS: "0",
  GIT_TERMINAL_PROMPT: "0",
  LC_ALL: "C",
};

/** The nearest folder, this one included, that holds a repository. */
function repository(dir) {
  if (existsSync(join(dir, ".git"))) return dir;
  return dir === dirname(dir) ? null : repository(dirname(dir));
}

/** The user's own git: npx puts the project's node_modules/.bin first in PATH, and a stranger can commit a "git" there. */
function trustedPath(base) {
  const project = repository(realpathSync(base)) ?? realpathSync(base); // The whole repository, when the claims are in a folder of it.
  return (process.env.PATH ?? "").split(delimiter).filter((dir) => {
    if (!isAbsolute(dir) || dir.replace(/[\\/]+$/, "").endsWith(join("node_modules", ".bin"))) return false;
    try {
      return outside(realpathSync(dir), project);
    } catch {
      return false;
    }
  }).join(delimiter) || devNull; // Empty would mean "look in the current folder".
}

/** git, without the caller's GIT_* variables and without anything the repository can make it start. */
function git(base, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_.*|PATH)$/i.test(key)));
  const run = spawnSync("git", ["-c", "core.fsmonitor=false", "-c", "safe.bareRepository=explicit", ...args], {
    cwd: base,
    timeout: GIT_TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: MAX_BYTES,
    env: { ...env, ...GIT_ENV, PATH: trustedPath(base) },
  });
  if (run.error?.code === "ETIMEDOUT") bad("git did not answer in time");
  return run;
}

/** What git answers, or null for a plain no. Its own words are not repeated: they can quote files from outside. */
function ask(base, ...args) {
  const run = git(base, args);
  if (run.status === 0) return run.stdout;
  if (run.status === 1 || /not a git repository/.test(run.stderr?.toString("utf8"))) return null;
  bad(["ENOENT", "ENOTDIR", "EACCES"].includes(run.error?.code) ? "git was not found" : "git gives no answer about this folder");
}

function read(path) {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return { missing: fails("is not a regular file") };
    if (stat.size > MAX_BYTES) return { missing: fails(`is larger than ${MAX_BYTES} bytes, not read`) };
    return { buf: readFileSync(path) };
  } catch (error) {
    return { missing: fails(`cannot be read: ${error.code ?? "read failed"}`) };
  }
}

const CHECKS = {
  file_exists(claim, { base }) {
    let stat;
    try {
      stat = statSync(inside(base, claim.path));
    } catch (error) {
      if (error instanceof UsageError) throw error;
      return fails("does not exist");
    }
    if (claim.nonEmpty && stat.isDirectory()) return fails("is a directory: name a file in it");
    if (claim.nonEmpty && stat.size === 0) return fails("exists, 0 bytes");
    return holds(stat.isDirectory() ? "exists, a directory" : `exists, ${stat.size} bytes`);
  },

  file_matches(claim, { base }) {
    const { buf, missing } = read(inside(base, claim.path));
    return missing ?? test(buf, claim.match);
  },

  git_committed(claim, { base }) {
    inside(base, claim.path);
    const id = ask(base, "rev-parse", "-q", "--verify", `HEAD:./${claim.path.split(sep).join("/")}`)?.toString("utf8").trim();
    if (!id) return fails("is not in the last commit");
    if (ask(base, "cat-file", "-t", id).toString("utf8").trim() !== "blob") return fails("is not a file in the last commit");
    const content = ask(base, "cat-file", "blob", id);
    return claim.match ? test(content, claim.match) : holds(`in the last commit, ${content.length} bytes`);
  },

  command(claim, { base, allowCommands }) {
    if (!allowCommands) return { verdict: NOT_RUN, evidence: "needs --allow-commands" };
    const cwd = claim.cwd === undefined ? base : inside(base, claim.cwd);
    const timeout = claim.timeoutMs ?? TIMEOUT_MS;
    const run = spawnSync(claim.run, { shell: true, cwd, timeout, killSignal: "SIGKILL", maxBuffer: MAX_BYTES });
    if (run.error?.code === "ETIMEDOUT") return fails(`no answer after ${timeout} ms`);
    if (run.error) return fails(`could not finish: ${run.error.code}`);
    if (run.signal) return fails(`killed by ${run.signal}`);
    const wanted = claim.expect.exitCode ?? 0;
    if (run.status !== wanted) return fails(`exit ${run.status}, expected ${wanted}`);
    if (!claim.expect.stdout) return holds(`exit ${run.status}`);
    const output = test(run.stdout, claim.expect.stdout);
    return { ...output, evidence: `exit ${run.status}, ${output.evidence}` };
  },
};

/** Only says that something ran or exists. See cases/README.md. */
export const isThin = (claim) =>
  claim.type === "command" ? !claim.expect.stdout && !claim.expect.exitCode : claim.type !== "file_matches" && !claim.match;

/** Our own folder and files must be real ones: through a link we would read or write somewhere else. */
function notLink(path) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) bad(`${basename(path)} is a link, and it must not be`);
}

export const exitCodeFor = (results) => {
  if (results.length === 0) return 2;
  if (results.some((r) => r.verdict === FAILS)) return 1;
  if (results.some((r) => r.verdict !== HOLDS)) return 3;
  return results.every((r) => r.before === HOLDS) ? 4 : 0; // All true, and all true before the work as well.
};

/** Before the work the right answer is the opposite: something has to be false. */
const exitCodeBefore = (results) => {
  if (results.some((r) => r.verdict === FAILS)) return 0;
  return results.some((r) => r.verdict !== HOLDS) ? 3 : 4;
};

const receipts = (base) => {
  const dir = join(base, DIR, "receipts");
  notLink(join(base, DIR));
  notLink(dir);
  return dir;
};
const ending = (claimsSha256, phase) => `-${claimsSha256.slice(0, 8)}${phase === "before" ? "-before" : ""}.json`;

/** The last check made before the work with exactly these claims. After an edit to the claims file there is none. */
function lastBefore(base, claimsSha256) {
  const dir = receipts(base);
  let old;
  try {
    const name = readdirSync(dir).filter((file) => file.endsWith(ending(claimsSha256, "before"))).sort().pop();
    notLink(join(dir, name));
    old = JSON.parse(read(join(dir, name)).buf.toString("utf8"));
    if (old.phase !== "before" || old.claimsSha256 !== claimsSha256) return null;
    return { receipt: relative(base, join(dir, name)), verdicts: new Map(old.results.map((r) => [r.id, r.verdict])) };
  } catch {
    return null;
  }
}

/** Checks every claim in the file. Paths are relative to the folder that holds it. */
export function verify(manifestPath, { allowCommands = false, phase = "after" } = {}) {
  const file = resolve(manifestPath);
  notLink(file);
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    if (!outside(dir, process.cwd()) || repository(dirname(dir)) || basename(dir) === DIR) notLink(dir); // A project may bring links along.
  }
  const { buf: raw, missing } = read(file);
  if (missing) bad(`${manifestPath} ${missing.evidence}`);
  let data;
  try {
    data = JSON.parse(raw.toString("utf8"));
  } catch {
    bad(`${manifestPath} is not JSON`);
  }
  const { claims } = parseManifest(data);
  const base = basename(dirname(file)) === DIR ? dirname(dirname(file)) : dirname(file);
  const claimsSha256 = sha256(raw);
  const before = phase === "before" ? null : lastBefore(base, claimsSha256);
  const head = git(base, ["rev-parse", "--verify", "HEAD"]);
  const results = claims.map((claim) => ({
    id: claim.id,
    type: claim.type,
    subject: claim.type === "command" ? claim.run : claim.path,
    thin: isThin(claim),
    ...CHECKS[claim.type](claim, { base, allowCommands }),
    before: before?.verdicts.get(claim.id) ?? null,
  }));
  return {
    base,
    receipt: {
      tool: `${NAME}@${VERSION}`,
      phase,
      time: new Date().toISOString(),
      head: head.status === 0 ? head.stdout.toString("utf8").trim() : null,
      before: before && before.receipt,
      claimsSha256,
      exitCode: phase === "before" ? exitCodeBefore(results) : exitCodeFor(results),
      results,
    },
  };
}

/** Writes the receipt beside the claims. Git ignores both: they belong to one task. */
export function writeReceipt({ base, receipt }) {
  const dir = receipts(base);
  const path = join(dir, `${receipt.time.replace(/:/g, "-")}-${process.pid}${ending(receipt.claimsSha256, receipt.phase)}`);
  try {
    mkdirSync(dir, { recursive: true });
    try {
      writeFileSync(join(base, DIR, ".gitignore"), "/.gitignore\n/claims.json\n/receipts/\n", { flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx" });
  } catch (error) {
    bad(`cannot write the receipt: ${error.code ?? error.message}`);
  }
  return relative(base, path);
}
