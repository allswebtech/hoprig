# 6amMart on SixPanel

## When to use this

- Install 6amMart (the CodeCanyon multi-vendor Laravel script) on a SixPanel server, from the zip
  or from a private git repository.
- Put the React customer website (storefront) on its own domain.
- Turn on or move live order updates (websockets, the `reverb` service).
- Run a second or third shop on the same server; rename a project.
- Update the shop's code (new CodeCanyon release or your own changes), roll back, read deploy
  history.
- Run database, artisan and cache commands; read logs; fix a failed install or deploy.
- Move a shop that runs elsewhere onto SixPanel from files.

A 6amMart shop's setup lives on its own panel pages. A `sixpanel.json` in a shop's code is
reported in the update log and nothing of it is applied (see `sixpanel-json.md` for other kinds).

SixPanel supports **6amMart 4.0 and newer**. A 3.x codebase is refused before anything changes.

## Before you start

You need:

- The **6amMart addon** (paid, "6amMart for SixPanel") active on the server: **Addons** page. A
  server that ran SixPanel before addons has it included ("Included with this server"). Without
  it, **Create new project** offers no 6amMart type and installs answer "6amMart is an addon".
  What never needs it: shops keep serving, backups, restores, certificates, domains, databases,
  files, `.env`, logs, monitoring, **Rollback** and deploy history.
- The admin (Laravel) code: the CodeCanyon zip (the whole download is fine), or a git repository
  whose top level holds `artisan`.
- The shop's web address (one domain; the admin, website and websocket names are derived from it).
- Optionally the React "user website" code (zip or a second repository).

Ask the user:

- Brand-new shop, or one already running elsewhere (and whether they have SSH to the old server)?
- Zip or git? Git gives one-button updates, preview, rollback to any commit and push-to-deploy.
- The admin email (plain English letters only) and that they will type the admin password
  themselves in the panel. Never ask for the password in chat.
- For a paid addon: the user pastes the purchase code on the addon card themselves.

Access:

- **Panel** for install, storefront, domains, live updates, webhooks, addon licence, project
  create/delete (these are panel-only; `sixpanel project create|delete|deploy` only point to the
  panel).
- **SSH + CLI** (`sudo sixpanel …`, root; `sp` is the same tool) for deploys, history, rollback,
  database, artisan, cache, services, logs.
- **Project's own account** (its commands need SixPanel Pro; available when the owner turned on **Let an agent work on the
  server itself** on the project's **AI agent** page): a short `sixpanel` with `status`, `logs`,
  `deploy`, `deploy storefront`, `restart`, `jobs`, `job <id>`, `changes`, `commit`, `sync`, `docs`, `appfile`, `mcp`, `whoami`, `help`. No root,
  no `--project`.

On a server with several projects, add `--project <slug>` to CLI commands. `sudo sixpanel project
list` prints the slugs. A server whose shops were all created as projects has no default project:
a changing command without `--project` changes nothing and lists the projects.

## Names you will see

| Thing | Name |
|---|---|
| Project short id (slug) | 3–20 chars, lower-case letters, digits, hyphens, starts with a letter. **Never changes.** |
| Project name | Panel label only, ≤ 60 chars, rename any time (**Projects** → card → **rename…**) |
| Project Linux user | `six-<short id>` |
| Default project's code | `/var/www/admin` (servers set up before projects had short names) |
| CLI service names (default project) | `db`, `redis`, `nginx`, `panel`, `php`, `queue`, `scheduler`, `reverb`, `react` |
| CLI service names (other projects) | `php-<slug>`, `queue-<slug>`, `scheduler-<slug>`, `reverb-<slug>`, `react-<slug>` |
| systemd units | `sixpanel-queue@<slug>.service`, `sixpanel-schedule@<slug>.timer`, `sixpanel-reverb@<slug>.service`, `sixpanel-react@<slug>.service`, `redis-server@six-<slug>.service`, the database server, the release's PHP-FPM service (one pool per project). `sudo sixpanel service list` names them on the server |
| Shortcuts | `app` = php + queue + scheduler + nginx of the current project; `all` = every service |
| 6amMart admin login | `https://<domain>/login/admin` (not `/admin`, not `/login`) |
| Push webhooks | `https://<domain>/.stack/webhook/admin` and `https://<domain>/.stack/webhook/react` (copy from the panel) |
| Pre-update DB copy | `/opt/sixpanel/data/panel/backups/before-migrations/<project>/<database>-<date>.sql.gz` (root only) |

