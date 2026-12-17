# Migrate a site to SixPanel

## When to use this

Use this file when the user wants a site that already runs somewhere else to run on a
SixPanel server, or wants to move something between SixPanel servers or accounts.
Pick the path first. Each path is a different tool in the panel:

| Where the site is now | What you have | Path | Section |
|---|---|---|---|
| A 6amMart shop on aaPanel, cPanel or any Linux server | SSH access to the old server | **Deploys** → **Start the transfer wizard** | A |
| A 6amMart shop anywhere | Only files: code zip, `.sql`/`.sql.gz` dump, uploads zip | **Deploys → Put 6amMart on this project → A project that already runs somewhere** | B |
| A 6amMart shop anywhere | Only a dump and an uploads folder, and you work over SSH | Hand import with `sixpanel db import` | C |
| A cPanel account (websites, databases, mailboxes, cron) | A cPanel full account backup `.tar.gz` | **Migration → Import from cPanel** | D |
| Another SixPanel server | Both servers reachable over SSH | **Migration** (Servers / One project / Bring here / Everything) | E |
| Same SixPanel server, another account (reseller or user) | Owner or reseller login | **Transfer website** on the website's **Settings** | F |

A cPanel import never brings a 6amMart shop: it names the shop and leaves it. Use path A
or B for the shop.

For a website that is not 6amMart and does not come from a cPanel backup or another
SixPanel server (for example a WordPress site on aaPanel), the manual has no import
wizard. Create the website on SixPanel, put its files in place and import its database on
the website's **Database** page. Tell the user this is a manual move and confirm each
step with them.

## Before you start

- Find out which machine runs what: the old host, the new SixPanel server, and the
  domain's DNS provider (or whether Cloudflare is connected to the panel).
- SixPanel must be installed on the new server (see install.md), except for a
  **Migration → Everything** move, which installs SixPanel on an empty server itself.
- For a 6amMart move (paths A, B, C): create the project and save its domain first
  (see domains-and-https.md). Path A also needs the 6amMart code already installed in
  that project (see 6ammart.md); the transfer moves the data into that install.
- Pick a quiet hour. Orders placed on the old server after its database is copied do
  not follow. Path A: put the old site in maintenance mode, or run it at the quietest
  hour.
- Take a backup of anything on the new server that the move will replace:
  `sudo sixpanel backup run full`.
- Lower the domain's DNS TTL to 300 seconds about an hour before the cutover, if the
  user's DNS provider allows it.
- 6amMart releases older than 4.0 are refused. Update the shop on the old server with
  6amtech's own update package first.

## Steps

### A. 6amMart shop, SSH access to the old server

1. Find the Laravel root on the old server (the folder with `artisan` and `.env`).
   Typical places: aaPanel `/www/wwwroot/<site-name>/` (sometimes an `admin/` inside it),
   cPanel `/home/<user>/public_html/` or `/home/<user>/<subdomain-folder>/`, a plain
   server often `/var/www/<something>/`. To search, on the old server:
   ```bash
   find / -maxdepth 4 -name artisan 2>/dev/null
   ```
   **Verify:** the folder holds `artisan` with a `.env` beside it.
2. On the new panel open **Deploys**, open the section for moving a project from another
   server, and start the wizard.
3. Fill the **old server** step: **Old server address**, **SSH port** (usually `22`),
   **SSH user** (`root`, or the aaPanel/cPanel account user), **SSH password** or **SSH
   private key (instead of the password)**, and **6amMart folder on the old server** (full path,
   starting with `/`). Ask the user for the password or key; never print it back.
   A pasted key is used for this job only and deleted when it ends.
4. On the review step, read what will be copied, tick the box that says the data on this
   server will be replaced, and start the transfer.
   **Verify:** the live log runs through: SSH test, read old `.env`, write it here with
   this server's database/cache/domain values on top, copy uploads (owned by the
   project's own Linux user), copy and load the database, apply database changes and
   rebuild caches, start PHP, web server, queue worker and scheduler, delete the
   temporary key and database file. The log ends by saying the site runs at the domain.
5. Running it again is safe: it re-copies the files and reloads the database. Do this
   if the old shop took orders during the move.

What is copied: the important `.env` values (licence, mail, payment keys, `APP_KEY`),
uploaded files, the database. Not copied: the code (installed fresh from git or zip).
The old server is only read from.

### B. 6amMart shop, files only

1. Make sure the **6amMart addon** is active on this server (see 6ammart.md).
2. Open **Deploys** → **Put 6amMart on this project** → **A project that already runs
   somewhere**.
