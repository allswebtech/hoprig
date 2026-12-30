# AGENTS.md — rules for anyone (person or AI tool) working on Hoprig

`CLAUDE.md` and other tool files point here. Change the rules in this file and in `test/AGENTS.md` only.

## What this is

Hoprig turns a computer into a managed place to code with Claude Code and OpenCode: it installs what is missing,
runs each coding tool under several providers (a session continues on another provider after a usage limit), and
serves a web dashboard (chats, terminals, a code editor, a desktop) that also shows other computers. Node.js ≥ 24.13.1 (`src/nodefloor.mjs`), ES modules,
no framework, no build step. Runtime dependencies are few and pinned.

## Where things go

- `bin/hoprig-hook.mjs` is what Claude Code starts for a hook event: small on purpose, Claude Code waits for it. A status event loads only `src/hookrecord.mjs` (the run record); `src/hook.mjs` (the wall, the answers) only for PreToolUse and PermissionRequest.
- A feature of the server is one module registered in the `features` list in `src/server/server.mjs`; a part
  of the page is one file registered through `web/registry.js`.

## Rules

- **Prove it.** `npm test` passes before a change is done. The end-to-end tests run on tmux where it is
  installed and on the built-in terminals everywhere. Say what you ran and what you could not run; never
  write "works on Windows" for code that was not run on Windows. Before a release the whole suite passes on Node 24.13.1
  (the lowest supported, `src/nodefloor.mjs`) and on the newest LTS.
- **The suite cannot touch the computer it runs on.** Run tests through the runner: the whole suite with `npm test`,
  one file with `node tools/test.mjs test/x.test.mjs` (or `npm test -- test/x.test.mjs`). Plain `node --test` runs
  WITHOUT any of what follows. The tests need Node.js 24.13.1 or newer: below it the runner says so in one line and starts none. You do not have to remember the rest: it holds by construction.
  - Before writing or fixing a test, read `test/AGENTS.md`.
- **Small, plain code.** Small modules, comments that say why, no dead code, no new dependency without a
  strong reason. Plain words in everything a user reads; the same word for the same thing ("provider",
  "computer", "session"; the product is "Hoprig", the command `hoprig`).
- **Nothing private in the repo.** No machine paths, names, tokens or keys. Everything is found from the
  file's own place or from an environment variable.
- **Secrets stay where they are.** Provider files, tokens and passwords are never returned by a route,
  printed, logged or sent to a browser. Tests assert it.
- **The trust rules are code, not hope.** Input from a browser, a terminal, a file name, another computer or
  a downloaded skill is validated and treated as data. Every argument to another program is an array, never
  a shell string built from input. The router never attaches a subscription's token to a request: only
  Claude Code itself uses a subscription sign-in. Every read of a folder's git state that the dashboard makes itself
  goes through `src/gitread.mjs`, so a repository's own settings never start a program for it. (A git command a
  coding tool runs, also one Tia allows for it, is the coding tool's own and runs as git runs it.)
- **Fewer steps.** What is not needed goes. A setting has one plain sentence under it. Defaults are safe:
  anything that costs money, runs commands or opens the dashboard to a network is off until chosen.
- **The version moves with every release.** `version` in `package.json` rises with every push of main that changes
  what a user gets: an install reads the newest version from that file on main, so an unchanged number hides the
  update.
- **Tia's tools** follow the checklist in `src/assistant/tools.mjs` (level, strict schema, server-side
  re-validation, confirm cards, audit) and the real-model eval must not drop below its baseline.

## How to work here

- Model and effort per task: the fast model for running and recording, the strong model for writing and
  reviewing code, the strongest for an unknown cause, a design decision and the last check. Effort low for
  mechanical work, high only where thinking decides the result.
- The narrow case first, then the rest side by side. Estimate before anything long.
- Commit messages say what changed and why in plain words.
