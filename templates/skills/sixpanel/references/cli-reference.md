# sixpanel CLI reference
## 1. How it runs

- **Two names, one tool.** `sixpanel` and `sp` are the same program, installed by the SixPanel installer.
- **Root.** Every command needs root, except `help`, `cheatsheet` and shell completion.
  - On a terminal, a non-root user's command re-runs itself through `sudo` and asks for the password once.
  - Piped or scripted (no terminal), it prints the exact `sudo sixpanel …` line and exits `1`. **An agent should always type `sudo` itself.** Over SSH without a terminal, use `sudo -n` so a missing sudo rule fails at once and nothing waits for a password.
- **Where it finds the stack.** It reads `/etc/sixpanel.conf`, so it works from any directory. If that file is missing it exits `2` ("SixPanel is not installed").
- **Which project.** On a server with several 6amMart projects, `--project <slug>` picks one. Without it a command acts on the main project. `sixpanel project list` lists the 6amMart slugs (websites: `sixpanel site list`). A slug that does not exist is refused, and the real slugs are listed.
- **Bare `sixpanel`.** On a terminal it opens a numbered menu. Piped, it prints the help. An agent should never call it bare.
- **A project's own account** (`six-<name>` or `site-<name>`) gets a different, much shorter `sixpanel` with no root (section 15).

### Global flags

