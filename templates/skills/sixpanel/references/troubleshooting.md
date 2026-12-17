# Troubleshoot a SixPanel server

## When to use this

Use this file when something on a SixPanel server is broken or behaves oddly: the panel
does not open, a login is refused, a site is down, HTTPS fails, a deploy fails, mail
does not move, the disk is full, the server is slow, or something broke after an
update. Work in this order: triage, find the symptom group, apply the fix, verify, and
only then report to AllsWeb.

## Before you start

- You need SSH to the server as root or with `sudo`. Every fix here works from SSH,
  because the panel is often the broken part. On cloud images (`ubuntu`, `opc`) the
  `sixpanel` tool re-runs itself through `sudo`; in a script use `sudo sixpanel …`.
- `sp` is the same tool as `sixpanel`.
- With several projects on the server, add `--project <slug>` to project commands
  (`logs`, `cache clear`, `db …`, `deploy …`, `service …`).
- Read-only commands are safe to run at any time. Anything that restarts, deletes or
  restores is listed under **Ask the user first**.
- Exit codes: `0` fine, `1` wrong usage (or no terminal for a confirmation), `2` SixPanel not installed, `3` panel unreachable, `4` check or action failed, `5` cancelled (a wrong or empty answer at a confirmation: nothing was done).

## First 60 seconds

Run these, read-only, before changing anything:

1. **Health, if the panel opens:** **Server → Health**. Every failing row names
   its fix.
2. **Health from SSH:**
   ```bash
   sudo sixpanel doctor          # full check, needs the panel running
   sudo sixpanel doctor --self   # host-only checks, works with the panel down
   ```
   **Verify:** each line is a tick, a warning or a cross; each cross names the next
   command. `--self` covers services, the settings file, the panel port, the panel
   certificate, free disk and stopped services.
3. **Services:**
   ```bash
   sudo sixpanel service list
   sudo sixpanel service status panel
   ```
4. **Logs** (newest lines first look):
   ```bash
   sudo sixpanel logs panel -n 50
   sudo sixpanel logs app -n 100      # php + queue + scheduler + nginx
   sudo sixpanel logs laravel -n 100  # the app's own log file
   sudo sixpanel logs nginx -n 50
   ```
   For a website (not a 6amMart project):
   `sudo sixpanel site <slug> logs error -n 100` (sources: `app`, `access`, `error`,
   `php`, `slow`, `applog`, `wpdebug`).
5. **Certificates:** `sudo sixpanel ssl status` (works with the panel down).
6. **Disk and load:**
   ```bash
   sudo sixpanel disk
   sudo sixpanel top
   ```
7. **What changed recently:** **Security → Activity log**, and the project's **Logs**
   page.

Then find the symptom below. Most commands in this file work with the panel stopped:
`info`, `url`, `version`, `logs`, every `service` command, `ssl status`, `disk`,
`prune`, `top`, `cache clear`, the `db` commands, `support-bundle`, `report`,
`server firewall`, `password reset`, `username`, `domain`, `port`, `2fa off`,
`allowlist`, `block`, `unlock`, `deploy history`.

## Panel will not open

Work down the table in order. These are the four causes in the order they occur.

| Symptom | Cause | Fix |
|---|---|---|
| Browser times out on `https://IP:PORT/...` | Port closed at the hosting provider (most common on AWS, Oracle, Google Cloud; invisible from the server) | `sudo sixpanel server firewall` lists the ports. The user opens them in the provider's firewall or security group |
| Blank "not found" page | Address opened without the secret code | `sudo sixpanel info` or `sudo sixpanel url` prints the full link `https://IP:PORT/SECRET-CODE`. `sudo sixpanel open` shows it with a QR code |
| Panel domain does not load, or its certificate is broken | The panel's own domain or certificate | Try the IP:PORT link from `sudo sixpanel info` first. If that address was closed: `sudo sixpanel ssl status`, then `sudo sixpanel domain none` (puts the panel back on `https://IP:PORT/CODE`), then `sudo sixpanel info` |
| Nothing answers on the port at all | The panel service is down | `sudo sixpanel service status panel`, `sudo sixpanel service start panel`, `sudo sixpanel logs panel -n 50` |
| Panel log shows its own code failing to load | Node.js version was changed under the panel | `sudo bash /opt/sixpanel/installer/install.sh --node-only` |
| Every site closes the connection unless it comes through Cloudflare | Origin lock is on and an address no longer resolves to Cloudflare | `sudo sixpanel origin-lock status`, then `sudo sixpanel origin-lock off`. It cannot be switched on from SSH |
| Certificate warning on the IP address | Normal: the certificate is for a domain | Click through it |

