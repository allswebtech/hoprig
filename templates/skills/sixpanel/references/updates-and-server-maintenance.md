# Updates and server maintenance

## When to use this

- Update **SixPanel itself** (panel, CLI, serving configuration), or switch its
  release channel.
- Install the **operating system's** updates, set up the weekly maintenance
  window, or restart the server.
- Look after the server's own **PHP** and **Node.js**, install optional programs
  from **Software**, read **monitoring** and **alerts**.
- Run **SixChecker** on a 6amMart project.
- Free disk, see memory or CPU per service, or **uninstall** SixPanel.

Not for: updating the user's own app code (that is a deploy: `sudo sixpanel
deploy` or the project's **Deploys** page; see the deploy runbook).

## Before you start

**Which update is it?** Mixing these up is the most common mistake:

| What should be newer | Panel | SSH |
|---|---|---|
| The user's 6amMart code | project **Deploys** → **Get the latest code** | `sudo sixpanel deploy` |
| **SixPanel itself** | **Settings → Updates** → **Panel updates** | `sudo sixpanel server update` |
| **The server's OS** (security fixes) | **Settings → Updates** → **Server security updates** | `sudo sixpanel server os-update` |

**Access:** root SSH (all of this works over SSH, also with the panel down,
except where noted) or the panel's **Settings** page as the owner.

**Needs:** outbound HTTPS from the server (no offline update path), and a
**recent backup**. Take one before any update:

```bash
sudo sixpanel backup run full
```

**Ask the user:** whether now is a quiet hour for their shop (a few services
restart; a server restart is 60–90 s of full downtime), and whether they want
the change at all — see "Ask the user first".

## Steps — update SixPanel itself

### 1. See what runs now

```bash
sudo sixpanel version
```

**Verify:** prints CLI, SixPanel and panel versions plus Node, nginx, PHP,
MariaDB, kernel and OS. It warns when CLI and panel disagree; a further
`server update` settles that. In the panel the version is under the product
name in the sidebar.

### 2. Check, changing nothing

```bash
sudo sixpanel server update --check
```

Panel: **Settings → Updates**, panel-updates card. Possible answers: **This is
the newest published version.**; **A newer version has been published** (with
what changed); **A newer build of SixPanel X, made …, is ready to install** (a
re-cut of the same version, install like any update); **Installed but not
running yet** (finishes when the panel restarts); **Could not be checked**
(unknown, not up to date; nothing changed).

### 3. Apply

```bash
sudo sixpanel server update
```

It shows what changes, what restarts and how to undo, then asks. (`sudo
sixpanel update` is the old name and still works.) Panel: read what changed,
press the install button, confirm; the page says **Updated — this page reloads
by itself**.

What happens: signed release record checked against the key pinned at install;
installer script checked against that record; release downloaded and checked;
the running version kept in `/opt/sixpanel/.previous`; new code laid over
`/opt/sixpanel`; Node.js set to the exact version the release needs; web
server/PHP/database/pool/systemd settings and the CLI re-applied (each config
tested before use); panel dependencies reinstalled; migrations run; running
services moved to the new config (nginx and PHP reloaded, a service restarted
only if its config changed; stopped services stay stopped); the panel restarts
last and must answer within a minute or the previous version is put back.

Never touched: settings file, databases, uploads, certificates, local backups,
application code. Packages the server already has are never upgraded by it.

**Verify:**
- `sudo sixpanel version` shows one number for CLI, SixPanel and panel, no
  disagreement warning.
- `sudo sixpanel doctor` is green.
- **Settings** says this is the newest published version; the site opens.

Expect the panel to be away 10–20 s (about 90 s if the new build fails and the
old one is restored). Most updates keep projects open; one that rebuilds a
customer website makes it unreachable for a few seconds.

### 4. Release channels

Three channels: **Stable** (most tested, recommended for live sites; the default),
**Latest** (newest production release; the same release moves to Stable
later) and **Beta** (for testers only, never a live site; see below). Switch on **Settings → Updates** → **Release channel** card. Switching
installs nothing; the next check offers that channel's releases. A switch never
moves a server back: Latest is always open, Stable only once it carries the
server's version or newer. A server on 1.4.x has no channel card and stays on
Stable. To start a new server on Latest use the `/latest/` install line (see
`install.md`). **Beta** is for testers: the card offers it only to a server that
was installed from the `/beta/` line, and shows it to nobody else. A server on
Beta or Latest is also offered a build from a more stable channel, but only when
that build is on the same version line (1.5 → 1.5) or a newer one, never an older
line.

### 5. When the update path refuses

When the panel's update refuses (for example "this server has no pinned
release key"): fetch the installer and re-run it as an update (settings, data and
code are not touched; the release key is re-pinned):

```bash
curl -fsSL https://installer.allsweb.net/sixpanel/install.sh -o install.sh
sudo bash install.sh --update
```

## Steps — operating-system updates

Unattended security upgrades are already on (the installer enables them). They
do not restart services on old libraries or reboot after a kernel update; that
is what these steps are for.

### Option A: weekly maintenance window (recommended)

**Settings → Maintenance → Scheduled server maintenance.** Default **Wednesday
02:00 to 02:20 UTC** (the page shows it in the user's timezone). Each week:
safety check (free disk, no other job; otherwise skip and email) → full backup
(stops everything if it fails; needs a backup destination) → database care →
due certificate renewals → SixPanel update if one is out → OS security updates
(PHP packages for the patch step and Node.js left out) → PHP patches per each
version's setting → restart only if the OS requires one (or every week, if the
user chooses). **Run maintenance now** runs the same steps at once.

**Verify:** the card's **Last run** updates; steps show in Activity with the
maintenance window as their starter; an email arrives if a step failed or the
week was skipped.

### Option B: by hand

1. Backup, then check (changes nothing):

   ```bash
   sudo sixpanel backup run full
   sudo sixpanel server os-update --check
   ```

   Add `--json` for a script, `--full-upgrade` to preview a full upgrade (lists
   packages it would remove). Panel: **Settings** → **Server security updates**
   → **Check for server updates** (counts, security fixes, package names, free
   disk, newest backup age, whether a restart is owed).

2. Install:

   ```bash
   sudo sixpanel server os-update
   ```

   Panel: **Install server updates** → confirm; a job with five steps (safety
   check, refresh, install, restart services on old code, report). Sites stay
   open; config files are kept; it refuses when the disk is nearly full and
   without a backup in the last **7 days** (panel: a tick box to override;
   SSH unattended: `--yes` needs `--no-backup` to accept that risk). It restarts
   services on old libraries but never the panel itself (it prints
   `sudo sixpanel service restart panel` when needed), never dbus or a
   user-installed container runtime (those need a server restart).
   `--full-upgrade` can install and remove packages: only when support asked.

3. Read the report: **updated**, **still pending** (with reason: left to the PHP
   patches step; held by SixPanel on purpose (Node.js); held with apt-mark;
   held back by apt; Ubuntu phased rollout), **WHAT TO DO NEXT**.

**Verify:** `sudo sixpanel server os-update --check` reports **0** updates;
`sudo sixpanel doctor` is green; the site opens and (for a shop) a test order works.

### Restart the server when the report asks

```bash
sudo sixpanel server reboot
```

Panel: **Server → Services** → **Restart this server** (last card; type
**RESTART**). Every site and the panel are down for about 60–90 s; the SSH
session ends. All SixPanel services start at boot.

**Verify:** after up to three minutes the panel answers and
`sudo sixpanel service list` shows services running. If not, check the machine
in the provider dashboard.

Full help: `sudo sixpanel help server os-update`, `sudo sixpanel help server reboot`.

## Steps — the server's PHP and Node.js

**Rule:** the server's own PHP and Node.js stay as they are. 6amMart projects
and phpMyAdmin always run on the server's own PHP, the one the OS release's
archive ships (PHP 8.5 on Ubuntu 26.04; **Server → Info** and
`sudo sixpanel version` show the exact versions). Extra versions are optional downloads for websites only.

- **Software → PHP**: one card per installed version (**Default**, **New
  projects use this**, support status, **Used by N projects**, **Manage**,
  **Use for new projects**, **Remove**). **Install another PHP version** adds
  one (about a minute, as a job; from packages.sury.org, pinned to the extra
  versions only). **Manage** → **Loaders** (ionCube, Xdebug, OPcache),
  **Patches**, **Performance** (code cache sizes), **Advanced**.
- **PHP patches** per version: **Off**, **Notify only** (default), **Install in
  the maintenance window**; **Hold at this patch**, **Skip**, **Check now**,
  **Update now** (keeps the current build, checks every site before and after,
  rolls back and emails on any difference). Setting the server's own PHP to
  **Install in the maintenance window** moves its patching from the daily
  security updates into the window (only while the window is on, runs PHP
  patches, and ran in the last 14 days). Known PHP security advisories are
  checked three minutes after the panel starts and every six hours, and an open
  version is patched at once (job **PHP: install a security fix**) unless set to
  **Off** or **Hold at this patch**.
- **Software → Node.js**: the first row is the server's own Node.js, which
  follows the newest **LTS** line and moves **only with a SixPanel update**.
  Extra versions for websites are downloaded from nodejs.org and checked against
  its signed checksums.

**Never change the server's Node.js by hand** (`apt install nodejs`, `nvm`,
another package source). The panel is compiled for one exact Node.js version and
will not start on another. Repair (installs exactly the version the installed
release names):

```bash
sudo bash /opt/sixpanel/installer/install.sh --node-only
```

**Verify:** `sudo sixpanel version` lists the Node version; **Server → Health**
rows for PHP versions and **Node.js security releases** are green or
informational.

## Steps — Software page (optional programs)

**Software → All software** lists every program, installed or not, grouped
(Web server, Languages and runtimes, Databases, Caching, Email, Security,
Tools): Docker, PostgreSQL, MongoDB, SQL Server, Python, Java, Memcached,
Varnish, Brotli, the FTP server, Apache, Local AI, the email server, plus PHP,
Node.js, ionCube. Each card states what it **needs** (memory, disk, processor,
OS); one this server cannot run says **Cannot be installed here** with the
reason.

1. Use **Search software** or the filters (**All**, **Running**, **Stopped**,
   **Updates**, **Not installed**).
2. **Install** → confirm; runs as a job (waits behind a running job).
3. Row buttons as the program allows: **Manage**, **Updates**, **Start**,
   **Stop**, **Restart**, **Reload** (nginx), **Log**, **Start at boot**,
   **Remove**. nginx, MariaDB and Redis have no Stop.
4. **Check everything now** asks every program for updates (installs nothing;
   the server also checks daily). **Update all…** lists each update with
   from/to versions; a database server asks for a copy of every database or
   confirmation of a backup. A new major version is never offered as an update.

**Verify:** the row shows **Running** (or **On this server**) and the version;
during a job the row shows its step, then **done** or **failed** with the reason
for ten minutes (**Watch the log**).

**Remove** keeps the program's data unless **Also delete its data** is ticked
and the name typed. Remove is refused while any project, website or mail
domain uses the program. The CLI has no install command for these programs;
use the panel (or Tia, Pro, who asks first).

## Steps — monitoring, alerts, repairs

- **Server → Health**: 30+ checks with a fix under each failure;
  **Re-run checks**. Same checks over SSH: `sudo sixpanel doctor`
  (`--json` for scripts; `sudo sixpanel doctor --self` without the panel).
  A monitoring hook: `sudo sixpanel doctor --json || alert-someone`.
- **Server → Monitoring**: free, no AI needed — failed services and jobs, CPU,
  memory, disk, each site's address, health checks; open incidents, **Alerts**,
  daily reports. AI analysis of incidents is **AI → Monitoring** (Pro).
- **Settings → Alerts**: SMTP for alert emails (job failed, service crashed,
  health red, disk past 90 %, lockouts, certificate renewal failed); at most one
  email per topic every six hours. Provider presets are listed in
  `first-login-and-activation.md`.
- **Settings → Repairs**: automatic repairs, **on** by default (never deletes,
  never restarts the database, never starts a service the user stopped); every
  repair appears in Activity as **Self-heal**.
- **Your own uptime monitor** (bottom of **Server → Health**):
  **Create a monitoring key** shows the address and an `Authorization: Bearer …`
  header **once**; alert when the answer lacks `"status":"ok"`. **Replace the
  key** / **Revoke**. Give the panel its own domain first.
- **System monitor** (first card on **Home**): off until **Keep history** is
  ticked; once a minute load, CPU, memory, swap, storage, disk and network I/O;
  kept 30 days by default (1 day to a year); files in
  `/opt/sixpanel/data/panel/sysmon/`.

**Verify:** the bell's **Needs your attention** reads **All clear**, or each
line opens the page that fixes it.

## Steps — SixChecker (a 6amMart project's own settings)

SixPanel checks the server; SixChecker reads the project's own settings (missing
payment key, mailbox that cannot send, debug mode on, wrong app URL). It never
changes a setting.

1. Needs an installed project with a web address, and a `sixchecker` folder at
   the root of the admin code (beside `artisan` and `public/`). Untouched
   CodeCanyon code lacks it; the page then says *not part of this project*. To
   add it: get it from allsweb.com/sixchecker, put the folder in the admin code,
   redeploy the admin from **Deploys**.
2. Open the project → **SixChecker**. The first time, the panel sets a password
   inside the tool and runs the first check (about fifteen seconds; changes
   nothing).
3. Read the page: **serious** first, then **worth fixing**; each line says the
   one thing to do. **Fix** buttons exist for two findings (character set to
   full Unicode; modules enabled but not installed); each asks first and runs a
   job.
4. **Open the full check** opens `https://<domain>/sixchecker/` signed in;
   **Check now** for a fresh reading; the **deeper check** really uses the keys
   (Firebase token, mail login without sending, one Maps request, a database
   benchmark with test data) and loads the server: run it at a quiet time.