3. Choose **Upload the CodeCanyon zip**. A zip of the 6amMart folder from the old
   server is usually best: it already carries `.env` and the images.
   **Verify:** the panel reports the version it read from the code, for example
   "This is 6amMart 4.1." and "It is a project that has already been running."
4. Upload only what the next screen lists as missing: the `.env` (only when the zip
   carried the example file), the database export (`.sql` or `.sql.gz`), and a zip of
   everything inside `storage/app/public`.
5. Press **Set it up**.
   **Verify:** the named steps finish, ending with the address the shop is live on. The
   old admin password still works; the panel creates no admin account on this path.

The project's database must be empty. A project that already holds data is refused
("refusing to import: database … already holds N tables"). Use a new project.

### C. 6amMart shop, hand import over SSH

Use only when A and B are not possible. Do all four steps, in this order.

1. Back up the current database first: `sudo sixpanel db dump -o /root/before.sql.gz`.
2. Import the dump. It replaces every table, asks the user to type the database name
   (`--yes` alone does not skip that, and an agent never works around it: if there is no terminal, hand the command to the user):
   ```bash
   sudo sixpanel db import /root/your-dump.sql.gz
   ```
3. Run the database changes. Skipping this gives a **500** on every page naming a
   missing table:
   ```bash
   sudo sixpanel db migrate
   ```
4. Unpack the uploads into `/var/www/admin/storage/app/public/` and give them to the
   project's own user:
   ```bash
   sudo chown -R six-default:six-default /var/www/admin/storage/app/public
   ```
   For a project other than the first: `/var/www/<slug>/admin/storage/app/public` and
   user `six-<slug>`.
5. Clear the caches:
   ```bash
   sudo sixpanel cache clear
   ```
   **Verify:** `sudo sixpanel doctor` shows green ticks, except lines about things not
   set up yet (backups, SSL).

Add `--project <slug>` to each `sixpanel` command when the server has several projects.

### D. Import a cPanel account backup

Only the server's owner login can import.

1. On the old host make a full account backup with the home directory included:
   **cPanel → Backup → Download a Full Account Backup** (destination *Home Directory*;
   file `backup-<date>_<user>.tar.gz`), or **WHM → Backup** / **Transfer Tool → Package
   Account** (file `cpmove-<user>.tar.gz`). `.tar.gz` or `.tgz` is accepted.
2. Bring it to the new server. Either upload on **Migration → Import from cPanel** with
   **Upload and read it**, or for a very big file copy it over SSH:
   ```bash
   sudo install -d -o root -g root -m 0700 /var/tmp/sixpanel-imports
   scp backup-*.tar.gz root@<this server>:/var/tmp/sixpanel-imports/
   ```
   then pick it under **Or use a file on this server** and press **Read it**.
3. Read the plan. Reading changes nothing. It lists websites (WordPress or plain PHP),
   databases, mailboxes and forwarders, cron jobs, and **Not imported, and why**.
   A website whose address is already used here cannot be ticked.
4. Untick what the user does not want, decide **Bring the mail too** (needs SixPanel
   Email installed), press **Import**.
   **Verify:** under **Imports**, each website and the mail have a card with each check
   (files, rows per table, cron jobs, home page answer) showing the backup's number and
   this server's. A row in red names what differed. **Download the report** and
   **Download the log** are on the card.
5. DNS is not changed. When a domain points here, its website gets HTTPS by itself
   within a few minutes. Point the mail records (MX, SPF, DKIM) as the **Email** page shows for
   that domain (see email.md).

Left behind by design: a 6amMart shop, DES-format mailbox passwords (set a new one on
**Email**), forwarders to a program, `:fail:` lines, the catch-all, `@reboot` jobs,
WordPress's `wp-cron.php` job (SixPanel already runs it every 5 minutes), links out of a
website's folder, cron jobs running files outside every website folder, mail for
domains that are already mail domains here.

### E. Move between two SixPanel servers

1. On the sending server open **Migration → Servers → Link a server**: address, SSH
   user (`ubuntu` works, SixPanel elevates), SSH port, password or private key, and a
   recognisable name. Press **Link it**.
   **Verify:** the card says reachable with SixPanel installed (needed for One project
   and Bring here), or reachable without SixPanel (fine for Everything).