`APP_NAME` in `.env` is never written by the panel: changing it signs everyone out. The shop's
public name is set in 6amMart's own admin under business settings.

## Steps

### A. Activate the addon (once per server)

1. Ask the user to open **Addons**, find **6amMart** under **Available addons**, paste the
   purchase code (or allsweb.com **Licence code**) into its field, and press **Activate**. Or
   **Upload an addon zip** (the `sixpanel-addon-<name>-<version>` zip from CodeCanyon) and then
   activate on its card.
   **Verify:** the card is under **Installed addons**, marked **Active** (or **Waiting for
   verification**, which also works); **Projects → Create new project** offers **6amMart**.

### B. Create a project (second shop onwards, or a server with none)

1. **Projects** → **Create a new project** → **6amMart** → type the **name** → **Create the
   project**. The dialog shows the derived short id; there is no address question here.
   **Verify:** `sudo sixpanel project list` shows the slug; the job ends on **Continue to install
   the app**.

Plan about 2 GB more RAM and 1–2 more cores per extra busy project. A 2-core / 4 GB server is a
one-project server.

A reseller or a user makes one the same way from its own **Projects** when its package has **May hold
6amMart projects** and room in **6amMart projects** (the tile is absent otherwise); it installs with its own
6amMart purchase code, points its name at the server itself, and the wizard takes HTTPS once it points here. See
`accounts-and-resellers.md` step 7. After resizing a server: **Settings → Auto-tune → Apply tuning**.

### C. Install the admin app

1. Open the project's **Deploys** and press **Put 6amMart on this project** (guided: asks new or
   existing shop, takes the code, asks the address while it uploads) — or **Set it up by hand (advanced)**
   (direct form; needs the domain saved first on **Domain & SSL**).
2. Source:
   - **Upload the CodeCanyon zip**: the "Admin panel new install" zip or the whole download.
   - **From a git repository**: paste the address. `https://…` takes an **access token** if
     private (read-only, this repository only; the user pastes it). `git@…` takes a **deploy key**
     the panel can create (named `sixpanel-<project>-<server address>`); the user adds its public
     half to the repository. **Test connection**, then pick the branch from the list.
3. There is no install-mode choice: the job decides from the code it receives. It works on
   untouched CodeCanyon code and does not need the purchase code.
4. The user fills **Admin email**, **Admin password** (or **Suggest a strong password**, shown
   once) and optionally a **Business name (optional)**, then presses **Start fresh install (download code + prepare the app)**.
   **Verify:**
   - the log ends with the site live; **Deploys** shows the running version;
   - `https://<domain>` opens; `https://<domain>/login/admin` accepts the admin login;
   - `sudo sixpanel service status php queue scheduler` (or `php-<slug>` … for other projects)
     shows them running;
   - **Server → Health** green, including **The app answers requests** (`/api/v1/config`).

A half-installed project (files but no database): **Deploys** → **Finish install**. A failed
install: fix the log's cause and press the same button again (retried in place).

