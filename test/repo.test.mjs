// The repository keeps its own claims: counts, commands, files and links in the documents.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { logCount, page, score, totals } from "../cases/run.mjs";
import { FAILS, HOLDS, NAME, parseManifest, VERSION } from "../lib/verify.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const rows = score();

test("the cases do what their page says", () => assert.equal(read("cases/README.md"), page(rows)));

test("a checker that always agrees, or never does, catches nothing", () => {
  assert.deepEqual(totals(score(() => [{ verdict: HOLDS }])), { accepted: 0, old: 10, effect: 0, of: 10 });
  assert.deepEqual(totals(score(() => [{ verdict: FAILS }])), { accepted: 0, old: 0, effect: 0, of: 10 });
});

test("the numbers in the README are the counted ones", () => {
  const readme = read("README.md");
  const { entries, returns } = logCount();
  const { accepted, old, effect, of } = totals(rows);
  assert.ok(readme.includes(`The log has ${entries} entries`));
  assert.ok(readme.includes(`${returns} of them name an earlier entry`));
  assert.ok(readme.includes(`claim made at the time | ${accepted} of ${of} |`));
  assert.ok(readme.includes(`In ${old} of the ${of}, the claim made at the time was already true`));
  assert.ok(readme.includes(`the effect of the work | ${effect} of ${of} |`));
  const lines = ["lib/verify.mjs", "lib/demo.mjs", "lib/cli.mjs"].reduce((sum, file) => sum + read(file).trimEnd().split("\n").length, 0);
  assert.equal(Math.round(lines / 50) * 50, Number(readme.match(/about (\d+) lines/)[1]));
});

test("the log is numbered, in order, and repeats point back", () => {
  const [head, ...log] = read("cases/log.csv").trim().split("\n");
  assert.equal(head, "n,date,repeats");
  let before = "";
  for (const [i, line] of log.entries()) {
    assert.match(line, /^\d+,2026-1[12]-\d\d,\d*$/);
    const [n, date, repeats] = line.split(",");
    assert.equal(Number(n), i + 1);
    assert.ok(date >= before && Number(repeats) < Number(n));
    before = date;
  }
});

test("the demo prints what the README shows", () => {
  const demo = spawnSync(process.execPath, [join(root, "lib/cli.mjs"), "verify", "--demo"], { encoding: "utf8" });
  assert.equal(demo.status, 1);
  assert.ok(read("README.md").includes(`\`\`\`text\n${demo.stdout.trimEnd()}\n\`\`\``));
});

test("every claims file shown in the documents is accepted", () => {
  for (const file of ["README.md", "skills/verify-done/SKILL.md"]) {
    const [, json] = read(file).match(/```json\n(\{[\s\S]*?\n\})\n```/);
    parseManifest(JSON.parse(json));
  }
});

test("links between files lead somewhere", () => {
  for (const file of ["README.md", "INSTALL.md", "docs/claims.md", "cases/README.md", "llms.txt"]) {
    for (const [, link] of read(file).matchAll(/\]\(([^)#]+)\)/g)) {
      const path = link.startsWith("https://raw.githubusercontent.com/") ? link.split("/main/")[1] : join(dirname(file), link);
      if (!link.startsWith("https://") || link.includes("/main/")) assert.ok(existsSync(join(root, path)), `${file}: ${link}`);
    }
  }
});

test("the skill follows the Agent Skills format", () => {
  for (const name of readdirSync(join(root, "skills"))) {
    const [, head] = read(`skills/${name}/SKILL.md`).match(/^---\n([\s\S]*?)\n---\n/);
    const field = (key) => head.match(new RegExp(`^${key}: (.+)$`, "m"))?.[1] ?? "";
    assert.equal(field("name"), name);
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(field("description").length > 0 && field("description").length <= 1024);
  }
});

test("one name and one version everywhere", () => {
  assert.equal(JSON.parse(read(".claude-plugin/plugin.json")).version, VERSION);
  for (const file of ["INSTALL.md", "SECURITY.md", "skills/verify-done/SKILL.md"]) {
    for (const [, version] of read(file).matchAll(new RegExp(`${NAME}@([\\d.]+\\d)`, "g"))) assert.equal(version, VERSION, file);
  }
});

test("the package holds these files and no others", { skip: spawnSync("npm", ["--version"]).status !== 0 }, () => {
  const run = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root, encoding: "utf8" });
  const listed = Object.values(JSON.parse(run.stdout))[0].files.map((file) => file.path).sort();
  assert.deepEqual(listed, [
    "AGENTS.md", "CHANGELOG.md", "INSTALL.md", "LICENSE", "NOTICE", "README.md", "SECURITY.md", "docs/claims.md",
    "lib/cli.mjs", "lib/demo.mjs", "lib/verify.mjs", "llms.txt", "package.json", "skills/verify-done/SKILL.md",
  ]);
  const { dependencies, scripts } = JSON.parse(read("package.json"));
  assert.equal(dependencies, undefined);
  assert.deepEqual(Object.keys(scripts).filter((name) => /install|prepare|publish|pack/.test(name)), []);
});

test("the workflow is pinned and has no rights to write", () => {
  for (const file of readdirSync(join(root, ".github/workflows"))) {
    const flow = read(`.github/workflows/${file}`);
    assert.doesNotMatch(flow, /pull_request_target|secrets\.|: write/);
    for (const [, ref] of flow.matchAll(/uses: \S+@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/);
    assert.match(flow, /^permissions:\n {2}contents: read$/m);
  }
  assert.ok(statSync(join(root, "lib/cli.mjs")).size > 0);
});