2. Choose the scope:
   - **One project**: choose the project and the server, read the confirmation, press
     **Move it**.
   - **Bring here** (run on the receiving server): choose the server under **From**,
     press **Show what it has**, choose, press **Bring it here**, confirm with the
     two-factor code (or admin password). Both servers need a SixPanel new enough for
     it; an older sender is refused ("is running an older SixPanel …").
   - **Everything**: pick the linked server and press **Move everything**.
3. Watch the move. A shop: readiness check, safety backup here, project created there,
   app and uploads sent while still serving, pause here, changes and database sent,
   both copies compared (rows per table, file fingerprints), app brought up and asked
   whether it answers, this copy **parked**. A website: same order, about a minute, no
   safety backup (the parked copy is the way back).
   **Verify:** the card under **Recent moves** reads **Verified** (or **Verified, with
   notes**; read the notes). **Not verified** means a check failed or could not be read.
4. Do the DNS cutover (below). Until then the moved project's address shows an error
   page. Be ready to point DNS as soon as the line says **moved**.
5. After an **Everything** move, the new panel's address, username and first password
   are under **Migration → Servers** (or **Everything**) → **Panel sign-in**. Sign in,
   set a password, then press **Forget it**.
6. Turn SSH access for the project back on, on its **Terminal** page on the new server,
   if the user used it. A move never carries SSH access.

Does not move: the server's main project (move it with a backup restore, see
backups-and-restore.md), staging sites, Create with AI websites, websites with nothing
live yet, already parked copies, and MongoDB or SQL Server databases (export on
**Database**, create the website and database there, import).

### F. Transfer a website between accounts on one server

1. Open the website → **Settings** → **Owner** card → **Transfer website**, pick the
   account (or **Take back** on the **Accounts** page).
2. Read the checks (✓, ✗, !): package room, domain names, staging sites (delete first),
   running job, suspended account.
3. Decide **Close the previous owner's access** (untick only when both accounts are the
   same customer) and the repository token option.
4. Type the website's short name and press **Transfer**.
   **Verify:** the dialog ticks each step and says how it ended; the **Owner** card
   names the new owner.

Over SSH as root:
```bash
sudo sixpanel site <slug> transfer --to <account-username|owner>
```
Flags: `--accept` (accept warnings), `--keep-access` (close nothing),
`--remove-repo-token` / `--keep-repo-token`, `--yes` (no terminal). A 6amMart project,
Docker app, reverse proxy and Create with AI website are never transferred.
See accounts-and-resellers.md.

## DNS cutover, in order

SixPanel never changes DNS on any of these paths. The cutover is always a separate,
deliberate step. Do it in this order:

1. **Test before switching.** The site already answers on the new server. Have the user
   add one line to their own computer's `hosts` file: `<new server IP>  <domain>` (and a
   `www` line if needed). The IP is on **Domain & SSL** as **This server’s IP address**. Mac/Linux: `sudo nano /etc/hosts`. Windows: Notepad run as
   administrator, open `C:\Windows\System32\drivers\etc\hosts`.
   **Verify:** `ping <domain>` prints the new IP. In a private browser window, log in to
   the shop admin, open an order, check that images load. A certificate warning is
   expected at this stage.
2. **Remove the hosts line** when the test is done. Leaving it hides whether the real
   switch worked.
3. **Switch the A record** at the DNS provider to the new server's IP. If Cloudflare is
   connected to the panel, the panel can create the record (proxied).
4. **Get the certificate** if it was not issued yet: **Domain & SSL** → **Get free SSL**.
   A project moved between SixPanel servers arrives with its certificate and gets its
   own after the domain points there.
5. **Check health:** **Server → Health** all green, queue worker and scheduler running,
   or `sudo sixpanel doctor`.
6. **Back up on the new server:** **Backups** → run a full backup, or
   `sudo sixpanel backup run full`.
7. **Keep the old server** switched off but not deleted for a few days. Delete the
   parked copy and cancel the old host only after the user confirms.

For a shop moved between SixPanel servers, its customer website answers HTTP 500 until
the shop's own address points at the new server. **Health** shows this as a warning
while it waits. Point both addresses.

## Rollback plan

- **Paths A, B, C (into SixPanel from elsewhere):** the old server is untouched (A only
  reads it, B never contacts it). If the new site is wrong, leave DNS where it is, or
  point the A record back to the old server's IP. On the new server, restore the backup
  taken before the move if needed (see backups-and-restore.md).
- **Path D (cPanel):** a website that fails is removed again automatically. To retry
  one, delete that website here and import again. The cPanel host is never contacted.
