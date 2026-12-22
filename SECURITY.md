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
- A session reading Hoprig's key folders with its own tools. In every mode, Hands-off on or off and Bypass
  permissions included, Hoprig holds as your card a session's Read, Grep and Glob of them and a shell line that names
  a place in them (`cat`, `head`, `grep`, `cp`, `base64` and the like, also inside `sh -c "…"` and after a `cd` to
  them): the providers' sign-ins and keys (`profiles`), the connectors' keys and the files a chat's connectors run
  with, the server and store keys (`host`, `store`), the team chat's bot token and linked chats (`team`), your
  calendar's private address (`calendar`), the backup's key and the bucket's key (`backup` in Hoprig's
  settings folder), the SSH keys of the computers you linked with a key file (`ssh-keys`), and the folders where a
  restore or a move holds keys in clear for a while (`backup-in`, `move-kept`, `move-in`, `move-out` and `move-backup`
  in Hoprig's state folder), the tokens of a lead's parts and of a chat's set-up door (`part-servers`,
  `setup-servers`), the fixed link's tunnel key (`addons/fixed-link`), and Desk's two folders: its WhatsApp links, API
  tokens and sign-ins (`desk` in Hoprig's settings folder) and its customers' chats and media (`desk` in Hoprig's state
  folder). Single files that hold a key beside others
  that do not are held as files: the dashboard password (`dashboard-password.txt`), the tokens of your other computers
  (`machines.json`, `joined.json`), the Work webhooks' secrets (`work-access.json`), your push address and its headers
  (`notify-push.json`), Tia's token (`assistant-token`), this computer's transfer keys (`transfer-keys.json`), the key that signs your yes for a project's commands
  (`ship/computer.key`), the hubs' relay secrets (`hubprov-hubs.json`), the phones' push addresses (`devices.json`),
  the passwords of the Codex and OpenCode servers (`codetools/*-server.secret`), the coding tools' sign-ins
  (`.credentials.json` of Claude Code, `auth.json` of Codex), the Cloudflare account's certificate
  (`~/.cloudflared/cert.pem`) and the gateway's command token, keys and database (`cli-token`, `server.env`,
  `storage.sqlite`, `db_backups` in its data folder). In "Allow everything", where nothing asks you, such a read is
  refused at once instead, with a reason that tells the session to use Hoprig's own commands (`hoprig …`), which read
  the keys themselves; its subagents are refused the same way. This holds for Claude Code sessions, chats and runs by
  themselves; a run by itself has nobody to ask, so the step is refused. Hoprig's own commands and the dashboard read
  them as before.

- Desk (`docs/DESK.md`) reaching more than its own: its process runs under Node's permission model (reads only
  Hoprig's install folder, its libraries and its two folders, writes only in its two folders, starts no program) with
  no provider key or token in its environment; the dashboard and Desk talk only with the local key and refuse any
  request a browser sent; a person of the team is told only in fixed words with a link on Desk's own address; a
  backup never carries a QR number's WhatsApp link, the local key or a device sign-in.

## What Hoprig does not protect against

- Someone who already has your user account on the computer: they can read your files, including Hoprig's.
- A program a session runs as your user that opens the key files itself (a script, `python`, `node`), a path the
  line builds in a variable or a `$(…)`, and a search of your whole home folder, of a folder above Hoprig's own (such
  as `~/.config`) or of Hoprig's whole state folder: the key folders' hold reads what a line spells out, and the files
  are yours (mode 600). The hold starts only for a call that names one of them, so it does not see a line that does
  not spell a key folder's own path: a glob or a link that stands for it (`~/.config/*/profiles`), a spelling with
  `//` or `/./` in it, or a path relative to a folder near them that the line does not `cd` to. Chats of OpenCode,
  Codex and Gemini carry no such hold. On Windows there is no such hold yet.
- A session's Write or Edit of a key file: the hold of the key folders is for reads only (Read, Grep, Glob and a shell
  line); the coding tool's own permission rules decide a Write or an Edit there.
- A dashboard opened to a network over plain HTTP. Use it only on a network you trust, or put it behind HTTPS
  (`hoprig setup --hub` does this).
- A skill or project you approve after reading its review: approving is your decision.
- Desk's files read by another program of your user: Desk runs as you, so a program you run can read its folders as
  it can read Hoprig's other files (only a session's own tools are held from them).