Browser-wizard install (when the panel leaves the install to the vendor's own wizard): let the code land,
open `https://<domain>/install`, complete it (asks the purchase code), then press **Finish setup (after
the web installer is done)** in the panel. Until then, pages other than `/install` may answer 500.

### D. Put the code in git (optional, once)

1. The repository must be **private**. `artisan` at the top level. `.gitignore` with `/vendor` and
   `/node_modules`.
2. First install: HTTPS address + read token pasted once. Later deploys and push-to-deploy need the
   server's own read-only key: **Deploys** → read access card / **Set up automatic deploys** →
   **Create the key** → user adds the public half in GitHub **Settings → Deploy keys** with
   **Allow write access** off → **Check again**.
   **Verify:** the read access card shows **working**; `sudo sixpanel deploy preview` fetches
   without "could not reach the remote".

The admin app and the customer website each get their own key. A staging site on its own branch
needs a key with write access (or a token that may write).

### E. Customer website (React storefront)

1. **Deploys** → **Customer website** section. Source: **From a zip file** (same CodeCanyon release
   as the admin app; a mismatched `NEXT_PUBLIC_SITE_VERSION` is warned) or **From a git
   repository** (a second repository; HTTPS with token, or SSH with the website's own deploy key;
   **Check the connection**). Press the install button.
   The build runs on the server (packages 30 min, build 40 min limits; stretched up to 4× when in
   swap). It is the heaviest job on the machine.
2. **Domain & SSL** → **Customer website** section → **Add an address** → (Cloudflare connected: record
   made, proxied; otherwise an **A record** to the server IP) → **Re-check DNS** until **pointed** →
   **Get free SSL**.
3. The first deploy starts the service. On/off later: **Advanced → Services** → **Customer
   website** card, or `sudo sixpanel service enable react` / `sudo sixpanel service disable react`
   (`disable` is not remembered, and `service start all` starts a disabled service again; use the panel switch to keep it off).
   **Verify:** the storefront opens with a padlock; **Domain & SSL** shows the name **secured**;
   `sudo sixpanel service status react` (or `react-<slug>`) shows running;
   `curl -sI https://<storefront-domain>/ | grep -i x-cache` twice within 10 s → second says `HIT`.

Pages for anonymous visitors are kept 10 seconds (`X-Cache`: `MISS`, `HIT`, `EXPIRED`,
`UPDATING`, `BYPASS`, `PASS`). Admin changes can take up to 10 s to show. A removed page can show
for up to 1 min 40 s to concurrent visitors. **Update** and **Restart** from the panel empty the
kept pages; `sixpanel service restart react` over SSH does not.

### F. Live order updates (websockets)

1. Needs the main domain working with HTTPS. No extra port: it runs over 443.
2. **Advanced → Services** → **Live order updates** card → turn it on. It writes the keys, starts
   the websocket service, publishes the route, and switches live updates on inside 6amMart.
   **Verify:** rows **Set up on this server**, **Websocket server**, **In the 6amMart admin panel**
   green; **Apps connect to** shows the address; `sudo sixpanel service status reverb` (or
   `reverb-<slug>`) running; a test order appears in the admin without reload.
3. Optional own name: on the same tab, the separate websocket domain section → type the name →
   **Configure**. With Cloudflare use one level below the zone, e.g. `ws-shop.example.com`, not
   `ws.shop.example.com`. Cloudflare SSL/TLS mode: **Full (strict)** with a real certificate,
   **Full** if the panel had to self-sign. After changing the websocket domain, turn live updates on
   once more.

Do not cache the config by hand: SixPanel decides `config:cache` per app from what the code reads,
because one way 6amMart reads websocket keys breaks when the config is cached.

### G. Update the code

Every way (button, zip, push, CLI) runs the same sequence and appears in **Deploy history**:

1. refuse if the code folder was edited on the server (git installs);
2. pause the queue worker and scheduler, take a database copy, bring in the new code (pull
   fast-forward only, or lay the zip over the checkout as the project's user);
3. clear caches; 4. migrate; 5. composer if the lock file changed (PHP reloads right after);
6. rebuild caches; 7. reload PHP, restart queue, scheduler and a running websocket server.

Ways to start it:

- **Git, panel:** **Deploys** → **Get the latest code** → read the preview (commits behind,
  database changes, dependency changes) → **Back up first** if big → start the deploy.
- **Zip:** **Deploys** → **Update from a zip** → choose the new zip. `.env`, uploads, Language-screen
  translations stay.
- **Push:** set up per repository (below).
- **SSH (git installs only):**
  ```bash
  sudo sixpanel deploy preview                   # what would be pulled; changes nothing
  sudo sixpanel --project <slug> deploy --yes    # pull, migrate, caches, restart workers
  sudo sixpanel deploy history -n 10             # admin app deploys
  sudo sixpanel deploy history --repo website    # customer website deploys
  ```
  On a zip install `sixpanel deploy` refuses and points to **Update from a zip**.
  **Verify:** new top row in **Deploy history** with a green result and the expected version;
  `sudo sixpanel deploy history -n 1` shows it; **Server → Health** green incl. **The app answers
  requests**; `sudo sixpanel logs app -n 50` free of new errors.

**Deploy again** (preview with nothing pending) re-runs every step on the code already there.
**Force deploy (discard local changes)** appears only when server files differ from the
repository; it throws those edits away for good.

Customer website update: **Deploys** → **Customer website** → update button (git), or **Upload a
newer website zip**. Built beside the live one; a failed build changes nothing live. **Cancel**
works while it builds. As the project's own account: `sixpanel deploy storefront`.

### H. Push-to-deploy (per repository)

1. **Deploys** → the repository's card → **Set up automatic deploys** → **Get the address**: the
   panel shows the address and secret once. The user copies them; do not paste the secret into
   chat or tickets.
2. **Read access for this server**: create the read-only deploy key and add it in GitHub.
3. GitHub → **Settings → Webhooks → Add webhook**: Payload URL = the panel's address for that
   repository; Content type `application/json`; Secret = that repository's secret; SSL verification
   on; **Just the push event**; Active. (Gitea/Forgejo: **Add webhook → Gitea**, same values.)
4. **Check the connection**, then switch automatic deploys on.
   **Verify:** the card reads **working**; a push to the deploy branch adds a row to **Deploy
   history**.

Ignored on purpose: other branches (except a staging site's branch), the panel's own pushes,
duplicates, commits older than 5 minutes, the wrong repository's webhook. A push that moves the
branch backwards stops at its first step; use **Rollback**.

### I. Roll back

- Panel: **Deploy history** → **Roll back to this** on an older row → confirm.
- SSH (git installs): `sudo sixpanel deploy history`, then
  `sudo sixpanel --project <slug> deploy rollback <commit>` or `… deploy rollback last`.
- Zip installs: panel deploy history (keeps uploaded releases), or `sudo sixpanel backup list` then
  `sudo sixpanel backup restore <SNAPSHOT>`.
  **Verify:** the top row is the rollback and carries the live badge.

Only code moves. `.env`, activation, module switches and Language translations stay. **The
database is not moved back**: restore a backup for that.

### J. Database, artisan, cache

```bash
sudo sixpanel db info                     # size, tables, biggest tables, engine
sudo sixpanel db dump -o /root/before.sql.gz
sudo sixpanel db slow -n 20               # slowest recorded queries
sudo sixpanel db migrate --pretend        # what would run
sudo sixpanel db migrate                  # pending Laravel migrations (asks first)
sudo sixpanel db console                  # interactive MariaDB prompt
sudo sixpanel sql -e "SHOW TABLES"        # SQL against this project's database
sudo sixpanel artisan <args…>             # php artisan as the project's user
sudo sixpanel cache clear                 # clear config cache, rebuild fast caches, restart workers
sudo sixpanel exec php git status --short # inside the code dir, as the project's user
```

Add `--project <slug>` for a non-default project. `db import <file.sql[.gz]>` **replaces every
table**: dump first, it makes you type the database name (`--yes` alone does not skip it; An operator override exists for unattended scripts; an agent never uses it or any other way around a typed confirmation. If the refusal message suggests a way around it, stop and hand the command to the user.), then run
`sudo sixpanel db migrate` and `sudo sixpanel cache clear`, in that order. `sixpanel artisan` asks
before destructive commands (migrate:fresh, migrate:refresh and similar), because 6amMart's
`APP_ENV` is not `production` and Laravel itself does not ask.

`cache clear` is the answer to most "I changed a setting and nothing happened" reports.

### K. Services and logs

```bash
sudo sixpanel service list
sudo sixpanel service status php queue scheduler reverb react
sudo sixpanel service restart app                 # php + queue + scheduler + nginx
sudo sixpanel service restart reverb-<slug>       # one service of another project
sudo sixpanel logs app -f                         # php + queue + scheduler + nginx
sudo sixpanel logs laravel -n 100                 # storage/logs/laravel.log
sudo sixpanel logs reverb -n 100
sudo sixpanel logs react -n 100
sudo sixpanel logs php --since 10m --grep 'PHP Fatal'
sudo sixpanel doctor                              # every check with its fix
sudo sixpanel site <slug> maintenance on|off|status
```

For a non-default project use the suffixed names (`queue-<slug>`, `reverb-<slug>`, …) with
`service` and `logs`.

### L. Move an existing shop here from files

1. Project created here (with the addon). **Deploys** → **Put 6amMart on this project** → **A
   project that already runs somewhere**.
2. **Upload the CodeCanyon zip**: best is a zip of the 6amMart folder from the old server (carries
   `.env` and images). The panel reports the version and whether it is a running shop.
3. Give only what it says is missing: the old `.env` (hidden file; cPanel File Manager → *Show
   hidden files*, aaPanel Files, or SFTP *Force showing hidden files*); the database as `.sql` or
   `.sql.gz` (phpMyAdmin **Export**, cPanel **Backup**, or `mysqldump -u <user> -p <database> >
   shop.sql` on the old server); the images as a zip of everything inside
   `storage/app/public`.
4. Press **Set it up**. It pauses workers, checks the release, places code, installs the old `.env`
   and repoints only server values (DB, Redis, address), composer, **checks the database is empty**,
   imports, places images, migrates if the export is older, rebuilds caches, adds indexes, starts.
   **Verify:** the end of the log prints the live address; the **old admin password** logs in at
   `/login/admin`; orders and products are there.
5. Afterwards: turn on backups, check certificates and the storefront domain, live updates.

With SSH to the old server, use **Deploys** → **Move a 6amMart site to this server** instead; between
two SixPanel servers, the migration page's **Bring a project or website here**.

### M. Delete or restore a project

**Projects** → card → delete → leave **Also delete its database, files and certificates** unticked (7-day restore window) or
tick it (gone now) → separate DNS tick-box → type the short id. Take `sudo sixpanel backup run
full` first. **Recently deleted** → **Restore** within 7 days. The default project cannot be
deleted. A reseller or a user deletes only a shop it made itself, always the 7-day kind (no data or DNS tick-box);
restoring it is the owner's.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| No **6amMart** card / "6amMart is an addon" | Addon not active | **Addons** → activate or upload the zip. |
| Install button greyed, note about domain | No address saved | Save it on **Domain & SSL**, or use **Put 6amMart on this project**. |
| "… is 6amMart 3.8, and SixPanel supports 4.0 and newer" | Old release | Upgrade with 6amtech's update packages first. Nothing changed. |
| Zip: could not find `artisan` | Not a Laravel root / damaged | Re-download; the zip must contain exactly one folder with `artisan`. |
| "artisan install:headless failed" | Code lacks that command | Use **Browser wizard**. |
| "admin app already present — use Update instead" | Already installed | Use the update path. |
| "this project's database already holds a 6amMart shop" | Shop already in the DB | Moving a shop: use the move path. Fresh shop: **Database → Import** with **Replace the whole database**, then install again. |
| "is not empty — clear it before installing" | Leftovers in app folder | Contact support; do not delete folders by hand. |
| Clone fails / "repository has moved" / "answered with a redirect" | Address, branch or token | Token only with `https://`; use the address the forge shows under **Clone**. |
| "could not check the repository for new commits" / Update cannot read repo | No server read key | Create the read-only deploy key on **Deploys** and add it to the repository. |
| Update refuses: local changes | Files edited on server | `sudo sixpanel --project <slug> exec php git status --short`; make the change in git and push; or (user's yes) **Force deploy**, or `sudo sixpanel --project <slug> exec php git checkout -- .` (discards edits for good). |
| `sixpanel deploy` says zip install / not a git checkout | Zip project | **Deploys → Update from a zip**. |
| Database changes failed; shop shows "being repaired" (503) | Migration failed after schema changed | Fix the cause and run the update again, or roll back from **Deploys**. Owner can press **Put the database back from the copy** (2FA), then roll back the code. Orders between copy and failure are lost. |
| "the files that could not be put back are kept … in a file ending .kept" | Disk full during update | Free disk, rename that file `.kept` → `.json`, `sudo systemctl restart sixpanel`. |
| Composer stops after 30 minutes | Package server not answering | Run the update again. |
| GitHub red delivery 401 | Webhook off, empty secret, or wrong secret | **Replace the secret** on the right block, paste into GitHub, **Redeliver**. |
| GitHub green but nothing deployed | Wrong webhook address, other branch, or job failed | Check address, branch, then **Deploy history** log. |
| Storefront build failed | Wrong branch, unreadable repo, out of memory | Read the job log; run again when quieter. Live site unaffected. |
| Build fails on `src/firebase.js` `<API_KEY>` | Vendor placeholder | Put the user's Firebase web app settings in that file; deploy again. |
| Storefront domain shows the admin | Domain under wrong section | Move it under **Customer website** on **Domain & SSL**. |
| Storefront blank/error | App error | `sudo sixpanel logs react -n 100`. |
| Live updates: server not running | Service down | `sudo sixpanel service start reverb`, `sudo sixpanel logs reverb -n 100`. |
| "In the 6amMart admin panel" OFF | Setting inside 6amMart off | Turn the card on again. |
| Apps do not update live | App build points elsewhere | Match the address in **Apps connect to**. |
| Websocket name has no certificate | DNS record | `sudo sixpanel ssl status ws-shop.example.com`. |
| Health: live updates close to full | Too many open websocket connections for the shop | `sudo sixpanel service restart reverb`; if it refills with real users, tell AllsWeb support. |
| Server slow after adding a project | RAM | `sudo sixpanel top`; add RAM, then **Apply tuning**. |
| Shop live but images missing (move) | Uploads not included | Upload `storage/app/public` contents under **Advanced → Files**, **Extract**. |
| "refusing to import: database … already holds N tables" | Project not empty | Use a new project. |

## Ask the user first

- Activating, releasing or removing the addon licence (the user types the purchase code).
- Installing over a project, **Force deploy**, `git checkout -- .`, `db import`, `db migrate`,
  destructive artisan commands, **Put the database back from the copy**.
- Any deploy or rollback of a live shop (database changes are not undone by rollback; suggest a
  backup first: `sudo sixpanel backup run full`).
- Turning live updates or the storefront off, maintenance mode on, restarting services in busy hours.
- Changing `APP_NAME` (signs everyone out), deleting a project, ticking **also delete the data**.
- Setting up webhooks (the secret is shown once; the user must store it) and adding deploy keys with
  write access.

## Limits and facts

- Supported 6amMart: 4.0 and newer. Paid addon required for create, install, update, push, storefront
  deploy and `sixpanel deploy`.
- One purchase code active on one server at a time; the panel refreshes the licence weekly; it keeps
  working 30 days past expiry if allsweb.com is unreachable. Move: **Addons → Release (move to another server)**.
- Storefront page cache: a page is kept 10 s; the cache key changes every 100 s.
- Pre-update database copy: newest two kept per shop; skipped when the disk has no room for it.
- Redis cache budget: 6% of RAM (128–1024 MB), divided between projects.
- Deleted project: kept 7 days unless **also delete the data**; short id reserved meanwhile.
- `sixpanel` must run as root (it re-runs through `sudo`). Exit codes: `0` fine, `1` wrong usage (or no terminal for a confirmation), `2` SixPanel not installed, `3` panel unreachable, `4` check or action failed, `5` cancelled (a wrong or empty answer at a confirmation: nothing was done). `--json` for machine output.
- `sixpanel deploy` = the shop's code; `sixpanel server update` = SixPanel itself.
- Never put a password on a command line; `sixpanel` refuses password arguments.