**Verify:** the link from `sudo sixpanel info` opens the login page.

## Login locked out

| Symptom | Cause | Fix |
|---|---|---|
| Username forgotten | It was generated at install (`admin` plus random characters) | `sudo sixpanel username` |
| Password forgotten | Stored as a one-way hash | `sudo sixpanel password reset` (confirms, prints a new one). To choose one: `read -rs NEW && printf '%s' "$NEW" \| sudo sixpanel password --stdin` |
| Phone with the 6-digit codes lost | 2FA device gone | `sudo sixpanel 2fa off`. The next login shows a fresh QR code |
| Correct password refused | Too many failed tries: 20 wrong passwords or 5 wrong codes lock the address for 30 minutes; 30 attempts in 15 minutes trip a flood shield held in memory | `sudo sixpanel unlock` lists locks (changes nothing). `sudo sixpanel unlock <address>` or `sudo sixpanel unlock all` |
| Refused after the user's IP changed | Login IP allowlist | `sudo sixpanel allowlist`, then `sudo sixpanel allowlist clear` (switches the feature off) |
| The user's own address was blocked | Panel block list | `sudo sixpanel block`, then `sudo sixpanel block clear` |
| The secret link leaked | Exposure | `sudo sixpanel entry-code reset` (old link stops at once) |
| A helper is refused | Read-only demo login or temporary login limits, by design | Give a temporary login instead of the demo; do restricted steps yourself. `sudo sixpanel temp-login revoke-all` and `sudo sixpanel demo off` throw helpers out |

None of these change the password, 2FA or entry code unless the command names them.

## Site down, 500, 502 or 504

| Symptom | Cause | Fix |
|---|---|---|
| Every page 500 right after a fresh install | 6amMart browser installer never finished, database empty | Open `https://YOUR-DOMAIN/install`, finish every step, then press the finish button on **Deploys** |
| Broken right after a code update | Bad release | `sudo sixpanel deploy history`, then `sudo sixpanel deploy rollback last`. Rollback does not reverse database changes |
| Still broken after rollback, and the update changed the database | Database changes | Restore a backup from before the update (see backups-and-restore.md). Take `sudo sixpanel backup run full` first |
| A service is not running | Stopped or crashed | `sudo sixpanel service start all`, then `sudo sixpanel logs app -n 100` |
| Web server will not start | Usually a hand-edited file | `sudo sixpanel logs nginx -n 50` names the file and line. Do not hand-repair; send the support bundle |
| All services green, site answers nothing | The application, not the server | Health row **The app answers requests**. A 404 on every address: incomplete code (update-only package installed as full); re-install the admin app from the full source on **Deploys**. A 500: read the newest application log entry |
| "Table … doesn't exist" | Database older than the code | **Database** page → run pending changes, or `sudo sixpanel db migrate` |
| "php-fpm will not accept its current configuration" | A PHP settings file under `/etc/php/<version>/fpm/` has an error | Fix the named line or move the file away, then retry. Sites kept serving |
| Uploads fail after files were copied in by hand | Wrong owner. PHP runs as `six-default` (first project) or `six-<slug>` | `sudo chown -R six-default:six-default /var/www/admin/storage/app/public` (adjust path/user for other projects) |
| Uploads fail after moving a folder to a second disk | PHP confined to known folders | `sudo systemctl restart sixpanel` so the panel learns the new location |
| Settings change has no effect | Config cache, workers hold their copy | `sudo sixpanel cache clear`. Some 6amMart settings live in its own admin panel and database, not `.env` |
| Order times off by hours | Shop timezone name unknown to PHP | Set a current name in 6amMart admin (e.g. `Asia/Kolkata`), or `sudo apt-get install -y tzdata-legacy` |
| Live order tracking dead | Websocket service off, or config cache blanking `websocket_key` | Turn it on in **Advanced → Services**, `sudo sixpanel logs reverb -n 100`; check **Health → Config cache safety**; `sudo sixpanel cache clear` |
| Image will not save, no error | 6amMart's own `MAX_FILE_SIZE` (in MB: 2 in untouched 6amMart 4.1, 5 in the optimised build) | Resize the image, or change `MAX_FILE_SIZE` in `app/Library/Constant.php`. The server allows 100 MB per file, 128 MB per request |
| Site moved to another server shows an error page | The old copy is parked | Point DNS at the new server (see migrate-from-other-panel.md) |

