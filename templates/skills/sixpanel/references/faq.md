# SixPanel FAQ

## When to use this

Use this file to answer a user's short question quickly and correctly, then open the
named reference file when the user wants the steps. Each answer ends with **See:** and
the reference file that covers it.

## Before you start

- Answer from this file or the named reference file. If neither covers the question,
  say so and do not guess. `sixpanel help` and `man sixpanel` on the server are the
  authority for the command line.
- Commands below run on the server over SSH as root (`sudo sixpanel …`). `sp` is the
  same tool.

## Steps

1. Find the question in the sections below.
2. Give the short answer.
3. If the user wants to act on it, open the **See:** file and follow its steps.
   **Verify:** the action's own check in that file passes.

## Install and server

**Which operating systems are supported?**
Ubuntu 26.04 LTS (recommended, the release every build is tested on), Ubuntu 24.04 LTS
and Debian 13 (trixie). Anything else, including Debian 12, is refused before anything
is downloaded. **See:** install.md

**Does arm64 / Graviton work?**
Yes. x86_64 (amd64) and arm64 (aarch64) are both supported with the same install
command; the installer fetches the right build. Neither is generally faster; choose on
price. **See:** install.md

**How small a server can it run on?**
2 CPU cores and 4 GB RAM run everything. The installer accepts 1 GB, refuses less than
about 0.9 GB, and warns below 2 GB. Plan roughly 2 GB more RAM and 1–2 more cores per
extra 6amMart project. **See:** install.md, caching-and-performance.md

**Can it go on a server that already has aaPanel, cPanel, CloudPanel or Plesk?**
No. The installer refuses a server with another control panel or with something on
ports 80/443. Use a fresh server and migrate the sites. **See:** install.md,
migrate-from-other-panel.md

**Does it use Docker?**
Not for its own stack. nginx, PHP-FPM, MariaDB and Redis are the distribution's
packages run by systemd. Docker is optional, installed from **Software**, and used only
by Docker apps (including one-click Supabase and BillionMail) and the MongoDB and SQL
Server engines. **See:** project-types.md, databases.md

**Can I install my own software on the server?**
Most add-ons are one press on **Software** (Docker, PostgreSQL, MongoDB, SQL Server,
Python, Java, Memcached, Varnish, Brotli, FTP server, Apache, Local AI, email server).
Two rules: never change the Node.js version, and never add another web server, PHP on
ports 80/443, or a second supervisor for the queue or scheduler.
**See:** updates-and-server-maintenance.md

**Where is everything on disk?**
SixPanel in `/opt/sixpanel`; first project's code `/var/www/admin` and
`/var/www/react`; other projects `/var/www/<short id>/admin` and `/react`; websites
`/var/www/_sites/<short id>`; mail `/var/vmail`; certificates `/etc/letsencrypt`;
local backups `/opt/sixpanel/data/backups` (root only). `sudo sixpanel disk` names the
database directory. **See:** cli-reference.md

**Is SixPanel's own code readable?**
The panel backend ships as compiled bytecode and the browser files are minified. The
`sixpanel` command line and the installer are readable shell scripts.
**See:** cli-reference.md

## Panel access

**How do I open the panel without a domain?**
`https://SERVER-IP:PORT/SECRET-CODE`. `sudo sixpanel info` prints it. The browser warns
about the certificate on an IP address; click through. **See:** first-login-and-activation.md

**I lost the panel link.**
`sudo sixpanel info`, `sudo sixpanel url`, or `sudo sixpanel open` (QR code). If the
link leaked: `sudo sixpanel entry-code reset`. **See:** first-login-and-activation.md

**The panel will not open at all.**
Most often the panel port is closed at the hosting provider: `sudo sixpanel server firewall`
lists the ports to open. Then check the secret code, the panel domain and the panel
service. **See:** troubleshooting.md, security-firewall-ssh.md

**I forgot the username / password.**
Username: `sudo sixpanel username` (it is `admin` plus random characters).
Password: `sudo sixpanel password reset`. The old password cannot be recovered.
**See:** first-login-and-activation.md

**I lost the phone with the 2FA codes.**
`sudo sixpanel 2fa off`. The next login shows a fresh QR code. **See:** security-firewall-ssh.md

**My password is right and the panel still refuses it.**
The address is locked after failed tries. `sudo sixpanel unlock` lists locks;
`sudo sixpanel unlock <address>` or `sudo sixpanel unlock all` lets it in again.
If a login IP allowlist is set and the user's IP changed: `sudo sixpanel allowlist clear`.
**See:** troubleshooting.md

**Is two-factor login required?**
Strongly recommended. The enrolment screen offers **Not now — continue without
two-factor login**, which is logged. Turn it on later on **Security**.
**See:** security-firewall-ssh.md