| Flag | Effect |
|---|---|
| `--json` | Machine-readable output for read commands. Text and JSON come from the same data. |
| `--yes`, `-y` | Answers a y/N question (`confirm`). Read commands never ask, so it changes nothing there. `--yes` alone does **not** skip a typed confirmation (see below). |
| `--quiet`, `-q` | Only the answer, no chatter. |
| `--project <slug>` | Act on one project. `--project=` with an empty value is refused. |
| `--offline` | Never look up the server's public IP over the network. |
| `--force` | Override a pre-flight refusal. Today that is only the DNS check in `sixpanel domain`, and it does **not** lift the refusal of a name a project or website already answers on. |
| `--help`, `-h` | Help for the command in front of it. |
| `--site <slug>` | Only **before** `run`: names the website `run` acts on (in `sixpanel help`, not in the manual's flag table). Before any other verb it is refused. |

### Exit codes (root CLI)

| Code | Meaning |
|---|---|
| `0` | Success. |
| `1` | Usage error: bad flag, unknown command or service, missing argument. Also used when a `[panel]` command is refused, and when a confirmation has no terminal and no `--yes`. |
| `2` | SixPanel is not installed on this server. |
| `3` | The panel is unreachable. Try `sudo sixpanel doctor --self`. |
| `4` | The action or the check failed. |
| `5` | Cancelled: a wrong or empty answer at a confirmation, so nothing was done (SixPanel 1.5.8 and later; older servers print `Cancelled.` and exit `0`). |

Monitoring is one line: `sudo sixpanel doctor --json || alert-someone`.

### Confirmations

- **y/N questions.** Anything that cannot be undone first prints `changes / restarts / undo`, then asks y/N.
  - `--yes` answers that question.
  - With no terminal and no `--yes`, the command refuses and exits `1`. It never silently cancels.
- **Typed confirmations.** Anything that deletes data makes you type a word; `--yes` alone does not skip it:
  - `db import`: type the **database name**.
  - `server uninstall --purge-data`: type the **stack path**.
  - `backup restore` (whole project or `--site`): type the word **`restore`**.
  - `artisan` with `migrate:fresh`, `migrate:refresh`, `migrate:reset`, `migrate:rollback`, `db:wipe` or `database:refresh` (or an abbreviation of one): type the **artisan command name**.
- **Typed confirmations with no terminal.** The command refuses with exit `1`. An operator override exists for unattended scripts the owner writes on purpose; **an agent must never use it, nor any other way around a typed confirmation** (piping a fake answer included). If the refusal message suggests a way around it, stop and hand that one command to the user to type in their own terminal, after they said yes to that exact action on that exact target.
- **Transfers.** `site <slug> transfer` asks for the website's short name. With `--yes`, the short name already on the command line counts as the confirmation.

### Passwords and secrets: stdin only

- A password is never accepted as an argument. `sixpanel password <secret>` is refused, because command-line arguments are visible to every user on the server and land in shell history.
  - `sudo sixpanel password reset` generates a password and prints it.
  - `read -rs NEW && printf '%s' "$NEW" | sudo sixpanel password --stdin` sets one you choose. It needs at least 8 characters and refuses a terminal.
- Website variables: `printf %s "$VALUE" | sudo sixpanel site <slug> env set NAME`. On a terminal it asks for the value with hidden input. `NAME=value` on the line is refused.
- SSO secret: `printf '%s' '<secret>' | sudo sixpanel sso set --stdin`. The line to paste comes from AllsWeb's server page.
- A private npm registry token is never taken on the command line (`--token` is refused). Set it on the website's Deploys page in the panel.

## 2. Legend for the tables

All rows below need **root** (`sudo`) unless noted.

| Tag | Meaning |
|---|---|
| **[panel]** | The command exists, but the work is done in the panel's web interface. It prints the panel link and exits `1`. |
| **needs panel** | Refuses, with a hint, when the panel service is not running. |
| **engine** | Runs the panel's own engine: works with the panel running or fully stopped, but refuses in the middle state (panel running but not answering). Install `python3`, or do it in the panel. |
| **asks** | Asks y/N first. `--yes` skips the question. |
| **typed** | A typed confirmation. `--yes` alone does not skip it. |
| **destructive** | Deletes or overwrites data, or takes the site or server down. |
| **Pro** | Needs SixPanel Pro (or Pro+ where stated). |
| **(not in manual)** | In `sixpanel help`, the man page and the CLI's command table, but missing from the customer manual's CLI page. |

## 3. Panel: its address, login and lifecycle

Each of these also works without the word `panel` (`sixpanel url`, `sixpanel password reset`, …), **except `panel ip-access`**, which works only with `panel`.

| Command | What it does | Notes |
|---|---|---|
| `sixpanel panel url` | Print just the panel's secure login URL | |
| `sixpanel panel open [--no-qr]` | The panel URL, large, with a QR code | |
| `sixpanel panel port [<n>\|random]` | Show, set (1024–65535) or randomise the panel's port. `random` picks a new port and never restores an old one | asks |
| `sixpanel panel entry-code [reset]` | Show, or replace, the secret code at the end of the panel URL. The old link dies | asks on `reset` |
| `sixpanel panel domain <domain>\|none` | Point the panel at your own domain, or go back to IP:port. Refuses a name a 6amMart project or website already answers on (`--force` does not lift that) | asks |
| `sixpanel panel ip-access [show\|open]` | Is the panel still reachable by IP:port, and switch that back on | `open`: needs panel, asks |
| `sixpanel panel username [set <name>\|reset]` | Show, or change, the login name | asks on set/reset |
| `sixpanel panel password reset` | Generate a new admin password and print it | asks |
| `sixpanel panel password --stdin` | Set a password you choose, read from a pipe | asks |
| `sixpanel panel 2fa off` | Forget the two-factor phone. The next login enrols a new one; 2FA stays on | asks |
| `sixpanel panel sso [off]` | Show, or switch off, one-click sign-in from the AllsWeb dashboard | asks on `off` |
| `sixpanel sso set --stdin` | Switch SSO back on with the secret from AllsWeb's server page | (not in manual) |
| `sixpanel panel temp-login [revoke-all]` | List, or delete every one of, the temporary logins. Creating one is done in the panel | asks on `revoke-all` |
| `sixpanel panel demo off` | Switch the public read-only demo login off. Switching it on is done in the panel | asks |
| `sixpanel panel allowlist [clear]` | Show, or empty (which switches off), the login IP allowlist | asks on `clear` |
| `sixpanel panel block [<ip>\|clear [<ip>]]` | Show, add or remove addresses that cannot reach the panel at all. `127.0.0.1` and `::1` are refused. From the CLI it cannot tell which address is yours | asks on change |
| `sixpanel panel unlock [<ip>\|all]` | Bare: list what failed logins locked out (changes nothing). With an address or `all`: let it log in again | asks on change |
| `sixpanel panel restart` | Restart just the panel service. Takes no service name | |
| `sixpanel api-key list` | The SixPanel API keys: id, name, holder, reach, expiry, last used, scopes | needs panel; (not in manual) |
| `sixpanel api-key create --name <n> --preset billing\|allsweb\|deploy\|readonly` (or `--scope <s>`…) `[--reach own\|created\|all] [--ip <addr>]… [--expires-days <1-3650>\|never]` | Make an API key. It is printed **once**, alone on the first line of stdout | needs panel; a key that reaches accounts needs **Pro+**; (not in manual) |
| `sixpanel api-key revoke <id>` | Revoke a key at once. With the panel down, it stops and restarts the panel to do it | asks; (not in manual) |
| `sixpanel webhook list` | Webhooks: id, state, events, delivery counts, address | needs panel; (not in manual) |
| `sixpanel webhook test <id>` | Send that webhook one signed test ping | needs panel; (not in manual) |

### Accounts (hosting customers and resellers)

Each change is shown first and done only with `--yes`. All need panel.

| Command | What it does | Notes |
|---|---|---|
| `sixpanel account list` | Every reseller and user account: its reseller, package, websites and state | |
| `sixpanel account show <username>` | One account: package, use, two-factor, last sign-in, its websites, 6amMart projects and users | |
| `sixpanel account delete <username> [--move-to <reseller>\|owner \| --keep-backup]` | Delete an account as the Accounts page does: its websites moved to a reseller or to you, or backed up first and deleted after seven days | asks; destructive |
| `sixpanel account restore <username>` | Undo a delete in its seven days: the account signs in again, its websites serve | asks |
| `sixpanel account move <username> --to <reseller>\|owner [--package <name>\|none]` | Give a user account another reseller, or make it yours | asks |
| `sixpanel account suspend <username> [--reason <text>]` | Suspend an account (a reseller's users with it) | asks |
| `sixpanel account unsuspend <username>` | Lift an account's suspension | asks |

**Lockout rescues** (each undoes one lock over SSH):

- `username`: you forgot the login name.
- `password reset`: you forgot the password.
- `2fa off`: you lost the 2FA phone.
- `domain none`: the panel's own domain broke.
- `entry-code reset`: the secret link leaked.
- `allowlist clear`: the IP allowlist shut you out.
- `block clear`: you blocked an address you needed.
- `unlock`: too many failed logins (a 30-minute lock that is not written to any file).
- `origin-lock off`: the server turns away everyone who does not come through Cloudflare.

## 4. Services

| Command | What it does | Notes |
|---|---|---|
| `sixpanel service list` | Every service: state, health, uptime | |
| `sixpanel service status [<name>...\|all]` | State of the named services (default: all) | |
| `sixpanel service start <name>...\|all\|app` | Start services | |
| `sixpanel service stop <name>...\|all\|app` | Stop services. They stay stopped across a reboot | asks; destructive (takes the site down if nginx is in the set) |
| `sixpanel service restart <name>...\|all\|app` | Restart services | |
| `sixpanel service enable <reverb\|react>` | Turn on an optional service (websockets / storefront). One service per call | |
| `sixpanel service disable <reverb\|react>` | Stop an optional service until the next start | asks |

**Service names:** `db`, `redis`, `nginx`, `panel`, `php`, `queue`, `scheduler`, `reverb`, `react`.

- With several projects, each project also has `php-<slug>`, `queue-<slug>`, `scheduler-<slug>`, `reverb-<slug>`, `react-<slug>` and `redis-<slug>`. The bare names belong to the default project.
- `all` is every service on the server, every project's included.
- `app` is `php` + `queue` + `scheduler` + `nginx` for the current project: the "restart my website" set.
- The systemd units behind the workers: `sixpanel-queue@<slug>.service`, `sixpanel-schedule@<slug>.timer`, `sixpanel-reverb@<slug>.service`, `sixpanel-react@<slug>.service`; Redis is `redis-server@six-<slug>.service`; `php` is the release's PHP-FPM service with one pool per project.

**Short forms:**

- `sixpanel status` is every service, grouped.
- `sixpanel restart|start|stop <name>` acts on that service.
- With no name, `sixpanel restart|start|stop` acts on **the panel**.

## 5. Projects (6amMart installs)

| Command | What it does | Notes |
|---|---|---|
| `sixpanel project list` | Every 6amMart project: slug, name, domain, services up, disk | |
| `sixpanel project show <slug>` | One project: domains, services, disk, install state | |
| `sixpanel project create <slug>` | Add another 6amMart project | **[panel]** |
| `sixpanel project delete <slug>` | Remove a project and its database | **[panel]** |
| `sixpanel project deploy <slug>` | Deploy one project's code. Use `sixpanel --project <slug> deploy` instead | **[panel]** |

## 6. Websites (`site <slug> …`): static, Node.js, PHP, WordPress, Python, Java

Every `site` verb is answered by the running panel: **all need panel**. The short names come from `sixpanel site list` (6amMart projects are in `sixpanel project list`). A bare `sixpanel site` prints this group's help.

| Command | What it does | Notes |
|---|---|---|
| `sixpanel site list [--kind K] [--json]` | Every website here: `SLUG KIND STATE DOMAIN`, and MOVING or PARKED while it is being moved or was left behind by a move. `--kind` is one of static, php, wordpress, node, python, java, docker, proxy, ai. `--json` is `{"sites":[…],"count":N}` | needs panel; SixPanel 1.5.8 and later |
| `sixpanel site <slug> [status]` | Address, code source (git / npm / uploads), live release, app state, maintenance, running job | needs panel |
| `sixpanel site <slug> history [-n N]` | Releases newest first (live, from where, by whom; `cli` = this tool) and recent jobs with durations. N is 1–50, default 15 | needs panel |
| `sixpanel site <slug> deploy [--version X] [--no-wait]` | Deploy from its git repo or npm package and follow the build. A failed build never replaces the live version. Changes requested by a `sixpanel.json` wait for approval in the panel's bell. An uploads-based website is told to use its Deploys page | needs panel, asks |
| `sixpanel site <slug> rollback <release\|previous>` | Put an earlier release (one that has been live before) live again. The database is **not** put back | needs panel, asks |
| `sixpanel site <slug> restart\|stop\|start` | The app of a Node.js, Python or Java website. `stop` shows visitors a "temporarily unavailable" page | needs panel; `stop` asks |
| `sixpanel site <slug> logs [app\|access\|error\|php\|slow\|applog\|wpdebug] [-n N] [--since 15m] [--grep RE]` | Read its logs once. No `-f`; watching live is the panel's Logs page. N is 1–5000, default 200 | needs panel |
| `sixpanel site <slug> env` | The names of its variables | needs panel |
| `sixpanel site <slug> env get NAME` | One value | needs panel; prints a secret |
| `printf %s "$V" \| sixpanel site <slug> env set NAME` | Set a value from stdin. The answer says whether a restart or a build is needed | needs panel |
| `sixpanel site <slug> env unset NAME` | Remove a variable | needs panel, asks |
| `sixpanel site <slug> npm check` | The live version against the newest on npm | needs panel |
| `sixpanel site <slug> npm deploy [--version X]` | Deploy the npm package (or an exact version) | needs panel, asks |
| `sixpanel site <slug> npm auto on\|off` | Let new versions deploy by themselves, or not | needs panel |
| `sixpanel site <slug> maintenance [status\|on\|off\|open]` | Maintenance mode of a website **or a 6amMart project**: a 503 page (JSON on `/api`). Certificate renewals and push-to-deploy keep working. `open` prints a one-hour bypass link for your browser | needs panel; `on` asks |
| `sixpanel site <slug> cancel [<job-id>]` | Cancel a website's running or waiting deploy, or a 6amMart storefront build. The live version keeps serving. Going live, deploy commands, PHP/WordPress deploys, restores and 6amMart admin deploys are never stopped half-way | needs panel, asks |
| `sixpanel site <slug> transfer --to <account\|owner> [--keep-access] [--accept] [--remove-repo-token\|--keep-repo-token]` / `sixpanel site <slug> transfer --finish` | Give a website to an account, or take it back, closing the previous owner's access (FTP/SFTP users, DB/Redis passwords, webhook secret, MCP tokens, SSH keys…). A ✗ check stops it. `--finish` runs the steps of a transfer that did not finish again, as decided | needs panel; typed (the short name; `--yes` = the short name on the line); `--accept`, `--remove-repo-token` and `--keep-repo-token` are in help, not in the manual |

## 7. Database (the current project's)

| Command | What it does | Notes |
|---|---|---|
| `sixpanel db info` | Size, table count, biggest tables, engine version | |
| `sixpanel db dump [-o FILE]` | A gzipped dump, with routines and events. Default file: `./<db>-<stamp>.sql.gz` in the current directory | |
| `sixpanel db import <file.sql[.gz]>` | **Replaces every table** with the dump. When the file is a whole shop, tables it does not contain are removed too. Afterwards run `db migrate`, then `cache clear` | typed (database name); destructive. Take `db dump -o /root/before.sql.gz` first |
| `sixpanel db console [--root]` | Interactive MariaDB prompt (not for agents) | |
| `sixpanel db slow [-n N]` | The slowest recorded queries (default 20) | |
| `sixpanel db migrate [--pretend]` | Run pending Laravel migrations. `--pretend` only shows the SQL | asks (not with `--pretend`); destructive (schema changes are not always reversible) |

A bare `sixpanel db` prints the group's help.

## 8. Backups

| Command | What it does | Notes |
|---|---|---|
| `sixpanel backup targets` | Destinations, their IDs, last run, and when the next automatic backup runs (`nextRun` in `--json`) | needs a JSON reader (`python3` or `jq`) |
| `sixpanel backup run [full\|db\|files] [--target ID]` | Take a backup now and stream its log. Default destination: the first one | engine |
| `sixpanel backup list [--target ID]` | Snapshots, newest first | engine; needs a JSON reader |
| `sixpanel backup restore <snapshot\|latest> [--target ID] [--what full\|db\|files]` | Restore a snapshot **over the live data** of the project | engine; typed (`restore`); destructive. `--what` is in help, not in the manual |
| `sixpanel backup restore <snapshot\|latest> --site NAME [--what …]` | Put back one website instead | needs panel; typed (`restore`); destructive |
| `sixpanel backup restore <snapshot\|latest> --site NAME --to-folder NAME` | Put a website's files from a snapshot into `.restored/NAME` beside the live ones. Nothing live changes | needs panel |
| `sixpanel backup file <snapshot\|latest> <path> [--site NAME] [--out FILE] [--target ID]` | Take one file (up to 512 MB) out of a snapshot | needs panel |
| `sixpanel backup password` | Reveal the backup encryption password, in plain text | asks; prints a secret: never paste its output into chat or logs |

- With more than one destination, `--target ID` picks one.
- Without it, `run` writes to the first destination, while `list` and `restore` read the destination this server's backups go to.
- A restore names the snapshot, when it was taken and where it is kept before asking.
- A bare `sixpanel backup` prints the group's help.

## 9. Deploying 6amMart code (`deploy`)

| Command | What it does | Notes |
|---|---|---|
| `sixpanel deploy` | Pull, migrate, cache, restart workers for the project's admin app. Needs a git checkout and the 6amMart addon (or a shop covered from before addons). A zip install is refused (exit 4) and pointed at Panel → Deploys → Update from a zip | engine; asks; restarts php/queue/scheduler |
| `sixpanel deploy preview` | What a deploy would pull, changing nothing | (with the panel stopped it fetches nothing and says so) |
| `sixpanel deploy history [-n N] [--repo admin\|website]` | Recent deploys, outcome, duration (**TOOK**), repository | needs a JSON reader |
| `sixpanel deploy rollback <commit\|last>` | Put the previous release back. It only ever moves backwards, and migrations are **not** reversed | engine; asks; destructive |

- `deploy` updates **your 6amMart code**. `server update` updates **SixPanel itself**. Never mix them up.
- The customer-facing React website is deployed from Panel → Deploys, or for websites with `site <slug> deploy`.

## 10. This server

| Command | What it does | Notes |
|---|---|---|
| `sixpanel server update [--check]` | Update SixPanel itself (panel, CLI, serving config). `--check` changes nothing | asks |
| `sixpanel server os-update [--check] [--full-upgrade] [--no-backup]` (`--dist-upgrade` is accepted as `--full-upgrade`) | Update the server's own Linux packages and security fixes. `--no-backup` is the written acknowledgement that there is no recent backup, needed together with `--yes`. Take `backup run full` first | asks; `--full-upgrade`/`--no-backup` are in help, not in the manual |
| `sixpanel server reboot` | Clean reboot. The site is down meanwhile | asks; destructive (downtime) |
| `sixpanel server firewall` | The exact ports this server needs open, and why | |
| `sixpanel server firewall off` | The rescue from the provider's console: the server's own firewall off, ping answered, every blocked address taken off, a change waiting for Keep dropped, the rules loaded at boot removed. Port rules and allowed addresses are kept. Works with the panel stopped | asks |

**The server's own firewall from the prompt (SixPanel 1.5.8 and later; needs panel).** These do what
**Server → Firewall** does, with the same checks: SSH, the panel's port and 80/443 can never be closed, and
your own SSH address cannot be blocked. Every change asks first (`--yes` skips that) and is **undone by
itself in 60 seconds unless it is kept**.

| Command | What it does |
|---|---|
| `sixpanel server firewall status [--json]` | On or off, ping, always-open ports, port rules and addresses with their 8-character ids, and a change waiting for Keep with its seconds left |
| `sixpanel server firewall on [--keep-open "tcp 25,udp 53"]` | Switch it on |
| `sixpanel server firewall rule add <port\|from-to> [--udp\|--both] [--deny] [--from <addr,…>] [--note T]` | Open (or with `--deny` close) a port or a range like `3000-3010`, to everyone or to the addresses named |
| `sixpanel server firewall rule remove <id>` | Remove a port rule |
| `sixpanel server firewall block <address> [--note T]` | Refuse an address or range on every port |
| `sixpanel server firewall allow <address> [--note T]` | Let an address or range through on every port |
| `sixpanel server firewall address remove <id>` | Take a blocked or allowed address off |
| `sixpanel server firewall ping on\|off` | Answer ping, or stop answering it |
| `sixpanel server firewall keep <id>` | Keep a change. Accepted **only from a NEW SSH sign-in** opened after the change, from an address that is not the server's own: the session that made the change was connected before the new rules, so it proves nothing. With no SSH session (console, cron) it is refused: press Keep on Server → Firewall, or let the change undo itself |
| `sixpanel server firewall undo <id>` | Put the previous rules back now |

An agent never keeps a firewall change itself: it tells the user the id and lets the user open a new SSH
connection from their own computer and run `sudo sixpanel server firewall keep <id>` there, or press
**Keep** in the panel.
| `sixpanel origin-lock [status\|off]` | Show, or lift, the block on visitors who skip Cloudflare. It cannot be switched **on** from here | `off` asks; (row not in the manual's table; described in its prose) |
| `sixpanel server uninstall [--purge-data]` | Stop and remove SixPanel. Databases, `/var/www` and `/etc/letsencrypt` are never deleted. `--purge-data` deletes the panel's folder, including **every local backup**. Save `backup password` first | asks; `--purge-data` is typed (stack path), destructive, cannot be undone |
| `sixpanel aicode skills [repair]` | The AI Coding skills: on or off, source, intact or not. `repair` copies them again from the signed release | needs panel; `repair` asks; (not in manual) |

A bare `sixpanel server` prints the group's help.

### Moves between linked servers (`migrate`)

| Command | What it does | Notes |
|---|---|---|
| `sixpanel migrate status [<id>]` | The linked servers, the newest migrations, or one migration with every check | needs panel |
| `sixpanel migrate log <id>` | One migration's log, one line per event | needs panel |
| `sixpanel migrate plan <server> send\|bring [project\|website] [<name>]` | What can move to or from a linked server, its size and how long | needs panel |
| `sixpanel migrate start <server> send project\|website <name>\|everything` | Send a project, a website or everything to a linked server | needs panel; asks |
| `sixpanel migrate cancel <key-id>` | Close a Bring here key before its end | needs panel |

Linking the two servers is done in the panel (see `migrate-from-other-panel.md`).

## 10a. Staging copies (`staging`)

### From the command line (SixPanel 1.5.8 and later)

On an older server these verbs do not exist: use **Staging & Testing** in the panel, which works on any
version. Check with `sudo sixpanel help staging` first. All need panel; all are the owner's (root).

| Command | What it does | Notes |
|---|---|---|
| `sixpanel staging list [<project>]` | The copies: `COPY OF KIND STATE ADDRESS BRANCH` | read |
| `sixpanel staging preview <project>` | Whether a copy is offered and why not, what it copies, the planned short name | read |
| `sixpanel staging create <project> [--label T] [--domain H \| --admin H --react H] [--branch B [--new-branch]] [--mail log\|keep] [--workers] [--cron] [--backups] [--gateways-on]` | Make a copy and follow the job to `Ready in …` / `Failed after …` (`--no-wait` returns at once). A name that already points at another site here is refused | asks |
| `sixpanel staging refresh <copy> [--discard]` | Copy production over the copy again; the copy's own changes are replaced | asks; destructive for the copy |
| `sixpanel staging look <copy>` | Start the copy's look-around (nothing a person must start) | |
| `sixpanel staging delete <copy> [--delete-branch]` | Delete a copy | typed (the copy's short name); destructive |
| `sixpanel staging flow <copy>` | Where the copy's branch stands against production | read |
| `sixpanel staging commit <copy> --message T` | Commit the copy's changes to its branch | asks |
| `sixpanel staging pull <copy>` | Pull the branch into the copy | asks |
| `sixpanel staging sync <copy>` | Bring production's new commits into the copy | asks |
| `sixpanel staging promote <copy> [--message T]` | Ship the copy's branch to production: a backup first, then a production deploy with migrations. Prints the blockers and refuses when it cannot promote | typed (the PRODUCTION short name); destructive |

Starting a hand-set-up copy, a copy's settings and releasing a temporary name stay on the panel page.

## 11. Diagnose and fix

| Command | What it does | Notes |
|---|---|---|
| `sixpanel doctor [--self]` | Full health check: a ✓ / warning / ✗ per check, with the fix under each failure. `--self` = host-only checks, which work with the panel down. With `--project`, the report splits into project checks and server checks | full form needs panel |
| `sixpanel logs <target> [-n N] [-f\|--follow] [--since 15m] [--grep PATTERN]` | Logs from the journal. Targets: a service name, `app`, `all`, or `laravel` (the app's own log file). Default 200 lines | `-f` never ends by itself: agents should not use it |
| `sixpanel ssl status [<domain>]` | Every certificate: issuer, days left, which site | |
| `sixpanel ssl renew [<domain>]` | Re-issue a certificate (Panel → Domain & SSL) | **[panel]** |
| `sixpanel cache clear` | Clear Laravel's caches, rebuild the fast ones, restart the workers. The answer to most "I changed a setting and nothing happened" reports | |
| `sixpanel memory` | Where the memory is, what a build can have now, builds stopped for lack of memory | needs panel; (not in manual) |
| `sixpanel top [--watch]` | Memory, tasks and CPU time per service | `--watch` is interactive |
| `sixpanel disk` | Where the disk went, per project and kind; names the database directory | |
| `sixpanel prune` | Trim the system journal, clear the package cache, empty this project's app log. No database, upload or backup is touched | asks |
| `sixpanel support-bundle [-o FILE]` | One redacted `.tgz` (default `/root/sixpanel-support-<stamp>.tgz`): versions, health, services, disk, last 500 lines of every log. Secrets are masked | |
| `sixpanel report ["what happened"] [--preview]` | File a problem report with AllsWeb support, even with the panel down. `--preview` prints the masked report and sends nothing. If AllsWeb cannot be reached, the report waits in the outbox | asks (shows a summary first) |

## 12. Getting inside

These are for people who already know Linux, Laravel and SQL. A wrong command can break the site in ways the panel cannot repair.

| Command | What it does | Notes |
|---|---|---|
| `sixpanel exec <service> [cmd...]` | A shell (or one command) **as that service's own user, in its directory**. App services run as the project user; nginx/db/panel run as root at the stack folder. Use this, never a root shell, inside a code folder | no command = interactive shell |
| `sixpanel artisan <args...>` | `php artisan` for the project, as the project user | destructive artisan commands are typed (section 1) |
| `sixpanel sql [-e "SQL"] [--root]` | Run SQL against the project database. No `-e` = interactive prompt | `--root` asks |
| `sixpanel --site <slug> run [--stdin] -- <cmd...>` (also `sixpanel run --site <slug> -- …`) | One command as a website's own user, in its live release, with its deploy variables. No shell is involved; the exit code is the command's | needs panel; `--stdin` (wait for slow input) is in the CLI, not in the manual |
| `sixpanel mcp` | SixPanel as an MCP server on stdin/stdout, for an agent connecting over SSH: `ssh root@<server-ip> sixpanel mcp` or `ssh ubuntu@<server-ip> sudo -n sixpanel mcp` | needs panel and `python3`; SixPanel Pro (refused without it) |

`exec` and `artisan` keep tool caches and history under `/var/cache/sixpanel`, one set per project, never in the code folder.

## 13. Reference and help

| Command | What it does | Notes |
|---|---|---|
| `sixpanel info` | Panel URL, admin user, version, what is running | |
| `sixpanel version` | SixPanel, panel, Node, nginx, PHP, MariaDB, OS versions | |
| `sixpanel help [<command>]` / `sixpanel <command> --help` | Everything grouped, or one command with examples | no root |
| `sixpanel cheatsheet` | The 20-odd commands people use, on one screen | no root |
| `sixpanel menu` | The numbered menu (interactive, not for agents) | |
| `man sixpanel` | The manual page | |

An unknown word suggests the closest commands from the command table (`restore` finds `backup restore`); it suggests, it never runs one.

## 14. Works with the panel down

From the manual: `info`, `url`, `version`, `logs`, every `service` command, `ssl status`, `disk`, `prune`, `top`, `cache clear`, the `db` commands, `sql`, `exec`, `artisan`, `support-bundle`, `report`, `server firewall`, `server os-update`, `server reboot`, `password reset`, `username`, `entry-code`, `domain`, `port`, `2fa off`, `sso`, `temp-login`, `demo off`, `allowlist`, `block`, `unlock`, `origin-lock status|off`, `backup targets`, `backup password`, `deploy history`, and `doctor --self`. `api-key revoke` also works (from its help).

- **Commands that change panel settings while the panel is down.** The CLI stops the panel, writes the change, and starts it again. That takes 10–20 seconds and each stage is announced, so the pause is not a hang.
- **"engine" commands** (`backup run|list|restore`, `deploy`, `deploy rollback`) work with the panel running or fully stopped, but not in between (section 2).
- **"needs panel" commands** say so, with the command that starts the panel: `sudo sixpanel service start panel`.
- **Needs a JSON reader** (`python3` or `jq`): `backup list`, `backup targets`, `deploy history`, `deploy rollback last`, `allowlist`. Without one they stop instead of printing an empty list. Fix: `sudo apt-get install -y python3`. `allowlist clear` works without one.

## 15. As a project's own account (no root) — Pro

- **When it exists.** Only after the owner turns on **Let an agent work on the server itself** on that project's **AI agent** page.
- **Who.** The account `six-<name>` or `site-<name>`.
- **What is different.**
  - No root, no `sudo`.
  - Every command acts on that account's own project, and `--project` is refused.
  - The commands talk to the panel, so the panel must be running.
  - Every other verb answers that it is for the server's administrator (exit `1`).
- **Approvals.** A change that cannot be taken back (promote, delete, restore) waits for the owner's approval in the panel (the bell / AI approval card).
- **Where it works.** Only in an SSH session or the panel's Terminal, never from the website's own processes.
- **Pro.** Without SixPanel Pro the panel refuses these commands; `sixpanel whoami` and `sixpanel help` still answer. Turning the access on needs no plan.

| Command | What it does | Notes |
|---|---|---|
| `sixpanel status` | What this project is, whether it is live, services, recent errors | |
| `sixpanel logs [what] [-n N]` | Recent log lines. `sixpanel logs help` names the logs | |
| `sixpanel deploy` | Put the repository's code live: pull, build, migrations, caches. Answers when it has finished. For a 6amMart project: `sixpanel deploy storefront` | `--json` = the panel's answer |
| `sixpanel restart [what]` | Restart a service of this project. 6amMart: `php` (default), `queue`, `scheduler`, `reverb`, `storefront`; Node.js: its process | |
| `sixpanel jobs` | The panel's recent jobs for this project | |
| `sixpanel job <id>` | One job: steps, error, last log lines | |
| `sixpanel changes` | Staging site on a branch: what changed, and how far the branch is from production | |
| `sixpanel commit -m "<message>"` | Staging site: commit what changed and push it to the copy's branch | |
| `sixpanel commit --workspace -m "<message>"` | Save the project's AI Coding notes (brief and memory) after a secret check | |
| `sixpanel sync` | Staging site: bring production's new commits in and deploy the copy | |
| `sixpanel docs <words>` / `sixpanel docs read <page> [<section>]` | Search the manual of the release this server runs, or print a page | |
| `sixpanel appfile check [<file>\|--committed]` | Check a `sixpanel.json` (max 64 KB) as the next deploy would read it. Nothing is deployed | (in the account's `sixpanel help`, not in the manual) |
| `sixpanel mcp` | The same tools as an MCP server on stdin/stdout | needs `python3` |
| `sixpanel whoami` | This account, and the project or website it works on | |
| `sixpanel help` | This list. The account's guide is `~/AGENTS.md` | |

**Exit codes:**

| Code | Meaning |
|---|---|
| `0` | It worked. |
| `1` | A command the account does not have, or a usage error. |
| `3` | The panel is not answering. |
| `4` | The panel refused, or the action failed. The printed sentence says which. |

## 16. Agent usage notes

- **Always `sudo`, never bare.** Prefix every root command with `sudo` (or `sudo -n` over a non-interactive SSH). Never rely on the re-exec, and never call bare `sixpanel` (it opens the menu).
- **Parse `--json`, not text.** Read commands give a stable shape with `--json` (`info`, `doctor`, `service list|status`, `project list`, `db info`, `backup targets|list`, `deploy history`, `ssl status`, `disk`, `top`, `memory`, `version`, `api-key list`, `site …`). Example: `sudo sixpanel info --json | jq -r .url`. Branch on the exit code (`0`/`1`/`2`/`3`/`4`/`5`) before reading output.
- **Long jobs: read the end line.**
  - `deploy`, `backup run` and `backup restore` follow a panel job and end with `Ready in 1m 52s` or `Failed after 48s`. When the job first waited for another one, the line adds `(it waited 30s for another job first)`.
  - Treat `Failed after …` or a non-zero exit as failure.
  - `site <slug> deploy` and `rollback` end the same way. With `--json` or `--no-wait` they return at once with a job id and do **not** wait. Check the result with `sudo sixpanel site <slug> history` or `status`.
  - A followed job that ends badly exits `4`.
  - If the CLI loses contact while watching, the job keeps running in the panel. Check it again rather than starting it twice.
- **"Cancelled." is not success.** It exits `5` and nothing was changed. Never report a change as done on a non-zero exit.
- **Ask before destructive actions.** Never pass `--yes` to a destructive command without the user's explicit yes for that action on that target. Destructive here means `db import`, `db migrate`, `backup restore`, `deploy`, `deploy rollback`, `site rollback`, `site stop`, `service stop`, `server reboot`, `server uninstall`, `server os-update`, `prune`, `password reset`, `entry-code reset`, `port`, `domain`, `firewall off`, every `server firewall` change, `origin-lock off`, `account delete|move|suspend`, `migrate start`, `staging delete|promote|refresh`, `transfer`, `api-key revoke` and the destructive `artisan` commands.
  - First run the read-only form and show it to the user: `--check`, `--pretend`, `deploy preview`, `report --preview`, `server os-update --check`.
  - Take `sudo sixpanel db dump -o /root/before-<what>.sql.gz` (or `backup run`) first.
  - Never work around a typed confirmation: let the user type it. Without a terminal (a non-interactive SSH), a typed command (`db import`, `backup restore`, `staging delete`, `staging promote` …) refuses even with `--yes`, says "run it from an interactive terminal", exits `1` and changes nothing: hand the command to the user to run in their own terminal.
- **`--force` only when the user agreed.** It overrides the DNS pre-flight in `sixpanel domain`. Use it only after telling the user what the DNS check found and getting their agreement.
- **Never print secrets.** These commands print secrets: `backup password`, `password reset`, `site <slug> env get`, `api-key create`, `entry-code` and `info` (the panel URL contains the secret entry code). Hand their output to the user directly. Don't echo it into logs, commit messages or chat summaries more than needed.
- **Don't run interactive commands.** Avoid `logs -f`, `top --watch`, `db console`, `sql` without `-e`, `exec <svc>` without a command, and `menu`. Use `logs <t> -n N --since 15m --grep RE` and one-shot `sql -e`, `exec <svc> <cmd>` and `artisan`.
- **Two "update" commands.** `server update` = SixPanel itself. `deploy` = the user's 6amMart code. `site <slug> deploy` = a website.
- **First stops when something is wrong.** `sudo sixpanel doctor --json`, then `sudo sixpanel doctor --self` if the panel is down, then `sudo sixpanel logs <svc> -n 100`. To hand off to AllsWeb: `sudo sixpanel support-bundle` or `sudo sixpanel report "…" --preview`, and send only after the user agrees.
