---
name: verify-done
description: Checks coding work against files, git and exit codes, once before you start and once before you report it. Use at the start of a coding task whose result can be checked, when you are about to tell the user that something is done, fixed, tested, committed or deployed, and when the user asks for proof.
license: Apache-2.0
compatibility: Needs Node 20 or later and git. Downloads one npm package on first use.
---

# Verify before you say "done"

## Before the work

1. In `.provestone/claims.json` write what will be true when the work is done, one claim for each thing you expect to report. Claim the **effect**. Replace the file if it is from an earlier task.
2. Run `npx --yes provestone@0.1.0 before` before you change anything.
   - Exit 0: at least one claim is still false. Start.
   - Exit 4: all of them are already true, so they cannot show that you did anything. Write others and run it again.
   - Exit 3: a command was not allowed to run, see below. Exit 2: no verdict, the message says why.

## After the work

3. Run `npx --yes provestone@0.1.0 verify`.
4. Report, and include the output as it is.
   - Exit 0: every claim holds.
   - Exit 1: something is not done. Fix the work and run `verify` again. If you cannot fix it, say which claim is false.
   - Exit 4: every claim holds and already did before the work. Tell the user that these claims do not show that it was done.
   - Exit 3 or 2: there is no verdict. Do not report the work as verified.

If the work was already finished when you read this, write the claims now, run `verify`, and tell the user that they were not checked before the work.

If your claims contain commands, add `--allow-commands` to both, but only when you wrote every command in the file yourself during this task. Otherwise show the commands to the user and ask.
Never change a claim to make it pass. If a claim was wrong, say so to the user and show the old and the new one.
If you cannot write a claim for something, tell the user that you did not verify it.

## Claim the effect, not the act

These true claims all hid work that was not done:

| Said | Too weak | Better |
|---|---|---|
| Tests pass | the command exits 0 | the output names the test that covers the change |
| Backup done | the backup command exits 0 | the copy contains a known line of the data |
| Hook installed | the hook file is committed | the hook refuses a file that is broken on purpose |
| Build is up to date | the built file is committed | the committed build contains the change |
| Script finished | the log ends with DONE | no step in the log has another exit code |
| Reviewed | the review says PASS | the reviewed commit is the current one |
| Job is scheduled | the schedule exists | the record of the last run is there |

Ask yourself: if the work had silently failed, would this claim be false? If not, write another one.
The tool names the claims that were already true, and those that only say that something ran or exists. Such claims are fine to show that you broke nothing. If you have no others, you have not checked the work.

## Format

```json
{
  "version": "0.1",
  "claims": [
    { "id": "config exists", "type": "file_exists", "path": "config.json", "nonEmpty": true },
    { "id": "timeout is 30", "type": "file_matches", "path": "config.json", "match": { "kind": "regex", "value": "\"timeout\": 30\\b" } },
    { "id": "the fix is committed", "type": "git_committed", "path": "src/a.js", "match": { "kind": "substring", "value": "retry(" } },
    { "id": "the retry test passed, nothing failed", "type": "command", "run": "npm test", "timeoutMs": 300000, "expect": { "exitCode": 0, "stdout": { "kind": "regex", "value": "^\\s*(ok \\d+ -|✔) retries three times(?!.*# (SKIP|TODO))", "flags": "m" } } }
  ]
}
```

- Paths start from the project folder and cannot leave it.
- `match.kind` is `substring`, `regex` or `sha256`. A regex can have `flags`.
- `git_committed` reads the last commit, not the working copy. Use it whenever you say that something is committed.
- For tests, look for the line of a test that has to pass. The one above fits the Node test runner. A count can be wrong, because Node counts an empty test file as a pass, and a skipped test prints its name too.
- A command must be safe to run twice, and before the work too. Never put a deploy, a push or a deletion in a claim: check its result instead.
- Exit codes of `verify`: 0 all true, 1 one is false, 2 no verdict, 3 a command was not allowed to run, 4 all true but they were before the work too.
