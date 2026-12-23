# Accounts, packages and resellers

## When to use this

- The user wants to sell hosting on their server or give each customer their own sign-in with limits (like WHM/cPanel).
- Make or change **packages** (limits), **resellers** (sell to their own customers) or **users** (one customer and their websites).
- Hand a website to an account, take it back, or move it between accounts (`sixpanel site <slug> transfer`).
- Suspend, unsuspend or delete an account; require two-factor; read usage and bandwidth.
- Hand a 6amMart shop to a reseller or a user, or let accounts make their own.

## Before you start

- **SixPanel Pro+** is needed to make new accounts (Pro+ = SixPanel Pro plus accounts). When Pro+ ends, existing accounts keep working; only making new ones stops.
- Work happens on the **Accounts** page (in the menu after AI), as the owner. Tia can do most of it with an approval card for each change. An MCP connection limited to some projects does not get accounts at all.
- Billing systems: provisioning and usage go through the SixPanel API. See `api-reference.md`; do not guess endpoints here.
- **Passwords:** you never set or read an account's password for the user. Use **Send a link to choose its own password** (default) or let the panel generate one, which the user copies from the screen. Never put a password in chat or on a command line.

Ask the user:
1. Reseller or user? Username (3–32 lowercase letters, digits, dot, dash, underscore)? Email address?
2. Which package, or what limits for a new one?
3. For a user: which reseller it belongs to (or the owner)?
4. For transfers: which website (short name) and to whom?

Two levels only: owner → reseller → user. A reseller cannot sit under another reseller.

### What an account sees and can do

An account's menu is **Projects**, **Email**, **Accounts**. It never sees Home, DNS, Server, Backups, Activity, Security, AI, Migration, Addons, Settings, the owner's websites, the owner's 6amMart shops (unless handed over), or other accounts.

It can: make websites (static, Node.js, PHP, WordPress, Python, Java) within its package; everything on its websites' pages (deploys, domains and HTTPS, environment, logs, scheduled tasks, files, Redis if its package allows, backups of its website, WordPress, web rules, PHP/Node.js version among installed ones); databases; FTP users; Caching page and **Purge cache**; mailboxes and forwarders on its websites' mail domains; turn PHP mail()/sendmail **off**; its own password and two-factor.

It cannot: a website's terminal and SSH users, staging sites, the AI agent, Apache, Vhost page, moving a website to another server, PHP extensions/server PHP settings, Docker apps, reverse proxies, Create with AI websites. Adding a mail domain, the mail server's settings and the FTP server's settings stay with the owner. Domains: only under a domain no other website on the server uses, never under the panel's domain, the owner's shops' domains, or SixPanel Email names; its websites never use the owner's Cloudflare accounts (HTTPS over HTTP, DNS made where its domain is managed).

## Steps

### 1. Make a package

1. **Accounts** → **Packages** → **New package**.
2. Name; for users or for resellers; fill limits (empty = unlimited):

| Limit | Meaning |
|---|---|
| Websites, Databases, Mailboxes, FTP users | how many it may make |
| Disk space | soft quota; over it, no new website or database; nothing stopped or deleted. Mail is not counted, so each mailbox is capped at the disk space |
| Monthly bandwidth | per calendar month (UTC); suspends only if **Suspend an account over its monthly bandwidth** is ticked |
| CPU | 100 = one core, 250 = two and a half |
| Memory | combined; slowed first at nine tenths |
| Disk I/O | MB/s, reads and writes |
| Processes | processes and threads |
| PHP workers | concurrent PHP requests |
| User accounts | (reseller packages) how many users it may make |