**Restart the site:** `sudo sixpanel service restart app` (php, queue, scheduler,
nginx for the current project; the panel keeps running).

**Verify:** `sudo sixpanel doctor` is clean and the site's home page and `/api/v1/config`
answer.

## SSL and HTTPS

Start with `sudo sixpanel ssl status`: per certificate the domain, real Let's Encrypt
or self-signed, issuer, days left, which site uses it.

Self-signed is normal for the panel before it has a domain, and for a
Cloudflare-proxied name issued without a Cloudflare token on SSL/TLS mode **Full**.

Issue and renew in the panel: **Domain & SSL** → **Get free SSL** (some pages say **Get
HTTPS**). It checks DNS, writes the web server file and reloads, and undoes all of it
if the certificate does not arrive.

| Message in the job log | Cause | Fix |
|---|---|---|
| "does not resolve to …" | A record missing, wrong, or not spread | Fix DNS, wait, press **Re-check DNS**, try again |
| Cloudflare error 526 | Zone on **Full (strict)**, origin self-signed | Press **Get free SSL** again, or set SSL/TLS mode to **Full**. A Cloudflare token removes this case |
| Cloudflare 525 | No HTTPS connection to the origin | **Get HTTPS** if the server has no certificate; otherwise check the proxy's SSL mode and TLS versions |
| Redirect loop | Proxy speaks HTTP to the origin while the app forces HTTPS | Cloudflare SSL mode **Full** (after **Get HTTPS** if needed) |
| A name was refused with another spelling offered | More than one level below the Cloudflare zone | Use the offered spelling (`dash-shop.example.com`) |
| Name refused as too long | Longer than nginx's name limit (110 characters with the shipped settings) | Use a shorter name |
| Timeouts from the certificate tool | Port 80 closed (HTTP method) | Open port 80, or to Cloudflare's addresses when proxied |
| "ACME_EMAIL is not set" / email unusable | No certificate email | Set it under **Settings**, try again |
| "Let's Encrypt is limiting requests for these names" | Too many certificates for these names in the last week, or too many failed validations in the last hour | Wait until the time in the message |
| "…points straight at this server, and this server is set to refuse visitors that do not come through Cloudflare" | Cloudflare-only setting on, grey record | Put the address behind Cloudflare (orange), or switch that setting off |
| "nginx refused the configuration … nothing changed" | A hand-edited file | Fix that file, then retry |

Renewal is automatic and daily, per certificate. See domains-and-https.md and
cloudflare-and-dns.md.

## Deploy failed

A failed deploy shows a red card with one sentence on **Deploys** and **Home**, with
**Try again**, **View log**, **Ask Tia why** and **Report this**. The live version keeps
serving: a new version goes live only after its build finishes.