**Can I change the panel port?**
`sudo sixpanel port 30000`. Open the new port at the provider first.
`sudo sixpanel port random` picks a new random port; it does not restore an old one.
**See:** security-firewall-ssh.md

**Can I give a developer access without my password?**
Yes: a **temporary login** (created in the panel, ends by itself, cannot see secrets or
change who gets in). A read-only **demo login** also exists.
`sudo sixpanel temp-login revoke-all` ends every temporary login.
**See:** accounts-and-resellers.md, security-firewall-ssh.md

## Domains, HTTPS and Cloudflare

**Do I need Cloudflare?**
No, but it helps: it hides the server address, absorbs junk traffic, and with a token
lets the panel create DNS records and get real certificates over DNS. Every web record
the panel creates is proxied; only the mail host record is DNS only.
**See:** cloudflare-and-dns.md

**SSL failed. Why?**
Almost always DNS not pointing here yet, or port 80 closed. `sudo sixpanel ssl status`
shows what the server holds. Retry with **Domain & SSL → Get free SSL**.
**See:** domains-and-https.md, troubleshooting.md

**Does a certificate renew by itself?**
Yes, daily, each certificate on its own. **See:** domains-and-https.md

**Does SixPanel ever change my DNS during a migration?**
No. Every migration path leaves DNS to the user. **See:** migrate-from-other-panel.md

## Deploying code

**Git or zip?**
Either. **Deploys** offers both for install and update. Git adds a preview, rollback to
any version and deploy on `git push`. **See:** deploy-git-and-zip.md

**Which 6amMart versions run?**
6amMart 4.0 and newer. 3.x is refused; upgrade it with 6amtech's update packages first.
The version is read from the code, not from `.env`. **See:** 6ammart.md

**What else can run besides 6amMart?**
Static websites, PHP websites, WordPress, Node.js, Python and Java apps, Docker apps,
reverse proxies, and websites built with Create with AI. Each gets its own Linux account,
folder, logs and backups. **See:** project-types.md

**Where do build and deploy settings for an app go?**
In a `sixpanel.json` in the repository, or in the website's **Settings**.
**See:** sixpanel-json.md

**A deploy failed. Is the live site broken?**
No. A new version goes live only after its build finishes. The red card on **Deploys**
says why in one sentence. **See:** troubleshooting.md, deploy-git-and-zip.md

**How do I undo a bad 6amMart update?**
`sudo sixpanel deploy history`, then `sudo sixpanel deploy rollback last`. It does not
undo database changes; for those restore a backup from before the update.
For a website: `sudo sixpanel site <slug> rollback previous`.
**See:** deploy-git-and-zip.md, backups-and-restore.md

**I changed a setting and nothing happened.**
`sudo sixpanel cache clear`. Some 6amMart settings (mail, timezone, payment gateways)
live in 6amMart's own admin panel, not `.env`. **See:** troubleshooting.md

**Can I rename a project?**
**Projects → rename…** changes only the label in the panel. The shop name customers see
is changed in 6amMart's admin. A move between servers goes by the short name, which
cannot be changed. **See:** project-types.md

## Data, backups and test copies

**What does a backup contain?**
Every project's database, uploaded files and settings file. Not the code; that comes
back from git or the zip. **See:** backups-and-restore.md

**How do I know backups work?**
Every week the panel loads the newest backup into a throwaway database and counts what
is inside. The result is on **Backups** and **Server → Health**.
**See:** backups-and-restore.md

**Can I see the backup password?**
Yes: **Backups → Show the backup password** (logged), or
`sudo sixpanel backup password` (prints it in plain text). Save it off the server
before any uninstall. **See:** backups-and-restore.md

**Is a restore reversible?**
No. It writes over the live database and files. Take `sudo sixpanel backup run full`
first. **See:** backups-and-restore.md

**Can I test changes on a copy?**
Yes, with staging sites and test copies. A staging site stays on the server it was made
on; it is not moved or transferred. **See:** staging-and-test-copies.md

**How do I import a database dump?**
`sudo sixpanel db import <file.sql[.gz]>` replaces everything in that database; dump
first with `sudo sixpanel db dump -o /root/before.sql.gz`. For 6amMart run
`sudo sixpanel db migrate` and then `sudo sixpanel cache clear`. **See:** databases.md

## Moving sites

**How do I move a shop here from aaPanel, cPanel or another server?**
With SSH to the old server: the transfer wizard on **Deploys**. With files only:
**Deploys → Put 6amMart on this project → A project that already runs somewhere**.
**See:** migrate-from-other-panel.md, 6ammart.md

**Can SixPanel import a cPanel backup?**
Yes: **Migration → Import from cPanel** takes a full account backup and makes each
website, database, mailbox, forwarder and cron job, then checks each against the
backup. It does not import a 6amMart shop. **See:** migrate-from-other-panel.md

