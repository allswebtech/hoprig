# Deploy a website: git, ZIP, folder or npm package

## When to use this

- The user wants a website (static, Node.js, PHP, WordPress theme/plugin, Python, Java) on a
  SixPanel server and the code is in a git repository, a ZIP, a local folder or an npm package.
- The user wants to update, roll back, cancel, stop/start or put a website in maintenance, read
  its logs, change its environment variables, or give it to another account.
- A deploy failed and you need to find out why.

Not covered here: which settings each kind of website has (see `project-types.md`), the setup
file in the repository (see `sixpanel-json.md`), and 6amMart shops, whose deploy works
differently (see `6ammart.md`).

## Before you start

**What you need**

- A SixPanel server and one of: SSH as a user who can `sudo` (the `sixpanel` CLI must run as
  root; it re-runs itself through `sudo`), or the panel open in a browser as the server owner.
- The code: a git address (`https://…` or `git@…`, GitHub, GitLab or Gitea), a ZIP, a folder,
  or an npm package name.
- Optional but usually wanted: a web address (`blog.example.com`). It can be added when the
  website is created or later on **Domain & SSL**.

**Ask the user**

1. Which kind of website it is (static, Node.js, PHP, WordPress, Python, Java, reverse proxy,
   Docker app). If unsure, look at the code: `package.json` with a server start → Node.js;
   only HTML or a Vite/React/Astro build → static; `composer.json` / `index.php` → PHP;
   `manage.py` / `requirements.txt` / `pyproject.toml` → Python; `pom.xml` / `build.gradle` /
   `.jar` → Java.
2. The web address, and whether its domain is in a Cloudflare account added to the panel.
3. For a private repository: whether they prefer an **access token** (HTTPS) or a **deploy
   key** (SSH). Never ask them to paste a token into chat; they type it into the panel's field.