**Verify:** **Server → Health** SixChecker row is **green** (red serious,
orange worth fixing, grey not installed/never run). The panel only reads the
last saved check; press **Check now** in the tool if the reading is old.

## Steps — disk, memory, CPU

```bash
sudo sixpanel disk           # where the disk went, per project and per kind; names the database directory
sudo sixpanel prune          # asks first; trims the journal to 7 days, clears the package cache, empties this project's app log
sudo sixpanel top            # memory, tasks and CPU time per service (works without the panel)
sudo sixpanel top --watch    # refreshes every few seconds until Ctrl-C
sudo sixpanel memory         # where the memory is and whether a build fits (needs the panel); add --json
```

Panel: **Server → Disk** (per-project sizes, safe cleanup tick-list, optional
automatic cleanup, **Swap** card), **Server → Memory** (**Make room**),
**Server → Info** (IPs, versions, swap). `prune` never removes a database,
upload or backup. Act when disk passes about 90 %: a full disk stops the
database and the site.

**Verify:** run `sudo sixpanel disk` again and compare.

## Steps — uninstall SixPanel

Read the whole warning to the user before running anything.

1. Save the backup encryption password first (backups sent to S3, SFTP or
   Google Drive are encrypted, and the password is kept in what
   `--purge-data` deletes). Have the user run it in their own terminal and
   store the output in their password manager:

   ```bash
   sudo sixpanel backup password
   ```

