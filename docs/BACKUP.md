# Backup, import and export

A formatted or lost computer must cost nothing. Your projects and your AI brain are in git; a backup is the rest:
Hoprig's own state in one sealed file that only your recovery code (or your passphrase) opens, kept off the computer
and made again every day by itself. There is no page of its own: **Settings → Backup** sets it up, and **Computers →
Before you format this computer** shows the last backup with **Back up now**.

## Set it up once

```
hoprig backup setup --github
```

That is all: the backup goes to a private repository `hoprig-backups` of the GitHub account `gh` is signed in to
(made for you when it is not there), every day at 03:30, and the newest 7 stay. The first set-up shows your recovery
code once. Keep it where you keep your passwords, not on this computer: without it no backup opens, and Hoprig cannot
show it again (it keeps only a key made from it, so the daily backup needs nobody to type it).

Other places and choices:

| Option | What it does |
| --- | --- |
| `--folder <path>` | a folder. One on this computer's own disk does not survive a lost computer: pick a disk you sync or carry |
| `--github [<owner/name>]` | another private repository. A public one is refused, asked of GitHub right before every upload |
| `--s3 <endpoint> --bucket <name> [--prefix <p/>] [--region <r>]` | any S3-compatible bucket (AWS, Cloudflare R2, Backblaze B2, Wasabi, MinIO). Its key is asked for in the terminal (or read from `HOPRIG_S3_KEY_ID` and `HOPRIG_S3_SECRET`) and kept in Hoprig's settings folder, `backup/s3.env`, readable only by you |
| `--daily <HH:MM>`, `--off` | the time of the daily backup (the computer's own time), or only when you say |
| `--keep <n>` | how many of this computer's backups stay there (1 to 100). Computers that share one place never remove each other's |
| `--conversations none\|recent\|all` | Claude Code's conversations: those of the last 7 days (the default), all, or none |
| `--passphrase`, `--new-code` | seal with a passphrase you type (12 characters or more) instead, or make a new recovery code |

`hoprig backup` says where backups go, when, and how the last one went; `hoprig backup now` makes one at once;
`hoprig backup list` lists them, newest first.

## What a backup holds

One rule: what is in git is pointed to, what is in no git is carried, what can be installed again stays out.

| Carried, sealed | Pointed to (address and commit) | Never in a backup |
| --- | --- | --- |
| The settings about how you work (the same list a move carries) | Your AI brain: its rules, skills, memory, the map and Work's tasks | This computer's id, name, keys and tokens |
| The providers with their keys, the per-folder choice | Each project of the map | The Claude sign-in: sign in again through Claude Code |
| The connectors with their keys, their per-chat switches | The credentials folder, when it is your private repository | The links to other computers: link each one again with a code |
| The server keys (the panel links, their tokens, the passwords Hoprig made there) and the store keys (the Play key, the App Store Connect key, which Apple gives only once) | | |
| Tia: her conversations, watches, accepted texts, her own skills, her audit | | Tools, add-ons and work trees: Set up this computer installs them |
| App chats, chat turns, Work's history and local side, what each schedule handled last | | The gateway's database, logs and backups |
| The gateway's own settings export, asked of the running gateway | | |
| Work's team (the people, their linked Telegram chats, the bot's token, which tasks went to whom and which sends you approved) and the calendar's private address | | |
| Claude Code's conversations, as chosen | | |
| Inbox: its store (a copy the running Inbox makes), media and the key file of each number and account (`docs/DESK.md`) | | Inbox's WhatsApp links, its local key and its people's sign-ins: link each WhatsApp number again in Inbox |

What has no git server is carried instead: the map and Work's tasks when the AI brain has none, the credentials
folder when it is not a repository.

The gateway is asked for its settings while it runs; it is never stopped and its database is never copied. Its
accounts and keys come sealed by the gateway under a random passphrase Hoprig makes for that one backup; the passphrase
is kept only inside the sealed backup file, nowhere else. A gateway that does not answer, or whose version cannot give
its settings yet (older than 1.3.0), is listed as **not included** with the reason, and the backup is made without it.
The gateway part is its settings only: its settings, accounts, nodes, combos, teams and keys. The gateway's own file
does not carry its model-to-combo mappings, reasoning routing rules, key groups, model aliases, custom models, pricing,
proxy settings or usage; after a restore on a new computer, set those again on the gateway's own page.

Inbox is asked for a copy of its store while it runs (SQLite's own backup, never a plain copy of a file in use); when
it does not run, the dashboard makes that copy itself. A restore stops a running Inbox first, starts it again after, and
every QR number then asks to be linked again.

A backup holds at most 2 GB. Above that the oldest conversations are left out first, then the oldest chat turns,
Work history and Inbox's media. Every backup lists what it left out and why; `hoprig backup` and the row of the page say it too, never
in silence.

## The seal

Every value is inside the seal; the file's own first line says only the format, the time it was made, a random id and
the cost of the key. The key is made from your code or passphrase with scrypt (N 2^17, r 8, p 1) and HKDF-SHA256; the
state is sealed in 1 MiB frames with AES-256-GCM, each frame bound to the first line, to its own place and to whether
it is the last. A changed, moved, missing or extra frame, a file cut short and a wrong code are each refused with one
sentence, before anything is written. The file's name holds only the time and a random tail, never a computer's name.

## Bring it back

On the new computer, after the install:

```
hoprig backup import latest              # the newest at the place set up here
hoprig backup import github:<you>/hoprig-backups
hoprig backup import ./hoprig-20261220-033000-ab12.hoprigbackup
```

It asks for the recovery code, then always shows the dry run first: what comes back (and what it replaces here),
what the backup left out when it was made, what git brings back, what is never in a backup. Nothing is changed until
you say yes (`--dry-run` stops there; `--yes` says yes). The files are checked whole, staged, then swapped in the way
a move swaps: each file that is replaced is kept for seven days, and a restore that fails or is cut puts the computer
back as it was. Paths of the old home are rewritten for the new one; the chats are added to the ones this computer
has. `hoprig backup restore` is the same command.

Then the steps that are yours, said at the end: bring the AI brain and the projects from git
(`hoprig workspace restore <address>`), sign in to Claude Code again, and link your other computers again with a code.
The running gateway takes its settings back during the restore, with their accounts and keys. When it does not run
or is older than 1.3.0, its file waits in the `backup-gateway` folder of Hoprig's state and the restore says so: once
the gateway runs, restore the backup again and the gateway takes them. A restore is never a press of a page, a request
of Tia or of another computer: only your own terminal. In the shell of a coding session or a terminal of the
dashboard, `hoprig backup setup`, an export that would make a recovery code and an import are refused, so that no
session sees your code or restores without you; `--dry-run`, `hoprig backup`, `list` and `now` still answer there.

## Export and import one kind of thing

```
hoprig backup export --only tasks [--project <name>] -o tasks.json
hoprig backup export --only connectors | providers | skills | settings
hoprig backup import tasks.json
```

A plain JSON file without any key: a connector without its key, a provider without its key or sign-in (it asks for
it on its page), a skill by where it comes from. An import shows what is new, what is already here (it stays) and
what differs, and changes only on your yes. A connector is listed with the program it starts or the address it calls;
a task is added and never runs by itself; a skill is installed only through `hoprig skills add`, which shows its own
review, so the import gives those commands. `hoprig backup export -o <file>` without `--only` writes one whole sealed
backup into a file.
