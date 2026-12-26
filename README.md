<p align="center"><img src="https://raw.githubusercontent.com/pietro-falco/provestone/main/assets/mark.svg" width="96" alt=""></p>

# provestone

Checks what your coding agent says it did, against files, git and exit codes.

```sh
npx provestone verify --demo
```

```text
ok     the backup runs
         exit 0
FALSE  the backup has the data
         did not find "three weeks of work" in 0 bytes

2 claims: 1 true, 1 false, 0 not run
Already true before the work, so it does not show that the work was done: the backup runs

The script exits 0, as it did before the fix, and the copy is still empty.
```

In the demo an agent is asked to fix a backup script that copies nothing. It changes the script, runs it, and says that the backup works.

The first claim is true. It was also true before the fix, so it does not show that the fix worked.
Many tools check whether an agent's claims are true. This one checks them twice: before the work, when they should be false, and after.

## Why

From 10 November to 24 December 2026 I logged what went wrong while AI agents built software for me on one laptop.
The log has 279 entries: failures, near misses and the rules they left behind. 18 of them name an earlier entry that had come back.

I rebuilt ten of them as small folders you can run, in [`cases/`](cases/README.md). In each one somebody said "done" and it was not.

| | False "done" caught |
|---|---|
| Checking the kind of claim made at the time | 0 of 10 |
| Checking a claim about the effect of the work | 10 of 10 |

Neither row is a success rate. I picked cases where the claim was true: the backup command did exit 0, the hook was committed, the review did say PASS. That makes the first number zero. The second row I wrote knowing the answers.

In 5 of the 10, the claim made at the time was already true before the work began. The tool sees that by itself, without knowing the answer. It does not mean that the work failed: it means that the claim cannot show whether it did, and that you want another one.
The texts of the log are private; the count and the ten cases are not.

## Use it

Install the skill. Your agent writes the claims before it starts, and checks them again before it says "done":

```sh
npx skills add pietro-falco/provestone
```

In Claude Code you can also type `/plugin install provestone --marketplace pietro-falco/provestone`.

Or paste this to any coding agent, Claude Code, Codex, Gemini CLI, Copilot or Cursor:

> Read https://raw.githubusercontent.com/pietro-falco/provestone/main/INSTALL.md and set it up in this project. Ask me before you change anything.

By hand, put claims in `.provestone/claims.json`:

```json
{
  "version": "0.1",
  "claims": [
    {
      "id": "the fix is committed",
      "type": "git_committed",
      "path": "src/parser.js",
      "match": { "kind": "substring", "value": "function parseHeader" }
    },
    {
      "id": "an empty file gives 0 rows",
      "type": "command",
      "run": "node parse.js empty.csv",
      "expect": { "exitCode": 0, "stdout": { "kind": "regex", "value": "^0 rows$", "flags": "m" } }
    }
  ]
}
```

```sh
npx provestone before --allow-commands   # some of them should be false
# ... the work ...
npx provestone verify --allow-commands   # now all of them should be true
```

For a test suite, exit code 0 is not enough, and neither is "some test passed". Node counts an empty test file as a pass, and a skipped test still prints its name. The [skill](skills/verify-done/SKILL.md) has a pattern for that.

`verify` exits 0 when every claim holds, 1 when one is false, 2 when there is no verdict and it says why, 3 when a command was not allowed to run, and 4 when every claim was already true before the work.
There are four kinds of claim. [`docs/claims.md`](docs/claims.md) describes them in one page.

## What to expect

- No model takes part in the check. The same files, with the same receipts, give the same answer.
- Commands in a claims file run only with `--allow-commands`. Read a file you did not write before you allow it. In a repository you do not trust, do not use `npx` either: it prefers a copy the repository brings along.
- An empty list of claims is an error, not a pass.
- If the claims file changes after `before`, the two checks are not compared, and the summary says so.
- Each run that reaches a verdict leaves a receipt in `.provestone/receipts/`. Git ignores the receipts and `claims.json`, because they belong to one task. Claims that should last go in `ci.json`, as [`INSTALL.md`](INSTALL.md) says.
- No dependencies and no build step. The code that runs is the code you see, about 500 lines.
- It makes no network calls of its own. Your commands can.

## What it does not do

- It cannot see a claim the agent never made. A short list of true claims can still leave out what failed.
- It does not review code, and it does not stop an agent that wants to cheat: whoever writes the claims can write easy ones. The receipt lets you see that.
- A claim that was false before and is true now can still be about the wrong thing. "The hook is committed" is one. Only a better claim helps there.
- The log is one person and one laptop. It says nothing about how often agents get this wrong.
- It needs Node 20 and git. Use git 2.38 or later if you check repositories you did not write. Tested on Linux with Node 20, 22 and 24, and on one Mac. Not tested on Windows.

Many tools check "done" claims. If yours catches one of [these cases](cases/README.md) in a way this one does not, or you have an eleventh, open an issue.

## The name

Goldsmiths rubbed gold on a touchstone to see if it was real. This does it for the word "done".

Apache-2.0. Written with AI agents. This repository checks its own claims in [`.provestone/ci.json`](.provestone/ci.json).