4. Whether the app needs a database (MariaDB can be chosen at create; others are added later on
   the website's **Database** page).
5. Whether pushes should deploy automatically.

**Which access does what**

| Job | Panel | SSH (`sudo sixpanel …`) |
|---|---|---|
| Create a website, connect git, upload a ZIP/folder, choose an npm package | yes | no CLI command for these |
| Deploy from git or npm again, follow the build | yes | `site <slug> deploy` |
| History, rollback, cancel | yes | `site <slug> history`, `rollback`, `cancel` |
| Restart / stop / start the app (Node.js, Python, Java) | yes | `site <slug> restart\|stop\|start` |
| Logs | yes | `site <slug> logs` (reads once; no follow) |
| Environment variables | yes (owner only) | `site <slug> env` (value from stdin) |
| Maintenance mode | yes | `site <slug> maintenance` |
| Transfer to an account | yes (Settings → Owner) | `site <slug> transfer` |

`<slug>` is the website's short name (shown under the name when it is created, like
`kevins-blog`; lowercase letters, digits and dashes). It never changes. The CLI's own hint for
listing them is `sudo sixpanel site list` (SixPanel 1.5.8 and later; on older servers the
website's page in the panel shows it). Add `--json` to a read command for machine-readable
output; `--yes` answers a command's y/N question (read commands never ask); exit codes: `0` fine, `1` usage error,
`2` SixPanel not installed, `3` panel unreachable, `4` check or action failed, `5` cancelled at a
confirmation. The `site`
commands need the panel running; they say so when it is not.

An agent connected through the website's **AI agent** page, or working in a shell as the
website's own account (**Let an agent work on the server itself**), gets a shorter `sixpanel`
without root: `sixpanel status`, `sixpanel logs`, `sixpanel deploy`, `sixpanel restart`,
`sixpanel jobs`, `sixpanel job <id>`, `sixpanel changes`, `sixpanel commit`, `sixpanel sync`,
`sixpanel docs`, `sixpanel appfile check`, `sixpanel mcp`, `sixpanel whoami`, `sixpanel help`.
Without SixPanel Pro the panel refuses those commands (`whoami` and `help` still answer).

## Steps

### 1. Create the website

1. Panel: **Projects** → **Create a new project** (or **New project** on **Home**).
2. Choose the kind, then fill the one screen:
   - **Name** — note the short id shown under it; that is `<slug>`.
   - **Where is the code?** (static, Node.js, PHP, Python, Java):
     - **I'll upload it** (default) — you land on **Deploys** to upload.
     - **Git repository** — the **Connect git** window opens by itself after create.
     - **A sixpanel.json** — the file supplies name, address, database and runtime
       (see `sixpanel-json.md`).
     - **From an npm package** (Node.js only) — see step 5.
   - **Web address** — optional. The dialog says where the name lives (Cloudflare account in
     the panel: automatic; another Cloudflare account; not on Cloudflare: shows the A record;
     already points here).
   - **Database** (Node.js, PHP, Create with AI): **No database** or **MariaDB**; Supabase
     choices also exist for Node.js, PHP, Python and Java.
3. Press **Create the project**.

**Verify:** the website appears on **Projects**. If its card says **setup did not finish**,
press **Finish setting up** on the red card (it only makes what is missing), or **View log**.

If another job is running, the create queues: the dialog says **Queued — starts as soon as
"…" finishes**. Closing the dialog is safe.

### 2. Connect a git repository

Panel: website → **Deploys** → **Connect git** (or **Change git connection** when one exists).
The window has three steps; it closes only from its own buttons.

1. **Repository** — paste the address and choose how the server reads it:
   - nothing, for a public repository;
   - an **access token** over HTTPS (GitHub: a fine-grained token limited to that repository
     with *Contents: read*). The user types it into the field. An address pasted as
     `https://name:password@…` is saved without the credentials; the panel keeps them as the
     token.
   - a read-only **deploy key** over SSH: the panel makes one (ed25519 or RSA) or takes an
     existing one, shows the public half with **Copy** and a link to the repository's
     *Deploy keys* page. Leave *Allow write access* unticked unless the user wants to push
     server-side changes back (step 9). The private half never leaves the server.
   - **Continue** tests the connection and lists the branches.
2. **Deploy** — **Connect only** or **Connect and deploy**.
3. **Automatic deploys** — optional, see step 6.

**Verify:** **Deploys → Live now** names the commit and its message, the repository and branch,
and who put it live (*manual*, *git push*, *Tia*, *rollback*). Over SSH:
`sudo sixpanel site <slug> status` and `sudo sixpanel site <slug> history`.

Connecting a repository is the server owner's: a reseller's or a user's sign-in sees the
choice dimmed.

### 3. Upload a ZIP or a folder

Panel: website → **Deploys** → drop the ZIP or a whole folder anywhere on the page, or press
**Upload a ZIP** / **Upload a folder** (no need to zip a folder). On a live website use
**Update from a ZIP or a folder**.

- Static: the panel finds the first `index.html` and serves that folder (change
  **Document root** on **Settings** if it guessed wrong). A source with a `build` script is
  built on the server.
- Node.js: the first version is only read until the address answers over HTTPS; see step 4.
- PHP: document root found from the framework; Composer runs when there is a `composer.json`.
- Python / Java: built here; Java also takes a ready `.jar`.
- WordPress: **Deploys → Deploy your own theme or plugin** takes a ZIP (the same file
  WordPress takes under *Add New → Upload*), a folder, or git. Commit built files; the
  repository's files are used as they are.

There is no CLI command that uploads files. `sixpanel site <slug> deploy` on a website that
comes from uploads tells you to upload the ZIP on its Deploys page.

**Verify:** **Deploys** shows a running card that ticks off its steps; when it ends,
**Live now** names the upload.

### 4. Node.js: environment, then domain, then the first build

1. **Environment** page: any `.env`, `.env.production`, `.env.local` or
   `.env.production.local` in the files is imported. **Import a .env file** takes a pasted or
   chosen file. Names listed empty in `.env.example` are shown as optional; only names a
   `sixpanel.json` lists in `env.required` stop a deploy.
2. **Domain & SSL** → add the address. The moment it answers over HTTPS, the app is built and
   started by itself. **Deploys** shows the checklist **Files read**, **Environment**,
   **Domain**.
3. After that, every upload or push builds and goes live at once.

**Verify:** **Overview** tile *Is it live?*; **Logs** → the app's output shows it started;
`sudo sixpanel site <slug> logs app -n 100`.

### 5. Deploy from an npm package (Node.js only)

For an app published to npm already built: nothing is built on the server.

1. At create: **Node.js app** → **From an npm package** → package name (`my-app` or
   `@scope/my-app`), version (`latest`, a range like `^1.0.0`, or exact like `1.0.5`) and, for
   a private package, its token (typed by the user into the field). The registry is asked
   before anything is made.
   On an existing Node.js website: **Deploys** → **An npm package** → **Choose a package**
   (also takes another registry `https://` address and **Deploy new versions by themselves**).
2. Each deploy resolves one exact version, checks the sha512 the registry publishes, installs
   dependencies as the website's user. `prepare`/`build` scripts never run; install scripts
   (`preinstall`, `install`, `postinstall`) do, and so do those of dependencies.
3. Without its own `sixpanel.json`, the package starts with the `bin` named like the package.

Over SSH:

```bash
sudo sixpanel site <slug> npm check                    # live version against npm
sudo sixpanel site <slug> npm deploy [--version 1.0.5] # deploy newest allowed, or an exact version
sudo sixpanel site <slug> npm auto on|off              # new versions deploy by themselves, or wait
```

The token is never accepted on a command line (`--token` is refused): it is set on the
Deploys page or given to Tia in her secure field. Tell the user to use a **read-only token
that can read this one package only** — the package's and its dependencies' install scripts
run with it in their environment.

**Verify:** the status card reads **Version ‹live› is live; ‹newest› is on npm.**;
**Deploys** shows each release's exact version (`my-app@1.0.5`).

### 6. Deploy on every git push (webhook)

Needs the website's address answering over HTTPS (the webhook arrives at the site's own
address).