```bash
sudo sixpanel deploy history          # 6amMart project
sudo sixpanel deploy preview          # what would be pulled, changes nothing
sudo sixpanel site <slug> history     # a website
```

| What the card says | Fix |
|---|---|
| Deploy was cancelled | Nothing wrong. **Deploy again** when ready |
| Build ran out of memory | Deploy again (next build plans more). If Health **Swap for builds** is amber: **Add swap** on the swap page. Account websites: raise the account's memory |
| App needs variables with no value | Set them on the website's **Environment** page, deploy again |
| Could not sign in to the repository | **Deploys → Change git connection** |
| Branch not in the repository | Pick the right branch when reconnecting |
| Build or install command stopped with an error | Fix the code, push again |
| New version did not answer on its health path | Read the app's own log on **Logs** |
| Start command runs a file this version lacks | Change it in **Settings**, or switch branch (**Deploys → Update**) |
| Disk is full | Free space (**Server → Disk**), deploy again |
| A port is held by another program | `ss -ltnp \| grep :<port>` shows which |
| A step ran out of time, or the panel restarted | Deploy again |
| SixPanel could not tell why | Read the last lines shown; it never guesses |

| Other symptom | Fix |
|---|---|
| "could not read the repository" | **Deploys** → read-access card → create a deploy key, add it to the repository's deploy keys with write access off |
| "The repository has moved" / "answered with a redirect" | Use the new address, or the **Clone** URL ending in `.git` |
| "…resolves to …, which is this server or a private network" | Use the repository's public address |
| Push-to-deploy returns 401 | Almost always the wrong secret (admin and storefront hooks differ). **Replace the secret**, paste it into the git host, **Redeliver** |
| Push looks green, nothing happens | Wrong webhook address, unwatched branch, a deploy already running, or the job failed. Check **Deploys** history and **Security → Activity log** |
| Migration ran before a failed build | Move it to **Settings → Commands after each deploy** or `hooks.deploy` in sixpanel.json |
| A sentence starting with "sixpanel.json" | See sixpanel-json.md |

Webhook addresses (copy from the panel, no trailing slash):
`https://YOUR-DOMAIN/.stack/webhook/admin` and `https://YOUR-DOMAIN/.stack/webhook/react`.
See deploy-git-and-zip.md.

## Database

| Symptom | Cause | Fix |
|---|---|---|
| "Table … doesn't exist" | Older dump or incomplete vendor migrations | `sudo sixpanel db migrate` |
| Health **Database time zone** not UTC | Server set up by an older wizard | **Health → Move the database to UTC** (or **Server → Database**). Writes pause a minute or two; run a backup afterwards |
| Slow pages with nothing broken | Missing measured indexes | **Database** page → **Speed** card → press the button, re-test. Safe while busy |
| Slow queries | Heavy query | `sudo sixpanel db slow` |
| Health **Database memory resident** amber | Database memory went to swap (often during a storefront build) | Set the size the row names on **Server → Database**, or **Settings → Auto-tune → Apply tuning** |
| Health **Database memory protected** amber | Protection not set | `sudo sixpanel panel restart` |
| Need to inspect | — | `sudo sixpanel db info` (read-only) |

`sixpanel db import` replaces the whole database. Dump first:
`sudo sixpanel db dump -o /root/before.sql.gz`. See databases.md.

## Backups

| Symptom | Fix |
|---|---|
| "repository is already locked" | Run it again: `sudo sixpanel backup run full`. A stale marker is removed by itself. Still refused: another run really uses that storage (possibly from another server); a lock nobody refreshes is removed after 30 minutes, so wait |
| Backup test says FAILED | Do not rely on those backups. Run a fresh full backup and test again on **Backups** |
| Fails on S3 or SFTP | Remove the storage and add it again with fresh details |
| SFTP "host key verification failed" | The backup server changed identity. Re-add only if the user rebuilt it |
| Restore stopped for lack of room | Free the space it names on **Server → Disk**, restore again |

