# Security

Report a problem in private with GitHub: Security, then "Report a vulnerability". Please do not open a public issue.

What the tool does with a claims file from someone else:

- It reads files inside the project and runs `git rev-parse` and `git cat-file`, with your git and not one that the project brings along. It never prints file contents, or what git says about an error.
- It runs commands only with `--allow-commands`. With that option a claims file can do anything you can do. Read it first.
- It refuses paths and links that leave the project. Its own folder and files, and the folders of the project that lead to them, cannot be links. In a project without `.git` this last check works only from inside the project. It replaces control characters in what it prints.
- It reads back its own receipts from before the work. They are not signed, so a project can bring false ones: they change the notes in the summary and exit code 4, never a false claim into a true one.
- It writes only receipts and a `.gitignore`, in its own folder.
- With git older than 2.38 a bare repository hidden in a folder can answer for that folder. It cannot run code.
- A slow regex can keep it busy. Stop it with Ctrl+C.

It makes no network calls. `npx` does, and it prefers a copy found in the project's own `node_modules`, even with a pinned version.
In a repository you do not trust, run the tool from a folder outside it: `npx provestone@0.1.0 verify /path/to/project/.provestone/claims.json`.