1. Panel: **Deploys** → **Set up automatic deploys** (or the last step of **Connect git**).
2. The panel sends a signed test delivery to `https://<address>/.sixpanel/deploy` through
   Cloudflare and says whether it was accepted.
3. It shows the webhook address and the secret, each with **Copy**, and a button such as
   **Open the webhook page on GitHub**. The user adds the webhook at the git host:
   - **GitHub** — Settings → Webhooks → Add webhook.
   - **GitLab** — Settings → Webhooks; the secret goes in **Secret token**.
   - **Gitea / Forgejo** — Settings → Webhooks → Add webhook → Gitea.
   Values: the address, content type `application/json`, the secret, push events.
4. The window notices the forge's first delivery by itself.

Do not paste the secret into chat yourself; have the user copy it from the panel straight into
the git host. **New secret** replaces it (paste the new one into the webhook at once);
**Turn off** stops deploying on push.

**Verify:** the card shows the last delivery and what came of it (*deployed*, *deploying now*,
a failed deploy, a push to another branch, or the forge's test delivery). Only pushes to the
chosen branch deploy.

### 7. Deploy again, follow it, cancel it

- Panel: **Deploys** → **Update**. It first asks the repository: **up to date** (nothing
  rebuilt; **Deploy again** rebuilds deliberately), the commits the site is behind (listed; **Update now**),
  or **The repository could not be read** (git's own message; **Look again**).
- **Build again** rebuilds the same version with packages already installed (quick; does not
  pick up a newer `latest`). A new upload or a git deploy installs packages from scratch.
- SSH:

```bash
sudo sixpanel site <slug> deploy            # asks first; follows the build to the end
sudo sixpanel site <slug> deploy --no-wait  # start it and return with the job id
sudo sixpanel site <slug> deploy --yes      # no question (scripts)
```

  A deploy from git or npm only. What a `sixpanel.json` in the code changes waits for the
  owner's yes in the panel's bell, as for a git push.
- Cancel: the running card's **Cancel** → confirm **Cancel the deploy**; or
  `sudo sixpanel site <slug> cancel [<job-id>]`. Allowed while the code is fetched, read,
  installed or built. Not allowed during **Go live**, while deploy commands or `afterBuild`
  run, for a PHP website, for WordPress updates and theme/plugin deploys, for a restore, or for
  **Build again** of the live version. A Python or Java build can be cancelled only before its
  build starts.

**Verify:** the job reads *Cancelled after N s by the owner* (blue card, no failure email); the
live version keeps serving. For a deploy, **History & rollback** shows "Ready in 1m 52s" or
"Failed after 48s".

### 8. Roll back

Static, Node.js, Python and Java keep earlier releases; switching back is instant.

- Panel: **Deploys** → **History & rollback** → **Make live** on one of the kept good
  versions (3 by default; each website sets 1–10 in Settings → Advanced, or
  `releases.keep` in `sixpanel.json`).
- SSH:

```bash
sudo sixpanel site <slug> history -n 20       # releases, which is live, where each came from
sudo sixpanel site <slug> rollback previous   # or a release id like 20261109-142233
```

  Only a release that has been live before can be put back.
- **The database is not put back by a rollback.** If a bad release changed the database, a
  backup restore is needed (ask the user first; see "Ask the user first").
- PHP websites are updated in place: earlier versions show as *replaced*, and **Backups** puts
  one back. WordPress uses restore points under **History & rollback** (last three kept).

**Verify:** `sudo sixpanel site <slug> status` names the release that is live.

### 9. Changes made on the server: commit and push (PHP, static without build, WordPress theme/plugin)

Panel: **Deploys** → **Changes on the server**. It lists files added, changed or removed since
the live commit; **Show the change** shows the diff; secrets (`.env*`, keys, `auth.json`,
`wp-config.php` and any file holding the website's own passwords) are listed as
**Never committed**. **Commit and push** makes one commit on top of the live version and pushes
it (never forced). Needs write access: a deploy key added with *Allow write access*, or a token
with *Contents: Read and write* (GitHub) / `write_repository` (GitLab) / *Repositories: Write*
(Bitbucket). Owner only. Not available for Node.js, Python, Java or a static website with a
build: change the repository and deploy instead.

### 10. Environment variables

- Panel: **Environment** (owner only). Node.js / Create with AI / Python / Java: stored on the
  server, never in the site folder. PHP: the page edits the app's own `.env` (only changed
  lines are rewritten; a Laravel config cache is rebuilt after save). Static: **Build
  variables** — public, never a secret.
- SSH (the value is read from stdin or asked hidden — never on the command line):

```bash
sudo sixpanel site <slug> env                    # the names
sudo sixpanel site <slug> env get NAME           # one value (prints a secret: avoid in logs)
read -rs V && printf '%s' "$V" | sudo sixpanel site <slug> env set NAME; unset V
sudo sixpanel site <slug> env unset NAME         # asks first
```

  When you run it in a terminal without a pipe, `env set NAME` asks for the value hidden. Let
  the user type it; do not echo it into chat or a file.
- The answer says what is needed next: a restart (`sudo sixpanel site <slug> restart`) or a
  build (`sudo sixpanel site <slug> deploy`). `NEXT_PUBLIC_…` and `VITE_…` values are baked in
  at build time and need **Build again**; others need only **Overview → Restart the app**.
- `PORT` and `HOST` are set by the panel and cannot be imported. With a database the app gets
  `DATABASE_URL`, `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`,
  `DB_SOCKET`; it also gets `NEXT_PUBLIC_SITE_URL` and `SIXPANEL_SITE_URL`.

### 11. Restart, stop, start the app (Node.js, Python, Java)

```bash
sudo sixpanel site <slug> restart
sudo sixpanel site <slug> stop      # asks first; visitors get "temporarily unavailable"
sudo sixpanel site <slug> start
```

Panel: **Overview** → **Restart** / **Stop the app** / **Start the app**. A stopped app stays
stopped after a server restart; a new deploy starts it. Stop sends `SIGTERM` and allows 15
seconds.

### 12. Logs

```bash
sudo sixpanel site <slug> logs app -n 200            # the app's own output
sudo sixpanel site <slug> logs error --grep timeout  # nginx errors, case-insensitive match
sudo sixpanel site <slug> logs app --since 15m
```

Sources: `app`, `access`, `error`, `php`, `slow`, `applog` (a PHP framework's own log),
`wpdebug`. `-n` takes 1 to 5000 (default 200). It reads once; `-f` is refused — open
**Logs** in the panel to watch live. Panel **Logs → Errors** groups the last 24 hours of
failures; **Download** masks known secret shapes, but check before sending a log anywhere.

### 13. Maintenance mode

```bash
sudo sixpanel site <slug> maintenance status
sudo sixpanel site <slug> maintenance on     # asks first (--yes skips)
sudo sixpanel site <slug> maintenance open   # prints a link that lets one browser past for an hour
sudo sixpanel site <slug> maintenance off
```

Panel: **Settings** → **Turn on maintenance mode** / **Open the site** / **Turn off
maintenance mode**. Visitors get HTTP 503 with `Retry-After` (JSON on `/api` and JSON
requests). Certificate renewal and push-to-deploy still pass. It needs the website to have an
HTTPS address. Works on every kind and on a 6amMart project.

### 14. Transfer to another account

Panel: **Settings** → **Owner** card → **Transfer website**: pick the account, read the checks
and what is closed for the losing account, type the short name, press **Transfer**. Optional
tick **Remove the saved repository token**. SSH:

```bash
sudo sixpanel site <slug> transfer --to <username>      # or --to owner to take it back
```

Flags in the CLI: `--keep-access`, `--accept` (needed when the checks show a warning),
`--remove-repo-token` / `--keep-repo-token`. It asks you to type the short name; `--yes` is the
confirmation where there is no terminal. Files, domains, certificates and the live release do
not change.

### 15. One command as the website's user

```bash
sudo sixpanel --site <slug> run -- npx prisma migrate status
```

Runs in the live release as the website's account, with the variables its deploy commands get.
Words after `--` are passed as they are (no shell). Needs the panel running.

## If it fails

The red card on **Deploys** gives the reason in one sentence and one button that fixes it
(*Type the missing values*, *Connect git again*, *Switch the branch*, *Open the app's log*,
*Change the start command*, *Free disk space*, *Raise the account's memory*, *Deploy again*),
plus **Try again**, **View log**, **Ask Tia why**. The version that was live stays live. Read
the card before guessing.

| Symptom | Cause | Fix |
|---|---|---|
| "The setup of this website did not finish" | create job stopped (database down, disk full, download cut) | **Finish setting up**; if it stops again, **View log** and **Server → Health** |
| Build failed | error in source or command | **View log**; fix source or command on **Settings**; deploy again |
| "…and the kernel stopped the build" | build needed more memory than available | read the sentence: *every swap slot was used* → deploy again; *swap was still free* → deploy when quieter; *the account's memory limit* → raise it on **Accounts**. **Build memory** button opens the card; **This build needs about (MB)** (512–65536) plans ahead. On 1–2 GB servers, skip the Next.js type check on the server (see `sixpanel-json.md`, `BUILD_TYPECHECK`) |
| "The repository could not be read" | wrong branch, expired token, missing key | **Change git connection**; re-add the deploy key or a new token; **Look again** |
| A push did not deploy | push to another branch, wrong secret, address not HTTPS yet | **Deploys → Automatic deploys** shows the last delivery; check the git host's webhook page; **New secret** and paste it in |
| Git host shows "was moved to another server" | DNS still points at the old server | point the address at the new server, redeliver |
| PHP website shows errors after failed deploy | new files copied, later steps failed | **Deploys** says which; fix and deploy again, or restore from **Backups** (ask first) |
| "a web server cannot serve from a name like that" | start folder name has spaces or odd characters | rename with letters, digits, `.`, `-`, `_` |
| App starts but page shows error | missing variables | compare **Environment** with `.env.example`; then **Logs** |
| "Access denied" from the database (Node.js) | hand-typed host or password | use `DATABASE_URL` / `DB_HOST` as the panel sets them |
| Version never goes live, log says it listens elsewhere (Python/Java/own start command) | listens on `0.0.0.0` or a fixed port | listen on `127.0.0.1` and `$PORT` |
| Address does not open | DNS/HTTPS not set | **Domain & SSL** says what is missing |
| "…points straight at this server…refuse visitors that do not come through Cloudflare" | origin lock on, record not proxied | proxy the record (orange cloud) and connect again |
| `sixpanel site …` says the panel must be running | panel stopped | `sudo sixpanel service status panel`; start it |
| Changed a `NEXT_PUBLIC_`/`VITE_` value, nothing changed | baked at build time | **Build again** / `sixpanel site <slug> deploy` |

## Ask the user first

- **Deleting a website** (Settings → **Delete**, type the short id): immediate, no seven-day
  window. It also deletes its Cloudflare DNS records pointing here unless the box is unticked.
  The dialog says when the newest backup holding it was taken, or that none does.
- **Restoring a backup over a live website** (`Backups` → **Restore**, typed RESTORE; or
  `sudo sixpanel backup restore latest --site NAME --what files|db|full`). Writes over live
  files or database.
- **Rollback when the release changed the database** — the database is not rolled back.
- **Force-ending a deploy** (`cancel`), **stopping the app**, **maintenance on** — visitors are
  affected.
- **Turning on automatic deploys**, creating or replacing a webhook secret, adding a deploy key
  with write access, **Commit and push** — these touch the user's git host.
- **Transfer** of a website to another account — closes the previous owner's access.
- **Turning on sendmail / PHP `mail()`** — risk of spam from the server.
- Any token, key or webhook secret: the user types or copies it; never put it on a command line,
  in a file you create, or in chat. `env get` and `maintenance open` print sensitive values.
- Adding a DNS record or pointing a domain — outward-facing.

## Limits and facts

- Website folder: `/var/www/_sites/<short id>`; Linux account `site-<short id>`; the live
  release is `/var/www/_sites/<short id>/current` (static, Node.js, Python, Java). Builds use
  the website's own `tmp/`.
- Releases: the kept good ones can be made live again (static, Node.js, Python, Java,
  Create with AI): 3 by default, 1–10 per website (Settings → Advanced or `releases.keep`). A failed version keeps only its log. PHP updates in place.
- Zero downtime for server apps: the new version starts beside the old, must answer on the
  **Health check path** within **Start time allowed** (default 90 s for Node.js and Python,
  180 s for Java), then nginx switches. The old version gets `SIGTERM`: Node.js has 15 s to
  finish (systemd stops it at 20 s), Python up to 20 s, Java up to 30 s.
- **Kept between deploys** (`keep` in `sixpanel.json`): paths live in the website's `data/`
  folder; a folder ends in `/`. Point the app at `/var/www/_sites/<short id>/current/<path>`.
  Never list `node_modules/`, `.next/`, `dist/`.
- Deploy commands (Node.js: Settings → *Commands before each release goes live*; PHP:
  **Commands after each deploy**) run as the website's account; a failing one stops go-live
  (PHP: the files are already in place).
- Builds run one at a time on servers under 8 GB; a never-built site is planned for 6,400 MB;
  swap is added for the build when needed.
- Webhook address: `https://<address>/.sixpanel/deploy`. Push-to-deploy needs HTTPS on the
  address.
- npm: the panel asks the registry at most every five minutes; automatic npm deploys try each
  version once; a version rolled back from is not redeployed by itself.
- Logs over CLI: 1–5000 lines; history `-n` a number (CLI usage says 1 to 50).
- A temporary login can deploy, build, roll back, restart, purge cache, edit files, change Web
  Rules; it cannot see or change secrets, create/delete websites, change addresses, restore,
  or change the git connection.
- A website is reached only through nginx (and Cloudflare); an app listens on the server
  itself only.