See backups-and-restore.md.

## Email

| Symptom | Fix |
|---|---|
| 6amMart order mails not sending, orders stuck | `sudo sixpanel logs queue -n 100`, then `sudo sixpanel service restart queue` (harmless). The shop's mail settings live inside 6amMart's admin panel |
| Website contact form or WordPress reset mail not sent | PHP `mail()`/sendmail is off by default per website. Send over SMTP through a mailbox, or switch it on for that website |
| Mail does not leave | **Email → Overview → Test port 25**. Blocked (Google Cloud always, AWS until asked): ask the provider, or **Email → Settings → Send through a relay** |
| No mail arrives | **DNS records**: MX to the mail host, mail host A record (DNS only) to this server. Port 25 open inbound at the provider |
| Mail goes to spam | **Check delivery** on the domain; most often reverse DNS (PTR, set at the provider) or a missing record |
| Mail app cannot send on 587/465 | **Check reachability**; turn on the suggested extra port on **Email → Settings** |
| Mail app certificate warning | **Email → Overview → Get the certificate** once the mail host points here |
| A mail service is down | **Email → Overview → Restart the mail server** |

**Settings → Email alerts** only sends the owner server alerts. See email.md.

## Disk full

A full disk stops the sites, the database and the panel. Clean it from SSH.

```bash
sudo sixpanel disk     # where the space went
sudo sixpanel prune    # asks first; prints free space before and after
```

`prune` trims the journal to seven days, clears the package cache and empties this
project's application log. It never removes a database, an upload or a backup. If
backups are the biggest line, keep fewer (**Backups** → custom schedule) or move backup
storage off the server. **Server → Disk** has a tick-list of safe things to remove.

**Verify:** `sudo sixpanel disk` shows free space; `sudo sixpanel doctor` passes the disk
check.

## Slow server

```bash
sudo sixpanel top        # memory, tasks, CPU per service, load, free disk
sudo sixpanel db slow    # slowest recorded queries
```

- **Database** page **Speed** card: add missing indexes first.
- **Memory headroom** amber: see the service on **Server → Services**, then **Settings →
  Auto-tune → Apply tuning**. If it stays amber for days, more RAM.
- **Automatic repairs** says the panel stopped trying: do what it names, then **Let it
  try again** on **Settings → Automatic repairs**.
- Several projects on a small server: plan more RAM and cores for each extra
  project.
- Junk traffic: put the domain behind Cloudflare.

See caching-and-performance.md.

## After an update

| Symptom | Fix |
|---|---|
| Download did not match its hash | Run the update again (usually an interrupted download) |
| Update stopped in the middle | Run it again, then `sudo sixpanel doctor` |
| Panel did not come back | Wait a minute (a version that does not answer within 60 seconds is replaced by the previous one). Then `sudo sixpanel service status panel` and `sudo sixpanel logs panel -n 80` |
| Panel's own code fails to load | `sudo bash /opt/sixpanel/installer/install.sh --node-only` |
| A service did not come back | `sudo sixpanel service start all`, `sudo sixpanel logs all -n 50` |
| `sixpanel version` says the CLI is older than the panel | `sudo sixpanel server update` once more |
| Want to go back | No undo button. Restore a backup taken before it (take a fresh one first) |
| Signature check failed | Do not retry in a loop or work around it. Send the support bundle |

`sixpanel server update` updates SixPanel; `sixpanel deploy` updates the 6amMart code.
See updates-and-server-maintenance.md.

## Installer refuses the server

- OS must be Ubuntu 26.04 LTS, Ubuntu 24.04 LTS or Debian 13. No flag relaxes this.
- Run as root: `sudo bash install.sh` (the installer refuses anyone else).
- No other control panel, no existing install, ports 80 and 443 free. `--force` skips
  only this check.
- At least 1 GB RAM (2 GB recommended); x86_64 or arm64.
- Checksum mismatch: nothing was installed; re-run. If repeated, contact support.

