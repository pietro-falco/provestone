# Set up provestone in a project

These steps are written for a coding agent. A person can follow them too.

**What you are installing.** A command that checks written claims against files, git and exit codes, before and after the work, and a skill that tells an agent when to use it. The skill is one Markdown file.

**Rules for the agent**
- Show the user the plan and wait for a yes before you write any file.
- Work only inside the current project. Do not change user-level or system settings.
- Do not commit or push. The user decides.
- Only in a project the user trusts: `npx` runs a copy of the tool from the project's own `node_modules` if there is one.
- If a step fails, stop and show the error.

## Steps

1. Check that `node --version` is 20 or later and that the project is a git repository.

2. Try the tool. It writes nothing in the project:

   ```sh
   npx --yes provestone@0.1.0 verify --demo
   ```

   The right result is one false claim and exit code 1. If you get anything else, stop.
   If npm answers `ETARGET` or `notarget` and mentions a date, it is set to wait some days before it uses a new version. Tell the user, and do not change that setting.

3. Install the skill for the agents this project uses:

   ```sh
   npx skills add pietro-falco/provestone --yes
   ```

   It puts one copy in `.agents/skills/`, links it for Claude Code, and writes `skills-lock.json`.

   Without that command, copy `skills/verify-done/SKILL.md` from this repository to:

   | Agent | Folder in the project |
   |---|---|
   | Claude Code | `.claude/skills/verify-done/` |
   | Codex, Gemini CLI, Antigravity, Copilot, Cursor | `.agents/skills/verify-done/` |

4. Add these lines to `AGENTS.md`, or to `CLAUDE.md` if the project has one. An agent does not always load a skill by itself, and this makes it do so:

   ```md
   Before you start a coding task, and again before you say that it is done, use the verify-done skill. Show its output.
   ```

   Gemini CLI reads `GEMINI.md` unless its settings name another file.

5. Prove that it works. Write `.provestone/claims.json` with one claim that is true and one that is false about this project, run `npx --yes provestone@0.1.0 verify`, and check that it exits 1 and names the false one. Then delete `claims.json`.

6. Tell the user which files you added and how to undo it: delete the skill folders, `skills-lock.json` if step 3 created it, the line from step 4, and the `.provestone` folder if it was not there before.

## In CI, if the user wants it

Put the lasting claims in `.provestone/ci.json`, because the skill replaces `claims.json` with every task. Commit it and run `npx --yes provestone@0.1.0 verify .provestone/ci.json --allow-commands`. Do not do this for pull requests from strangers in a job that has secrets: a claims file can contain commands.