**How do I move to a new SixPanel server?**
**Migration → Servers** to link it, then **One project**, **Bring here** or
**Everything**. The old copy is parked, not deleted. **See:** migrate-from-other-panel.md

**How long is a shop offline during a move between servers?**
From the pause until DNS points at the new server. The pause itself is a few minutes
for an ordinary shop and under a minute for a website. **See:** migrate-from-other-panel.md

**Does my main project move with One project?**
No. Move it with a backup restore instead. **See:** backups-and-restore.md

**Can I hand a website to a client account?**
Yes: **Transfer website** on the website's **Settings**, or
`sudo sixpanel site <slug> transfer --to <account>`. A 6amMart project is never
transferred. **See:** accounts-and-resellers.md

## Email

**Can the server host mailboxes?**
Yes, with SixPanel Email from the **Email** page. Many providers block outbound port 25
(Google Cloud always, AWS until asked); use a relay then.
**See:** email.md

**Why do my shop's emails not send?**
The queue worker sends them: `sudo sixpanel logs queue -n 100`, then
`sudo sixpanel service restart queue`. The shop's mail settings are in 6amMart's admin.
**See:** email.md, troubleshooting.md

## Security

**Which ports must be open?**
22 (SSH), 80 and 443 (sites) and the panel port. `sudo sixpanel server firewall` prints
the exact list. **See:** security-firewall-ssh.md

**What if the Cloudflare-only setting locks out everyone?**
`sudo sixpanel origin-lock status`, then `sudo sixpanel origin-lock off`. It can only be
switched on in the panel. **See:** security-firewall-ssh.md, cloudflare-and-dns.md

**Can I edit server configuration in the Files tab?**
No, on purpose. The file manager is fenced to one project's code. Use SSH for
server files. **See:** security-firewall-ssh.md

## AI, CLI and API

**Is there an AI assistant?**
Yes, Tia, in the panel (also on Telegram and WhatsApp). She shows checks and asks for a
yes before changes. **See:** ai-assistant-mcp-ai-coding.md

**Can an AI agent work on one project without root?**
Yes, when **Let an agent work on the server itself** is on, on the project's **AI
agent** page. The project's own account then gets a short `sixpanel` (status, logs,
deploy, restart, jobs, mcp, …). Since SixPanel 1.6.0 they need no Pro; a server on 1.5.8 refuses them without Pro (`whoami` and `help` still answer). **See:** ai-assistant-mcp-ai-coding.md

**Where is every command listed?**
`sixpanel help`, `sixpanel cheatsheet`, `man sixpanel`. **See:** cli-reference.md

**Is there an HTTP API?**
Yes, for example `GET /api/migrations` and the website transfer endpoints.
**See:** api-reference.md

## Updates

**How do I update SixPanel?**
**Settings → Updates**, or `sudo sixpanel server update`. `sudo sixpanel server os-update`
updates the operating system. `sudo sixpanel deploy` updates the 6amMart code.
**See:** updates-and-server-maintenance.md

**Does an update touch my data or code?**
No. It replaces SixPanel's own code and configuration only. **See:** updates-and-server-maintenance.md

**Can I undo a SixPanel update?**
There is no undo button. A version that does not start is replaced automatically by the
previous one; otherwise the way back is a backup. **See:** updates-and-server-maintenance.md

## Support

**How do I get support?**
Run `sudo sixpanel support-bundle` and email the file with one sentence to
**support@allsweb.com**, or send a problem report: the flag button in the panel, or
`sudo sixpanel report "…"` (works with the panel down). Show the user
`sudo sixpanel report "…" --preview` before sending. **See:** troubleshooting.md

**Do reports leak secrets?**
Both mask before anything leaves: passwords, keys and tokens read `****`, the panel's
secret path is hidden, and the report also shortens emails and IPs. The support bundle
masks logs by pattern, so have the user read it if in doubt. **See:** troubleshooting.md

**Can I resell SixPanel or install it for clients?**
Ask AllsWeb first. To host clients' websites on one server with their own sign-in and
limits, use accounts and resellers. **See:** accounts-and-resellers.md

## If it fails

If an answer here does not match what the server does, trust the server:
`sudo sixpanel help <command>` and the panel's own **Help** links are the manual of the
release that server runs. Then go to troubleshooting.md.

## Ask the user first

Any answer that leads to a change (password reset, port change, restore, import, DNS,
transfer, sending a report) goes through the user before you act. See the **Ask the
user first** section of the named file.

## Limits and facts

- Supported OS: Ubuntu 26.04 LTS, Ubuntu 24.04 LTS, Debian 13.
- Minimum RAM: 1 GB accepted, 2 GB recommended, 2 cores / 4 GB comfortable.
- 6amMart: 4.0 and newer.
- Support address: support@allsweb.com.