See install.md.

## How to report to AllsWeb

Report only after triage, and only for a problem the user agrees to send. Two tools:

**1. A support bundle (a file the user sends by email):**
```bash
sudo sixpanel support-bundle               # writes /root/sixpanel-support-<date>.tgz
sudo sixpanel support-bundle -o /root/x.tgz
```
It holds versions, the health report, service states, disk usage, service
configuration and the last 500 lines of every log. Masking: the SixPanel settings file
is reduced to key names; the panel's state file (password hash, backup password) is
not included; the panel link's secret code and common password-looking values are
masked in logs. Masking of logs is pattern-based, so tell the user to read the files if
anything worries them. Send to **support@allsweb.com** with one sentence on what they
were doing.

**2. A problem report (a ticket on allsweb.com):**
- In the panel: the **flag** button at the top of every page → **Report a problem**, or
  **Report this** on a failed job's log. Use **Preview what is sent** first.
- From SSH, also with the panel down:
  ```bash
  sudo sixpanel report "what happened, in one line" --preview   # prints the masked JSON, sends nothing
  sudo sixpanel report "what happened, in one line"             # summary, asks, then sends
  ```
  `--yes` sends without asking. Do not use it unless the user has approved this exact
  report.

**Always show the user the `--preview` output (or the panel's preview) and get a yes
before sending.** The report masks before it leaves: passwords, keys, tokens, secret
`.env` values, `Bearer` headers, connection strings and key-like strings read `****`;
the panel's entry path reads `<entry-code>`; emails and IPs are shortened
(`ow***@ex***.net`, `203.*.*.*`). Text the user types is sent as written, except
passwords or keys in it.

A report carries: panel version, build, channel, architecture; OS, CPU, memory, disk,
PHP/MariaDB/Redis/nginx/Node versions; unit states; the last health verdict and non-green
rows; the related job (last 200 lines) and five recent failed jobs (50 lines each); the
panel's recent errors; `nginx -t` and `php-fpm -t`; the current project's kind and
versions; yes/no settings. Under 1.5 MB. The CLI adds `systemctl status sixpanel` and
the last 300 journal lines.

**Verify:** a ticket number and link come back. If AllsWeb is unreachable, the report
waits in **Settings → Problem reports → Waiting to be sent** and retries for seven days.
Follow replies under **Settings → Problem reports** (**Sent reports**).

Tia sends her own reports only for SixPanel's own faults (at most once a day per
problem, ten a day). Turn off with **Settings → Problem reports → Let Tia send problem
reports by herself**.

## Ask the user first

- Any restart: `service restart`, `service start all`, `panel restart`, `cache clear`
  (it restarts PHP, queue and scheduler).
- `sixpanel password reset`, `2fa off`, `allowlist clear`, `domain none`,
  `entry-code reset`, `origin-lock off`, `unlock all`, `temp-login revoke-all`.
- `deploy rollback`, `backup restore` (cannot be undone; take `backup run full` first),
  `db import`, `db migrate`, `prune`.
- Any change at the hosting provider (firewall, PTR) or DNS.
- Sending a support bundle or problem report: show the preview, wait for a yes.

## Limits and facts

- Login lockout: 20 wrong passwords or 5 wrong codes lock an address for 30 minutes; 30
  attempts in 15 minutes trip an in-memory flood shield.
- Server upload limit: 100 MB per file, 128 MB per request.
- Large Files-page uploads go in 8 MB pieces (100 MB per request through Cloudflare, 512
  MB at most per request).
- Certificate renewal runs daily, each certificate on its own.
- Let's Encrypt limits certificates per set of names per week, and failed validations per hour.
- Support bundle: last 500 lines of every log. Problem report: under 1.5 MB.
- Waiting reports retry up to every six hours for seven days, then are dropped.
- Commands needing the running panel: `backup file`, `backup restore --site`, `run`.
  `doctor` needs the panel unless `--self` is given.