3. **May hold 6amMart projects** (off by default; on reseller packages and the owner's user packages): the account may hold 6amMart shops and make its own. **6amMart projects** beside it is how many (1 is filled in when ticked; empty = as many as Websites allows; each shop is also one website and one database). A reseller sets that number on its users' packages (0 stops them making one), never above its own.
4. **Save**.

**Verify:** the package is listed. Changing a package applies to every account on it at once (a running app moves into its new limits with one restart). A package in use cannot be deleted.

Counting rules: whatever is made on an account's website counts against its package, whoever makes it (account, owner, Tia, token). A reseller's package counts the reseller **and** all its users together; reseller-made packages can each be at most its own numbers (overselling is allowed; the real total is enforced).

### 2. Make an account

1. **Accounts** → **New account** (a reseller sees **New user**).
2. **User** or **Reseller**, **username**, **package**; for a user, optionally its reseller.
3. Password: **Send a link to choose its own password** (default; emailed through **Settings → Alerts** mail settings, otherwise the panel shows the link with Copy) or **Set a password now** (typed by the user or generated; 8 characters to 72 bytes; shown once).
4. **Make the account**.

**Verify:** the account is in the list with status Active; its **Activity** tab shows the creation. The account signs in on the normal panel login page.

Password link: works once, for 24 hours; stored only as a hash; dies when a newer link is made, a password is set another way, or a user moves to another reseller. Resend: the account → **Security** → **Email a link to set a password** (or **Make a link to set a password**).

### 3. Require two-factor

- All accounts: **Accounts → Sign-in safety for accounts → Require two-factor for every reseller and user account** (says how many have none yet, asks first).
- One account: the account → **Security** → **Require two-factor for this account**.

An account without 2FA then signs in and sees only **Set up two-factor sign-in first**. The owner's **Log in as** is never held.

Accounts confirm risky actions (new FTP user, new FTP password, switching an FTP user on) with their own password or code, never the owner's. A **Log in as** session cannot confirm; such actions are refused there.

### 4. Find, open and manage an account

- List: **Search** (username, name, email), filters **Type**, **Status** (Active, Suspended, Being deleted), **Reseller**, **Package**, **Sort by**. **Clear the filters** resets.
- **Open** → header with **Log in as**, **Suspend**/**Unsuspend**, **Delete account**; tabs **Overview**, **Websites**, **Usage and limits** (**Measure the disk again**, **Apply limits now**), **Activity**, **Security** (**Set password** signs every session out), **Package** (**Change its package**, applied at once by a job).
- Overview (owner only): **Change its reseller**, **Make it a reseller**, **Make it a user**.
- Bulk: tick accounts → **Suspend**, **Unsuspend**, **Change package**, **Move to a reseller**, **Delete** (type **DELETE** with the number). Each account gets its own result line.
- **Log in as**: the account's own view for up to two hours; **Back to my own account** returns. Logged on the Activity page at both ends.

### 5. Transfer a website between owner and accounts

Directions: owner → account, account → owner, account → account (resellers only within their own accounts; users transfer nothing). Docker apps, reverse proxies and Create with AI websites stay with the owner. 6amMart shops use step 7 instead.

Panel:
1. The website → **Settings** → **Owner** card → **Transfer website** (or the account's **Websites** tab → **Hand a website to this account** / **Transfer** / **Take back**).
2. Pick the receiver. Read the checks (✓ / ✗ / !): package room for website, databases, mailboxes, FTP users and disk (`used → after of limit`); domain names under a domain another website uses (refused for a reseller, a warning the owner may accept); staging sites; a running job; a suspended account.
3. Read what is closed for the losing account (unless **Close the previous owner's access** is unticked, only when both sides are the same customer): FTP/SFTP users switched off with a new password; database and Redis passwords changed and handed to the app; new deploy webhook secret; MCP tokens limited to the website revoked; SSH keys removed; on WordPress the admin password is reset and salts shuffled (everyone signs in again).
4. Repository: stays connected; tick **Remove the saved repository token** if the new owner should connect their own.
5. Type the website's short name → **Transfer**. The website keeps serving.

CLI (root), same checks and the same confirmation:
```bash
sudo sixpanel site <slug> transfer --to <username>
sudo sixpanel site <slug> transfer --to owner
```
Options: `--keep-access` (same customer: close nothing), `--accept` (accept the warnings marked !), `--remove-repo-token` / `--keep-repo-token`, `--yes` (no terminal: the short name on the line confirms). `sudo sixpanel site <slug> transfer --finish` runs the steps of a transfer that did not finish again (the **Owner** card's **Finish it**). See `sudo sixpanel help site`.

**Verify:** the account's **Websites** tab lists the website; `sudo sixpanel site <slug>` shows it serving; the **Owner** card shows the new owner. If a step stopped, the **Owner** card offers **Finish it**.

Note: PostgreSQL, MongoDB and SQL Server password changes are one-step, so new connections can be refused for a few seconds while the app moves; MariaDB and Redis accept both passwords during the move.

### 6. Suspend and unsuspend

**Suspend** (account header, or bulk):
- the account cannot sign in; its sessions end;
- its websites show "This website is suspended"; no app, scheduled task or deploy starts; HTTPS keeps renewing;
- its running Node.js, Python and Java apps stop;
- SSH, SFTP and FTP sign-ins stop (keys and FTP users kept);
- a 6amMart shop it holds stops the same way (admin, customer website, queue worker, scheduler, Reverb) and shows the suspended page.

**Unsuspend** restarts exactly what the suspension stopped. Suspending a reseller suspends its users; when the owner suspends a reseller's user, the reseller cannot lift it.

**Verify:** the account's status reads Suspended; a website of it shows the suspended page.

### 7. 6amMart shops in an account

Who may have one: a reseller by its own package's switch, a reseller's user by its reseller's package, one of the owner's own users by its own package.

**The account makes its own:** with the switch, while the **6amMart for SixPanel** addon is active and licensed on the server, the account's **Projects** → **Create a new project** offers **6amMart** (an account with no project yet sees the kind tiles straight away; the tile is absent otherwise, and when its **6amMart projects** is 0). It installs the shop with its own 6amMart purchase code (one CodeCanyon purchase per shop); the owner's addon licence covers every shop on the server. One create at a time per account; a full package refuses with the limit's sentence. Owner-only install steps (the owner's Cloudflare DNS, a move over SSH) are refused: the account points its domain at the server where its DNS is. The wizard's **Point the name at this server** step checks where it points, and **HTTPS for the admin panel** follows once it points here (at once, or with **Check DNS and get HTTPS**; also on the shop's **Domains** page).

**Or the owner hands one over:**

1. Install the shop yourself (a shop the owner made is handed over installed).
2. **Accounts** → the account → **Projects** → **Hand a project to this account** → pick the shop → **Hand over**. A reseller may hand a shop on to its users (one it made also before it is installed). **Take back** returns it.

**Verify:** the account's **Projects** tab lists the shop beside its websites, with its kind (6amMart), address and **Take back**; the account's own Accounts page lists it too, under **Projects** (a reseller's lists its own and its users' projects); the shop's admin answers on `https://`.

What the account has on a shop: Overview, Deploys, Domains and HTTPS, Database, Logs, the app settings to read, Web rules to read, Advanced → Scheduled tasks and Services. On a shop it **made itself** also Advanced → **Files**, the app settings' values and changes, and **delete** (always the 7-day soft delete with DNS left alone; the owner restores it from **Recently deleted**). A shop the owner made and handed over is deleted only by the owner.

Warn the user before handing over a shop the owner made: the account runs the shop's code, so its deploys and scheduled tasks can read the shop's `.env` (database password, app key) and the owner's 6amMart purchase code (a shop an account made carries that account's own). A hand-over gives the deploy webhook a new secret (paste it again under **Deploys → Automatic deploys**) but does not change the database password. After taking a shop back from an untrusted account, change the shop's database password (MariaDB and the shop's `.env`, then rebuild its config cache) yourself.

A shop counts as one website, one database and one of **6amMart projects**, and its disk and traffic count like a website's; its workers, builds and composer/artisan runs live in the account's CPU, memory and process limits. Its Redis and database memory are in no package: about 2 GB RAM per busy shop.

### 8. Delete an account

**Delete account** → choose what happens to its websites, read **What happens**, type the username.
- **Keep them and move them** (default): each website goes to its reseller or the owner, same as a transfer (the deleted account's ways in are closed).
- **Delete them too, after a backup**: a full backup is taken and checked first; the account is held (suspended) for **7 days**; on day seven a fresh checked backup, then deletion. An unverifiable backup deletes nothing. While held: **Restore** (not Unsuspend) puts it back; **Delete now** deletes after a fresh checked backup. Those backups are kept 7 days from their check, regardless of retention.
- A reseller with users also asks: **Move them to another reseller**, **Make them your own users**, or **Delete them too**.
- 6amMart shops are never deleted with an account; they come back to the owner.

**Verify:** the account disappears from the list (or shows the held state with its day); the **Activity** page records the delete.

## Usage and bandwidth

**Usage** card on the Accounts page, per month: bandwidth, requests, CPU time, peak memory, AI tokens (what AI Coding used before it was removed, by model). **Download CSV** gives the same rows a billing system reads through the API.
- Bandwidth/requests: from each website's visit log every 10 minutes; year-cached static files are not logged.
- CPU/memory: only for accounts whose package sets a CPU, memory, disk I/O or process limit (otherwise "—").
- AI tokens: counted, not priced.

Over **Monthly bandwidth**: marked **Over its limit**, written to Activity once a month, `usage.over_limit` webhook sent once, and suspended only if the package ticks **Suspend an account over its monthly bandwidth**. The panel lifts that suspension on the first tick of the next month or once no longer over.

## If it fails

- **Account cannot make a website or database** → over disk space or a count limit; the refusal names the limit → raise the package or clean up; **Usage and limits → Measure the disk again**.
- **Password link expired or used** → **Email a link to set a password** / **Make a link to set a password** again.
- **Link not emailed** → no email on the account or no mail settings (**Settings → Alerts**); copy the link the panel shows.
- **Account sees only "Set up two-factor sign-in first"** → two-factor is required; it must enrol, or the owner turns the requirement off.
- **New FTP user refused during Log in as** → a Log in as session cannot confirm; **Back to my own account** and do it on the website's page.
- **Transfer stops on ✗** → no room in the receiving package, a running job, or a refused domain name; fix the cause, retry. A half-done transfer: **Owner** card → **Finish it**.
- **Package cannot be deleted** → accounts still use it; give them another package first.
- **App over limits after a package change** → **Apply limits now** restarts it inside the account's slice.
- **CPU/disk I/O limits do not affect PHP** → by design; PHP websites are held by PHP workers and memory only.

## Ask the user first

- Making an account (Pro+ use) and choosing who receives the password link.
- Changing a package (applies to every account on it at once).
- Any transfer, especially unticking **Close the previous owner's access** or accepting warnings (`--accept`).
- Suspend, unsuspend, bulk actions, change of reseller, make reseller/user (sessions end).
- Delete account, **Delete now**, and the choice for its websites and users.
- Handing a 6amMart shop the owner made to an account (it can read the shop's secrets and the owner's purchase code).
- Ticking **May hold 6amMart projects** on a package (its accounts can then make shops, about 2 GB RAM each).
- Requiring two-factor for all accounts.
- **Log in as** (acts as the customer; recorded).

## Limits and facts

- Plan: SixPanel Pro+ to make new accounts.
- Two levels: owner → reseller → user.
- Username 3–32 characters; password 8 characters to 72 bytes; password link once, 24 hours.
- Log in as: up to two hours, memory-only (ends on panel restart).
- Delete with backup: held 7 days; delete backups kept 7 days after their check.
- Accounts with CPU/memory/I/O/process limits run in a systemd slice `sixpanel-acct-<id>.slice` (a reseller's user's inside the reseller's). PHP websites get the account's PHP workers and memory, not CPU or I/O limits. The owner's own websites are never limited.
- Usage metering every 10 minutes; months in UTC.
- CLI (root): `sudo sixpanel account list|show|delete|restore|move|suspend|unsuspend …` (each change shown first, done with `--yes`; see `cli-reference.md`) and `sudo sixpanel site <slug> transfer …`. Making accounts and packages is the panel, Tia, or the API (`api-reference.md`).