2. Uninstall, keeping data (re-install picks it up again):

   ```bash
   sudo sixpanel server uninstall
   ```

   Or delete the panel's own folder too, including **every backup kept on this
   server** (cannot be undone; asks to type the stack path; `--yes` does not
   skip that):

   ```bash
   sudo sixpanel server uninstall --purge-data
   ```

What stays either way: databases, site files (`/var/www`), certificates
(`/etc/letsencrypt`); nginx, php-fpm and MariaDB keep serving the sites;
certificate renewal goes back to the server's own certbot timer (a
Cloudflare-DNS certificate stops renewing after `--purge-data`). It also
removes the extra PHP/Node.js versions SixPanel downloaded (except a PHP version
a website still runs on), releases the `nodejs` hold, takes the server's own
firewall down, stops the FTP server (its users stay in `/etc/sixpanel/ftp`
unless `--purge-data`). SixPanel's swap file stays on; uninstall prints how to
remove it.

**Verify:** the command's output lists what stayed and why.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| Panel update: download did not match its hash | Interrupted download | Run the update again. |
| Panel update stopped in the middle | Interrupted | Run again (verified code is on disk), then `sudo sixpanel doctor`. |
| Panel did not come back after update | New build failed to start | Wait two minutes (old build is restored automatically). Then `sudo sixpanel service status panel` and `sudo sixpanel logs panel -n 80` (or `sudo journalctl -u sixpanel -n 80`). |
| Log says *Node.js could not be put back* / panel code fails to load | Node.js version mismatch | `sudo bash /opt/sixpanel/installer/install.sh --node-only && sudo systemctl restart sixpanel` |
| Restored version does not answer either | Full disk, port taken, damaged settings file | Fix what the log names, then `sudo systemctl restart sixpanel` and `sudo sixpanel server update`. |
| A service did not come back | — | `sudo sixpanel service start all`, then `sudo sixpanel logs all -n 50`. |
| `sixpanel version`: CLI older than panel | CLI not replaced | `sudo sixpanel server update` once more. |
| Signature check failed | Possible tampering | Do not retry in a loop or work around it. `sudo sixpanel support-bundle`, send it to support, wait. |
| MariaDB did not start on new settings | New tuning refused | The update restores the previous settings itself (`MariaDB IS RUNNING AGAIN ON ITS PREVIOUS SETTINGS`); Health shows it as information. |
| OS update: "not enough free disk" | Disk nearly full | `sudo sixpanel disk`, `sudo sixpanel prune`, or delete old snapshots on **Backups**; run again. |
| "could not reach the update servers" | No internet / mirror down | Wait and retry; nothing installed. |
| "this server has package(s) the system cannot finish installing" | A package's setup step fails | `sudo dpkg --configure -a`; read what it says about that package. |
| "SixPanel could not hold back PHP package(s) …" | Package database busy | `sudo apt-mark showhold`; release a PHP hold the user did not set with `sudo apt-mark unhold <name>` (ask first); run again. |
| "apt stopped with exit code 100 …" | Another apt run or mirror update | Nothing changed; run again later. |
| The update says the server took too long | Timeout | `sudo dpkg --configure -a`, then `sudo sixpanel server os-update`. |
| "N package(s) apt held back" | New dependencies | Normal. If held for weeks: `--full-upgrade` at a quiet hour after a backup, with the user's yes. |
| "Deferred by phasing" | Ubuntu staged rollout | Nothing to do; installs within days. |
| Site slow or broken after OS update | Services on old state | `sudo sixpanel service restart app`, `sudo sixpanel logs app -n 50`. |
| Panel not back after reboot | Slow disk | Give it three minutes; check the machine in the provider dashboard. |
| A PHP version is stopped | Usually a server-wide line added to it | **Software → PHP** → **Manage**, clear the line, **Start**. |
| Software install refused / **Cannot be installed here** | Memory, disk, CPU or OS | The card gives the reason; resize the server or skip it. |
| SixChecker: *installed but not connected* / *did not accept the panel's password* / *did not answer in time* | Connection, changed password, busy server | **Connect SixChecker** / **Set a new SixChecker password** (ask first) / **Read it again** in a minute. |

