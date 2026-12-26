# Working on this repository

To install the tool in another project, read INSTALL.md instead.

- `lib/verify.mjs` is the whole checker, `lib/cli.mjs` the command line, `cases/` the ten cases and the log count.
- Plain JavaScript modules, Node 20 or later, no dependencies, no build step. Keep it that way.
- `npm test` runs everything. A new check needs a test that fails without it.
- `cases/README.md` is generated: change `cases/cases.mjs`, then run `node cases/run.mjs --write`.
- Do not add a kind of claim to catch a case. A case that is missed stays in the table as missed.
- Numbers in README.md come from the cases and from `cases/log.csv`. A test compares them.
- Before a change, put claims about its effect in `.provestone/claims.json` and run `node lib/cli.mjs before --allow-commands`. After it, run `node lib/cli.mjs verify --allow-commands`.
