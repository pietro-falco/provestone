#!/usr/bin/env node
import { demo } from "./demo.mjs";
import { DEFAULT_MANIFEST, FAILS, HOLDS, NAME, UsageError, VERSION, verify, writeReceipt } from "./verify.mjs";

const USAGE = `${NAME} ${VERSION}
Checks what a coding agent says it did, against files, git and exit codes.

  ${NAME} before [file]             before the work: see which claims are still false
  ${NAME} verify [file]             after the work: check the claims (default ${DEFAULT_MANIFEST})
      --allow-commands              let the claims run their commands
      --json                        print the receipt instead of the summary
  ${NAME} verify --demo             see it catch a false "done"
  ${NAME} --version | --help

Exit codes of verify: 0 every claim holds, 1 a claim is false, 2 no verdict and the message says why,
3 a command was not allowed to run, 4 every claim holds and already did before the work.
Exit codes of before: 0 a claim is still false, as it should be, 4 all of them are already true, 2 and 3 as above.`;

// Claims come from a file someone else may have written: no control or invisible characters on screen.
const clean = (value) => String(value).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?");
const escape = (char) => [...Array(char.length).keys()].map((i) => `\\u${char.charCodeAt(i).toString(16).padStart(4, "0")}`).join("");
const json = (receipt) => JSON.stringify(receipt, null, 2).replace(/[\u007f-\u009f\p{Cf}\u2028\u2029]/gu, escape);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const lines = (results, mark) => results.map((r) => `${mark[r.verdict] ?? "?    "}  ${clean(r.id)}\n         ${clean(r.evidence)}`);

function summaryBefore({ results, exitCode }) {
  const total = (verdict) => results.filter((r) => r.verdict === verdict).length;
  const verdict = {
    0: "Start the work. Do not edit the claims: they are compared only if the file stays the same.",
    3: "Nothing is false so far, but a command was not allowed to run. Allow it, or it cannot be compared later.",
    4: "Every claim is already true, so none of them can show that the work was done. Write others.",
  };
  return [
    ...lines(results, { [HOLDS]: "true ", [FAILS]: "false" }),
    "",
    `${count(results.length, "claim")} before the work: ${total(FAILS)} still false, ${total(HOLDS)} already true, ${results.length - total(HOLDS) - total(FAILS)} not run`,
    verdict[exitCode],
  ].join("\n");
}

function summary({ results, before }) {
  const total = (verdict) => results.filter((r) => r.verdict === verdict).length;
  const out = [
    ...lines(results, { [HOLDS]: "ok   ", [FAILS]: "FALSE" }),
    "",
    `${count(results.length, "claim")}: ${total(HOLDS)} true, ${total(FAILS)} false, ${results.length - total(HOLDS) - total(FAILS)} not run`,
  ];
  const holding = results.filter((r) => r.verdict === HOLDS);
  const old = holding.filter((r) => r.before === HOLDS);
  const unknown = before ? results.filter((r) => r.before !== HOLDS && r.before !== FAILS) : [];
  const thin = holding.filter((r) => r.thin && r.before !== HOLDS);
  const names = (list) => list.map((r) => clean(r.id)).join(", ");
  if (!before) out.push("Not compared: these claims were not checked before the work.");
  if (unknown.length) out.push(`Not checked before the work: ${names(unknown)}`);
  if (old.length) out.push(`Already true before the work, so it does not show that the work was done: ${names(old)}`);
  if (thin.length) out.push(`Only says that something ran or exists. Would it be false if the work had failed? ${names(thin)}`);
  return out.join("\n");
}

function main(argv) {
  if (argv.length === 1 && ["--version", "-v"].includes(argv[0])) return console.log(VERSION), 0;
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0])) return console.log(USAGE), 0;
  const [command, ...rest] = argv;
  const options = rest.filter((arg) => arg.startsWith("-"));
  const files = rest.filter((arg) => !arg.startsWith("-"));
  const unknown = options.find((o) => !["--allow-commands", "--json", "--demo"].includes(o));
  if (!["before", "verify"].includes(command) || unknown || files.length > 1) {
    console.error(unknown ? `unknown option ${clean(unknown)}\n` : "", USAGE);
    return 2;
  }
  const print = (receipt) => {
    if (options.includes("--json")) return console.log(json(receipt));
    console.log(receipt.phase === "before" ? summaryBefore(receipt) : summary(receipt));
  };
  if (options.includes("--demo")) {
    if (command === "before" || rest.length > (options.includes("--json") ? 2 : 1)) return console.error("--demo goes with verify, without a file or a permission"), 2;
    const receipt = demo();
    print(receipt);
    if (!options.includes("--json")) console.log("\nThe script exits 0, as it did before the fix, and the copy is still empty.");
    return receipt.exitCode;
  }
  const outcome = verify(files[0] ?? DEFAULT_MANIFEST, {
    allowCommands: options.includes("--allow-commands"),
    phase: command === "before" ? "before" : "after",
  });
  const path = writeReceipt(outcome);
  print(outcome.receipt);
  if (!options.includes("--json")) console.log(`receipt: ${path}${outcome.receipt.before ? `\nbefore:  ${clean(outcome.receipt.before)}` : ""}`);
  return outcome.receipt.exitCode;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(clean(error instanceof UsageError ? error.message : `unexpected error, no verdict: ${error.stack}`));
  process.exitCode = 2;
}