## Ask the user first

- Any **SixPanel update**, **OS update**, **full-upgrade**, or **Update all…**
  on Software: services restart; choose a quiet hour; take a backup first.
- Overriding the 7-day backup rule (tick box, or `--yes --no-backup`).
- **Server restart** (`sudo sixpanel server reboot`, **Restart this server**):
  60–90 s full downtime.
- Turning the **maintenance window** on or changing its time/restart policy;
  **Run maintenance now** (backup, updates, maybe a reboot).
- Changing the **release channel**.
- **Remove** a program, especially with **Also delete its data**; installing
  programs that open ports (FTP, Email) — the user must also open those ports
  at the provider.
- `apt-mark unhold` on a package; `prune` (empties the app log).
- **Set a new SixChecker password** (the old one stops working for everyone);
  the SixChecker **deeper check** (loads the server, logs into the mail server).
- **Uninstall**, above all `--purge-data`; revealing `backup password` (prints
  a secret in plain text — the user runs it).
- **Restore from backup** as a way back from a bad update: it overwrites live
  data; everything since the snapshot is lost. Take a fresh backup first.

## Limits and facts

- No "undo update" button: only a SixPanel build that fails to start is rolled
  back, automatically. Otherwise the way back is a backup taken before.
- One previous SixPanel release is kept in `/opt/sixpanel/.previous`.
- Panel update downtime 10–20 s for the panel; sites stay up apart from short
  service restarts.
- OS update refuses without a recent successful backup (the message names the age it needs).
- Maintenance window default Wednesday 02:00–02:20 UTC.
- Server's own Node.js follows the newest LTS line and moves only with SixPanel
  updates; extra PHP versions come from packages.sury.org and are patched only
  through the panel's **Patches** setting.
- System monitor: once a minute, about 130 KB/day, kept 30 days by default.
- Alerts: one email per topic per six hours; refused emails retried after 15
  minutes, twice at most.
- Activity keeps jobs' outcomes a year; job logs only while in the job history.
- One long job runs at a time on the whole server.
- Exit codes: `0` fine, `1` wrong usage (or no terminal for a confirmation), `2` SixPanel not installed, `3` panel unreachable, `4` check or action failed, `5` cancelled (a wrong or empty answer at a confirmation: nothing was done).
- The release channel is switched on the panel's **Release channel** card; the
  manual documents no CLI command for it.