- **Path E (between SixPanel servers):** the old copy is **parked**, with all its data.
  To go back, press **Start it here again** in the note at the top of the project's
  pages on the old server, then point DNS back. From SSH, for a shop:
  `sudo sixpanel --project <name> service start php`. Two copies then run: keep one and
  delete the other. A failed move starts the project again here by itself.
- **Path F (account transfer):** transfer it back with the same dialog. Passwords that
  were rotated stay rotated.

## If it fails

| Message or symptom | Cause | Fix |
|---|---|---|
| Transfer section missing on **Deploys** | It hides once a working project is installed | Move the shop before installing anything in that project, or use a new project |
| "this project is already installed and running" | The target project has a live site | Only continue with a fresh backup; the user must type the confirmation word |
| "could not read …/.env" | Wrong folder, or the SSH user cannot read it | Re-check with the `find` command in A.1 |
| Images missing | Wrong folder, or uploads live elsewhere | Fix the path and run the transfer again |
| "invalid sshHost" / "remotePath must be an absolute path" | Bad address or path shape | The path must start with `/` |
| Odd login/session after the move | Old sessions | Clear the browser's cookies for the domain |
| "refusing to import: database … already holds N tables" | Target project has data | Use a new project |
| "… is 6amMart 3.8, and SixPanel supports 4.0 and newer" | Old release | Update on the old server first |
| "the import reported success but the database is still empty" | Wrong or empty export | Export the right database again |
| 500 naming a missing table after hand import | `db migrate` skipped | `sudo sixpanel db migrate` |
| App fails when writing logs/uploads | Wrong file owner | `chown` to the project user (C.4) |
| "this is not a cPanel account backup" | Home-only or databases-only backup | Make a full account backup |
| "keeps the home folder as homedir.tar" | cPanel older than 102 | Make it again, or repack with a `homedir` folder |
| "SixPanel Email is not installed" | Mail import without Email | Install Email, or untick **Bring the mail too** |
| A website reads NOT VERIFIED | A check differed | Open its card, fix the red row, delete that website, import again |
| "SixPanel is not installed there" | One project move to a bare server | Install SixPanel there, link again (Everything installs it) |
| "has N GB free and this move needs about M GB" | Target too full | Free space there |
| "is running an older SixPanel …" | Target too old | `sudo sixpanel server update` on the target |
| "already has a project called …" | Name taken there | Delete it there with its database, files and certificates, or stop if it is the same project |
| "Something wrote to this project's database after it was copied" | phpMyAdmin tab, script, other app | Close it, start the move again |
| "the copy does not match the original" | Real difference | Run again; if repeated, send a problem report with the move's log |

Every failed move leaves the project live on the old server and removes what was
half-built on the other. Read the move's log first: **Download the log** on the card,
or `GET /api/migrations/<id>/log` (see api-reference.md).

## Ask the user first

- Before any step that **replaces data** on the new server: the transfer wizard
  confirmation, `sixpanel db import`, a confirmation word over a live project.
- Before entering SSH passwords or private keys for the old server. Ask the user to
  paste them into the panel themselves when possible.
- Before starting a SixPanel-to-SixPanel move: the project is offline from the pause
  until DNS points at the new server. Agree a quiet hour.
- Before changing DNS records or the `hosts` file.
- Before deleting the old copy, the parked copy, or cancelling the old host.
- Before **Start it here again**, which makes two live copies.
- Before closing or keeping the previous owner's access in an account transfer.

## Limits and facts

- DNS is never changed by any migration path.
- Transfer wizard (A): the old server is only read from; running it twice is safe.
- Upload path (B): needs the 6amMart addon, an empty project database, 6amMart 4.0+.
- Hand import (C): project PHP runs as `six-default` (first project) or `six-<slug>`,
  never `www-data` or `root`.
- cPanel import (D): owner login only; files are staged twice, so the disk needs room for that; a dump naming over 100,000 tables is refused; the
  backup's table of contents over 256 MB is refused; databases import as the website's
  own database user; the unpacked backup is deleted when the import ends.
- Move between servers (E): a website move gives up after the other
  server is silent for some minutes, a shop waits up to an hour.
- Bring here (E): the key it hands out works for one item, only the move steps, only
  from that server's address, and closes 30 minutes after the move ends. It uses an
  SSH account named `sixpanel-link` (keys only).
- Move logs: the newest 50 migrations are kept, plus every running or still-parked one.
  Secrets are masked. Only the owner login can read them.
- Deleted projects keep their short name for seven days.
- Times: when the two databases run on different time zones, the move carries what each
  stored time reads on the old server.
