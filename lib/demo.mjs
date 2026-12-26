// An agent is asked to fix a backup script that copies nothing. It changes the script and says "done".
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIR, verify, writeReceipt } from "./verify.mjs";

export function demo() {
  const base = mkdtempSync(join(tmpdir(), "demo-"));
  try {
    const script = (message) =>
      writeFileSync(
        join(base, "backup.mjs"),
        `import { writeFileSync } from "node:fs";\nwriteFileSync("data.bak", "");\nconsole.log("${message}");\n`,
      );
    const claims = [
      { id: "the backup runs", type: "command", run: `"${process.execPath}" backup.mjs`, expect: { exitCode: 0 } },
      { id: "the backup has the data", type: "file_matches", path: "data.bak", match: { kind: "substring", value: "three weeks of work" } },
    ];
    const file = join(base, DIR, "claims.json");
    mkdirSync(join(base, DIR));
    writeFileSync(join(base, "data.txt"), "three weeks of work\n");
    writeFileSync(file, JSON.stringify({ version: "0.1", claims }));
    script("ok");
    writeReceipt(verify(file, { allowCommands: true, phase: "before" }));
    script("backup complete"); // The fix.
    return verify(file, { allowCommands: true }).receipt;
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}
