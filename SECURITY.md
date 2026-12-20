# Security

Hoprig's dashboard is a remote control for the computer it runs on, so security reports are welcome and
taken seriously.

## Reporting a problem

Please do not open a public issue for a vulnerability. Use GitHub's private report instead:
**Security → Report a vulnerability** on this repository. Say what you found, how to reproduce it, and which
version (`hoprig version`). You will get an answer as soon as it has been looked at.

## What matters most

- Anything that reaches the dashboard, a session or a file without the owner's login.
- Anything that makes Hoprig, Tia or a relayed computer run a command from text it only read (a terminal,
  a file name, a web page, a downloaded skill).
- Any way a password, token, key or provider file (a sign-in or an API key) leaves the computer, appears in a log, or reaches a browser.
- A token of one computer doing more on another than it should (changing the password, pairing, relaying on).
- A session reading Hoprig's key folders with its own tools. In every mode, Hands-off on or off and "Allow
  everything" included, Hoprig holds as your card a session's Read, Grep and Glob of them and a shell line that names
  a place in them (`cat`, `head`, `grep`, `cp`, `base64` and the like, also inside `sh -c "…"` and after a `cd` to
  them): the providers' sign-ins and keys (`profiles`), the connectors' keys and the files a chat's connectors run
  with, and the server and store keys (`host`, `store`). This holds for Claude Code sessions, chats and runs by
  themselves; a run by itself has nobody to ask, so the step is refused. Hoprig's own commands and the dashboard read
  them as before.

## What Hoprig does not protect against

- Someone who already has your user account on the computer: they can read your files, including Hoprig's.
- A program a session runs as your user that opens the key files itself (a script, `python`, `node`), a path the
  line builds in a variable or a `$(…)`, and a search of your whole home folder, of a folder above Hoprig's own (such
  as `~/.config`) or of Hoprig's whole state folder: the key folders' hold reads what a line spells out, and the files
  are yours (mode 600). The hold starts only for a call that names one of them, so it does not see a line that does
  not spell a key folder's own path: a glob or a link that stands for it (`~/.config/*/profiles`), a spelling with
  `//` or `/./` in it, or a path relative to a folder near them that the line does not `cd` to. Chats of OpenCode,
  Codex and Gemini carry no such hold. On Windows there is no such hold yet.
- A dashboard opened to a network over plain HTTP. Use it only on a network you trust, or put it behind HTTPS
  (`hoprig setup --hub` does this).
- A skill or project you approve after reading its review: approving is your decision.
