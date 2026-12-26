# The claims file

The default place is `.provestone/claims.json`. You can pass another path: `provestone verify path/to/claims.json`.
Paths inside it start from the project folder, which is the folder that holds `.provestone`, or the folder of the file if it is somewhere else.
They cannot be absolute, leave the project, or follow a link out of it.

```json
{ "version": "0.1", "claims": [ { "id": "unique name", "type": "...", "description": "optional" } ] }
```

| Type | True when | Fields |
|---|---|---|
| `file_exists` | the path exists | `path`, `nonEmpty` (optional: a file with at least one byte) |
| `file_matches` | the file's content matches | `path`, `match` |
| `git_committed` | the file is in the last commit, whatever the working copy says | `path`, `match` (optional, on the committed content) |
| `command` | the command ends in time, with the expected exit code and output | `run`, `cwd`, `timeoutMs` (60000), `expect.exitCode` (0), `expect.stdout` (a match) |

A match is `{ "kind": "substring" | "regex" | "sha256", "value": "...", "flags": "..." }`. `flags` is for a regex only and uses JavaScript flags.
A field the tool does not know is an error, so a typing mistake cannot weaken a claim in silence.

## Before and after

`provestone before` checks the claims before the work starts, and keeps the answer. `provestone verify` checks them after, and compares.

- A claim that was already true cannot show that the work was done. `verify` names it. Such a claim can still be useful: "the tests pass" before and after says that nothing broke.
- If all of them were already true, `verify` exits 4.
- The two are compared only if the claims file is the same to the byte. After an edit `verify` says "Not compared", and the exit code depends on the claims alone.
- If `before` ran more than once with the same file, the last one counts. The summary shows which receipt it used: look at its date if you use the same claims again.
- A claim whose command was not allowed to run before the work is named: "Not checked before the work".
- Test suites for coding models have done this for years with "fail to pass" tests. Here it is applied to what the agent says.

## Exit codes of `verify`

| Code | Meaning |
|---|---|
| 0 | every claim holds |
| 1 | at least one claim is false |
| 2 | there is no verdict: git gives no answer, the file is missing, broken, empty or a link, a path leaves the project, or the receipt cannot be written |
| 3 | no claim is false, but a command was not allowed to run |
| 4 | every claim holds, and every one already did before the work |

`before` exits 0 when at least one claim is still false, 4 when all of them are already true, and 2 and 3 as above.

## Claims that say little

The summary names the true claims that only say something ran or exists: a command that exits 0 and has no `expect.stdout`, a file without `match`. In the receipt they are marked `thin`. Some good claims are named too, like a rebuild followed by `git diff --exit-code`.
It does not change the exit code. In [`cases/`](../cases/README.md) such claims were true while the work was not done.

## The receipt

Each run that reaches a verdict writes `.provestone/receipts/<time>-<process>-<hash>.json`, or the same with `-before.json`: tool version, time, last commit, sha256 of the claims file, exit code, and one result for each claim, with what it was before the work.
It records the text of your commands and not their output. It is not signed: it shows what was checked, and it does not prove who ran it.

## Limits

- Git answers for the repository the folder belongs to. In a worktree or a submodule that is where its `.git` file points.
- Files over 256 MB are not read. A claim about their content is false, or has no verdict if it is about the last commit.
- A committed file with `..` in its name can be reported as not committed.
- A command that starts other processes can leave them running after a time limit.
- A very bad regex can take a long time. The claims file is code you trust, like a test.
- The result of a command is as repeatable as the command.
