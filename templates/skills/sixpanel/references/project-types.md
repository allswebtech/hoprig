# Project types: what each kind of website needs and how it runs

## When to use this

- Choose the right kind for the user's code before creating a website.
- Know how a kind is built, started and served, which settings it has, where its logs are, and
  what typically breaks.
- Pick a PHP, Node.js, Python or Java version for a website.

How to upload, connect git, deploy, roll back and the `sixpanel site …` commands are in
`deploy-git-and-zip.md`. The repository setup file is in `sixpanel-json.md`. 6amMart shops are
in `6ammart.md`.

## Before you start

- Access: the panel as the server owner (creating a website, installing runtimes and Docker are
  owner jobs), or SSH with `sudo sixpanel …` for day-to-day operations.
- Ask the user: what the code is (framework), the web address, whether it needs a database,
  and for a reverse proxy the target address (a local port such as `127.0.0.1:3000`, or an address like `app.example.com`).
- Every website is a project on **Projects** with its own Linux account `site-<short id>` and
  folder `/var/www/_sites/<short id>`. One website cannot read another's files. Apps listen on
  the server only; visitors come through nginx (and Cloudflare).
- Every kind is created the same way: **Projects** → **Create a new project** → choose the
  kind → name, code source, optional web address, database → **Create the project**.

## Pick the kind

| Kind (dialog name) | For | What runs | Database at create |
|---|---|---|---|
| **Static website** | HTML/CSS/JS, or React/Vite/Astro built to files | nginx alone | none |
| **Node.js app** | Next.js, Nuxt, SvelteKit, Remix, Express, NestJS… | one Node.js process (none for a static build) | None or MariaDB |
| **PHP website** | Laravel, Symfony, CodeIgniter, plain PHP | its own PHP-FPM pool, on demand | None or MariaDB |
| **WordPress** | a WordPress site | PHP-FPM + nginx page cache | MariaDB, created for you |
| **Python app** | Django, Flask, FastAPI, any WSGI/ASGI app | gunicorn or uvicorn in its own virtual environment | None or MariaDB |
| **Java app** | Spring Boot, Quarkus, Micronaut, any runnable JAR | one JVM | None or MariaDB |
| **Reverse proxy** | your domain in front of an app on another port or server | nginx alone | none |
| **Docker app** | an app shipped as a compose file; Supabase, BillionMail | containers | the app brings its own |
| **Create with AI** | a Next.js website written by Tia in chat | like a Node.js app | None or MariaDB |

Other database engines (PostgreSQL, MongoDB, SQL Server) and Redis are added later on the
website's **Database** page. Supabase (this server, or Supabase Cloud) can be chosen at create
for Node.js, PHP, Python and Java.

Rules of thumb:
- A Vite/CRA/Astro app with no server → **Static website** (or Node.js; a static build there
  also runs no process).
- A Next.js app with server rendering or API routes → **Node.js app**.
- An app already running elsewhere (or in a container you manage yourself) → **Reverse proxy**.
- A prebuilt npm package → **Node.js app** → **From an npm package**.

---

## Static website

**Needs:** files with an `index.html`, or a source folder with a `build` script.

**Create and deploy:** create → **Deploys** → drop the folder/ZIP, **Upload a folder**,
**Upload a ZIP** or **Connect git** → **Domain & SSL** → add the address.

**How it is served:**
- The panel finds the first `index.html` and serves that folder. Change **Document root** on
  **Settings** if wrong.
- A single-page app (React Router, Vue Router…) is detected: unknown paths answer
  `index.html`; otherwise `404.html` is used for missing pages. Both are switches on
  **Settings** (*What visitors are served*).
- A source with a `build` script is built on the server; only the output is published (output
  folder under **Settings → Advanced**).
- Every deploy clears the Cloudflare cache for its addresses; **Empty the cache** on
  **Overview** does it by hand.
- Each deploy is a new release; the kept ones (3 by default, 1–10 per website) can be made live again.

**Build variables:** a static website with a build has a **Build variables** page. The values
are written into the files visitors download: **public, never a secret**. A change reaches
visitors after **Build again** or a deploy. `${SITE_URL}` and `${SITE_HOST}` in a value become
the website's own address. `env.generate` from `sixpanel.json` is ignored for static websites.

**Node.js version for its build:** **Settings** → **Node.js version** card (only when it has a
build step).

**Logs:** nginx access and error (`sixpanel site <slug> logs access|error`).

**Typical failures:** wrong document root (fix on **Settings**); a secret put in build
variables (move it to a server app); build out of memory (see `deploy-git-and-zip.md`).

**Staging:** a staging site can be made on its **Staging & Testing** page.

---

## Node.js app

**Needs:** a `package.json`. The panel detects the framework and package manager (npm, pnpm,
yarn or bun) and fills the install, build and start commands; all three are editable on
**Settings** (*How it is built and served*).

**Create and deploy:**
1. Create (optionally MariaDB) → **Deploys** → upload or **Connect git** (or **From an npm
   package**).
2. Until the address answers over HTTPS, the first version is only read: **Deploys** shows the
   checklist **Files read**, **Environment**, **Domain**.
3. **Environment**: `.env`, `.env.production`, `.env.local`, `.env.production.local` are
   imported; **Import a .env file** takes more. `.env.example` names with no value are shown as
   optional; only `env.required` in `sixpanel.json` stops a deploy.
4. **Domain & SSL** → add the address; the build and start happen by themselves once it
   answers over HTTPS. After that each upload or push goes live at once.

**How it runs:**
- A server app deploys with no downtime: the new release starts on the idle slot, must answer
  on the **Health check path** (Settings → Advanced), then nginx switches. Old version: `SIGTERM`,
  15 s to finish (systemd stops it at 20 s).
- A build that produces only files (Vite, CRA, `next export`, Astro static) is served by nginx
  with no process.
- `PORT` and `HOST` are the panel's; each version runs on its own port. Do not hard-code a port.
- With a database: `DATABASE_URL`, `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`,
  `DB_PASSWORD`, `DB_SOCKET` in its environment. Also `NEXT_PUBLIC_SITE_URL`,
  `SIXPANEL_SITE_URL`, and `NODE_OPTIONS` (memory ceiling; your flags go after the panel's).
- `NEXT_PUBLIC_…` / `VITE_…` changes need **Build again**; other variables need a restart.
- **Deploy commands** (Settings → *Commands before each release goes live*): run after the
  build, before visitors get it, as the website's account with the app's variables — put
  migrations here (`npx prisma migrate deploy`). A failing command stops go-live.
- **Kept between deploys**: files the app writes (uploads, SQLite). Point the app at
  `/var/www/_sites/<short id>/current/<path>` (e.g. via a `STORAGE_DIR` variable). Never list
  `node_modules/`, `.next/`, `dist/`.
- **Processes** (Settings → Advanced): **Auto** (one per core and per 512 MB of memory limit,
  at most 8) or a number; keep 1 for apps holding sessions/websockets/timers in memory. Needs
  Node.js 22.12 or newer. `"processes": "auto"` under `node` in `sixpanel.json`.
- **Page cache** (Settings → Advanced): keeps public pages for 10 s for visitors without a
  cookie; only for pages that are the same for everyone. `"pageCache": true` under `node`.
- **Memory limit** (Settings): whole MB, empty = half the server.
- Next.js: optimised images (`/_next/image`) survive deploys; the `.next/cache` is carried
  from the live release when the Next.js version is the same; a standalone build's duplicate
  files are hard-linked.
- Very large Next.js 16 builds: put `next build --experimental-build-mode=compile` then
  `next build --experimental-build-mode=generate` in the build command (experimental by
  Next.js; the panel never changes your command).
- **Builds and memory** card: **This build needs about (MB)** (512–65536) =
  `build.memoryMb` in `sixpanel.json`; the file wins when it sets it.

**From an npm package:** see `deploy-git-and-zip.md` step 5.

**Node.js version:** **Settings** → **Node.js version** → choose → **Build with this version**
(builds a new release; visitors move only when it answers). The card says whether
`"engines": { "node": … }` in `package.json` fits. Extra versions: **Server** → **Node.js** tab
→ **Download another Node.js version** (owner). See "Runtimes" below.

**Logs:** **Logs** → the app's output; `sudo sixpanel site <slug> logs app`.

**Restart / stop / start:** **Overview**, or `sudo sixpanel site <slug> restart|stop|start`.

**Typical failures:**
- App crashes at start: missing variables — compare **Environment** with `.env.example`.
- Database "Access denied": use `DATABASE_URL`/`DB_HOST` as set, not a hand-typed host.
- Build out of memory: see the build-memory rows in `deploy-git-and-zip.md`.
- "this version of the site was built with Node.js x, which is no longer installed": install
  that version again, or deploy again.

**Staging:** not made on the Staging & Testing page; **AI Coding** (SixPanel Pro) can make one,
or set up a second website by hand.

---

## PHP website

**Needs:** PHP code; a `composer.json` if it uses Composer.

**Create and deploy:** create (optionally MariaDB) → **Deploys** (folder, ZIP or git) →
**Domain & SSL**.

**How it is served:**
- Its own PHP-FPM pool, started on demand. Document root found from the framework (`public/`,
  `web/`, `webroot/` or the top folder); changeable on **Settings** (*What visitors are
  served*).
- A shared-hosting style Laravel app (top-level `index.php`, assets under `/public/assets/…`)
  is served from the top folder, with `app/`, `config/`, `storage/`, `vendor/` refused and
  `/storage/app/public/` still served. PHP never runs from an `uploads/` folder on Laravel.
- Updated **in place** (not releases): files no longer shipped are removed; paths under
  **Kept between deploys** are never touched; a repository file the app changed on the server
  is kept and named in the log with a warning. Composer builds new packages beside the live
  ones and swaps `vendor/` in one step. A gitignored `auth.json` on the server is lent to
  Composer during the build.
- **Commands after each deploy** (Settings, *On every deploy*): e.g. `php artisan migrate --force`.
- **Refused addresses** (Settings → Advanced): one path per line (e.g. `/install`) answered
  "not found". **Overview** warns **The app's web installer is still open** with **Refuse
  /install**.
- Files never served on any kind: dotfiles (`.env`, `.git`), database/backup files (`.sql`,
  `.sqlite`, `.db`, `.bak`, `.log`, `.ini`… also compressed), keys (`.key`, `.pem`).
- `.htaccess` is not read by nginx. For apps that need it: **Server → Services → Apache, for
  websites that need .htaccess → Install Apache**, then on the website **PHP → Read .htaccess
  files (Apache)**. Plain PHP websites only (not WordPress).
- Rollback: earlier versions show as *replaced*; **Backups** puts one back. Cancel is not
  possible during a PHP deploy.

**Environment:** the **Environment** page edits the app's own `.env` (values quoted as needed;
only changed lines rewritten; **Write them properly** fixes lines the loader cannot read; a
Laravel config cache is rebuilt after save). Over SSH: `sixpanel site <slug> env …` acts on that
`.env`. **Database → Write these into the app's .env** writes `DB_HOST`, `DB_PORT`,
`DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`, `DB_SOCKET` (host `localhost` = local socket).

**PHP page:** version (**PHP version** card → **Apply**; the new version must answer a test
request first), extensions (tick → **Save**; uninstalled ones say **Installs when you save**),
options (**Memory limit**, **Max upload size**, **Max run time**, **Show errors**, **Timezone**;
under Advanced: post size, input time, input vars, session lifetime, disabled functions,
workers, **Advanced PHP editor** with `php_value`/`php_admin_value`/`php_flag`/`php_admin_flag`
lines), **Sessions** (**Files** or **Redis**; switching signs everyone out once), and the
**PHP mail() and sendmail** card (off by default).

**Redis:** **Database → Redis → Add Redis** (16–1024 MB, owner only). Socket
`/run/redis-site-<name>/redis-server.sock`, password via **Show password**. Laravel/phpredis:
`REDIS_HOST=<socket path>`, `REDIS_PORT=0`, `REDIS_PASSWORD`. Sessions in Redis use database 15.

**Cron:** **Cron jobs** page; for Laravel add `php artisan schedule:run` with custom schedule
`* * * * *`. **Keeps running** for queue workers (restarted on deploy, rollback, env change).

**Logs:** `php` (PHP errors), `slow`, `applog` (newest `.log` in `storage/logs`, `var/log`,
`writable/logs`, `logs` or `runtime/logs`), `access`, `error`.

**Typical failures:**
- Deploy failed after the copy: new files serve without later steps — **Deploys** says so;
  fix and deploy again, or restore from **Backups** (ask first).
- Every Laravel page errors after an `.env` edit: **The app cannot read its .env** card →
  **Write them properly**.
- "PHP x.y did not answer for this website": version change stopped; website unchanged; check
  **Server → Health** and **Logs**.
- Encoded files need ionCube: a yellow band offers **Turn on ionCube for PHP 8.1** (whole
  version).

**Staging:** a Laravel app can have one on **Staging & Testing**; another PHP app cannot.

---

## WordPress

**Needs:** nothing but the create dialog: **site title**, **administrator username** (never
`admin`), **administrator email**, **language**. The MariaDB database is made for you.

**Create:** give the web address in the create dialog if possible; WordPress installs itself
on that address once it is connected. Without one, add it later on **Domain & SSL**; the
install starts then.

**How it runs:** PHP-FPM + nginx page cache (visitors not signed in get a stored page for 30
min; cleared on publish/edit; signed-in users, commenters and WooCommerce carts get fresh
pages). WP-Cron runs from a server timer every five minutes (first row on **Cron jobs**).

**Daily operation:**
- **WordPress → Open WordPress** signs in with a single-use link (no password);
  **Show the password** reveals it (sensitive).
- **Deploys** → **Updates** → **Update everything** (core, plugins, themes). A **restore
  point** (database and files) is taken before every update and deploy; last three kept under
  **History & rollback** → **Restore**. **Take a restore point now** by hand.
- **Deploys** → **Deploy your own theme or plugin** — ZIP, folder or git (commit the built
  files). Each deploy: detects theme/plugin, takes a restore point, replaces that folder in
  `wp-content`, activates it (untick to skip), loads the site and puts the old code back by
  itself if WordPress breaks.
- **WordPress** page: **Plugins and themes**, **Page cache**, **Security** (file editor off,
  `xmlrpc.php` blocked, login limited, user listing blocked, version hidden), **Tools** (debug
  log, maintenance mode, search and replace with **Count matches**, new admin password).
- **Mail:** PHP `mail()` is off; WordPress sends nothing until an SMTP plugin signs in with a
  mailbox from **Email → Mailboxes**.
- Redis on its **Database** page serves as the object cache.

**Logs:** `php`, `slow`, `wpdebug` (when debug log is on), `access`, `error`.

**Typical failures:** emails not sent (no SMTP plugin); install did not start (no address yet);
Restore refused (another project names the same database). Settings live in `wp-config.php`
and the WordPress admin, not the Environment page.

**Staging:** available on **Staging & Testing**.

---

## Python app

**Needs:** a folder, ZIP or git repository with `requirements.txt` or `pyproject.toml`.

**Create and deploy:** **Python app** → name, optional address, optional MariaDB → lands on
**Deploys** → upload or **Connect git** → **Domain & SSL**.

**What the panel detects:**
- **Django** (`manage.py`): gunicorn (uvicorn with Channels/Daphne and an `asgi.py`), app module
  like `mysite.wsgi:application`, deploy command `python manage.py migrate --noinput`,
  `db.sqlite3` and `media/` kept between deploys; `collectstatic` on every deploy and nginx
  serves `STATIC_URL`/`MEDIA_URL` — needs `STATIC_ROOT` in `settings.py`.
- **Flask**: gunicorn with the app object or `create_app()`; `instance/` kept.
- **FastAPI**, **Starlette**, **Quart**, **Litestar**, **Sanic**: uvicorn.
- Anything else: the `wsgi.py` / `asgi.py` found, or `python app.py` (or `main.py`,
  `server.py`, `run.py`).

**How it runs:** each deploy makes its own `.venv`, installs `requirements.txt` (or the
project via `pyproject.toml`) with the chosen Python; gunicorn/uvicorn added if not listed.
Blue-green start on the **Health check path** (within 90 s by default); 3 versions kept for rollback by default (1–10 per website).

**Given to the app:** `PORT`, `HOST` (listen on `127.0.0.1` and that port — anything else is
refused), `SIXPANEL_SITE_HOSTS` (comma-separated), `NEXT_PUBLIC_SITE_URL` / `SIXPANEL_SITE_URL`,
database variables, your **Environment** variables (a Python app does not read `.env` files
itself; the first deploy imports them).

Django behind the panel (put in `settings.py`):

```python
import os
ALLOWED_HOSTS = os.environ.get("SIXPANEL_SITE_HOSTS", "localhost").split(",")
CSRF_TRUSTED_ORIGINS = ["https://" + h for h in ALLOWED_HOSTS]
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
```

**Settings:** **Runs with**, **App module** or own start command; **Python version** (default
**Match the project**: `requires-python` or `.python-version`); Settings → Advanced: workers
(default 2, 1–32) and gunicorn **Worker type** **Sync** (default) or **Threads** (`gthread`,
2–16 threads, default 4; workers × threads ≤ 32); **Kept between deploys**; deploy commands.
`sixpanel.json`: `python.workerClass` (`"sync"`/`"gthread"`), `python.threads`.

**Logs:** **Logs → App output**; `sudo sixpanel site <slug> logs app`.

**Typical failures:**
- "no way to start this app was found" → set **Runs with** and **App module** (or start
  command) in **Settings**, then **Build again**.
- A package fails to build (`mysqlclient`…) → **Software → Python → Build tools → Install**
  (about 250 MB), deploy again. `PyMySQL` needs nothing.
- Version never goes live, listens elsewhere → use `127.0.0.1` and `$PORT`.
- After an OS upgrade the site does not start → deploy it once (new virtual environment).

**No staging site** for Python apps.

---

## Java app

**Needs:** source (`pom.xml`, `build.gradle`/`build.gradle.kts`, or plain `.java`), or a ready
`.jar` that names its `Main-Class`.

**Create and deploy:** **Java app** → **Deploys** → drop source/ZIP, connect git, or drop a
`.jar` → **Domain & SSL**.

**Build detection:** `pom.xml` → `./mvnw`, else Maven (`-DskipTests package`; Maven installed
by itself when needed); Gradle → `./gradlew` (`bootJar` for Spring Boot); a Gradle project
without its wrapper is refused; plain `.java` → `javac`; a ready JAR runs as it is (a library
JAR is refused).

**How it runs:** `java -Xmx… -jar …` as the website's account; heap = 70% of the website's
memory setting. Must answer within **Start time allowed** (default 180 s). Spring Boot, Quarkus
and Micronaut are told `127.0.0.1` and the port; other servers must listen on `HOST` and
`PORT`. With a database: `SPRING_DATASOURCE_URL/USERNAME/PASSWORD` and
`JDBC_DATABASE_URL/USERNAME/PASSWORD`. Builds get `JAVA_TOOL_OPTIONS` pointing temp files at
the website's `tmp/` (the log line `Picked up JAVA_TOOL_OPTIONS` is expected).

**Settings:** build command, JAR to run (`target/app.jar`), **JVM options** (not `-Xmx`),
program arguments, deploy commands, kept paths, **Java version** (otherwise the oldest
installed LTS that satisfies the project; installed by itself if none), main class under
Advanced.

**Typical failures:** stopped before it answers → raise **Start time allowed** or memory;
"this Gradle project has no Gradle wrapper" → `gradle wrapper`, commit, deploy. Cancel only
before the build starts.

**No staging site** for Java apps.

---

## Reverse proxy

**Needs:** the target address (`http://` or `https://`, name or IP, port, optional path).

**Create:** **Reverse proxy** → name, optional address, **Send visitors to**, **Host header**
(**Automatic** is right almost always) → opens on **Domain & SSL**.

**How it runs:** nothing runs on the server; nginx answers on the domain with HTTPS and passes
requests on. No Deploys, Database, Environment or Cron jobs pages; no staging site. Settings
live on its **Reverse proxy** page: websockets (on by default), connect/answer timeouts,
largest upload, buffering (turn off for streams/SSE), certificate check and SNI for
`https://` targets, **Refuse requests for .env, .git and similar files**, extra request headers
(names that look like keys/tokens/passwords/cookies are kept secret, root-readable, never shown
again), **Ask every visitor for a user name and password** (basic auth; with no user yet, every
visitor is refused), short cache. **Test the target** sends one request and reports status,
time and certificate. **Look the name up again** re-resolves a name target (also done every
five minutes). A port of another website on this server is followed across its deploys.

**Refused targets:** `169.254.169.254` and names that lead to it, SixPanel's own port, nginx
ports 80 and 443 on this server, non-web ports (SSH, mail, DNS), the website's own domain.

**The app behind receives:** `X-Forwarded-For`, `X-Forwarded-Proto: https`,
`X-Forwarded-Host`, `X-Real-IP`.

**Typical failures:** 502 → **Test the target** (name does not resolve, remote firewall, app
stopped); 403 "has no users yet" → add a user or turn the login off.

Owner only: a temporary login can test it and look the name up, nothing else.

---

## Docker app (optional component)

**Needs:** Docker installed first: **Software → Docker → Install** (owner; Ubuntu 26.04, Ubuntu
24.04 or Debian 13, amd64 or arm64; 1 GB memory and 4 GB disk for Docker; on Ubuntu the
**universe** archive — `sudo add-apt-repository universe` — if the install says so).
SixPanel itself and every other kind never run in containers.

**Create:** **New → Website → Docker app**, then:
- **Sample app** (64 MB at most) to see it work;
- **Your own compose file** — paste `docker-compose.yml` (and its `.env`), name the
  **service** the domain goes to and its **container port**;
- **Supabase** or **BillionMail** (one-click apps, listed on **Software → Docker → One-click
  apps** with whether they can run here).

**How it runs:** folder `/var/www/_sites/<name>/compose/` (root only); containers
`sp-<name>-<service>-1`; nginx passes the domain to `127.0.0.1:<port>` (one port between 7100
and 7999). All containers share one memory ceiling (**Settings**). Its page tabs: **App**
(services, **Start**, **Stop**, **Restart**, **Update images**), **Environment** (secrets
`****`; **Save and restart**), **Compose file** (**Check**, **Save and start**), **Logs**,
**Settings**. No Deploys, Database, PHP, Cron jobs, Files or Terminal page.

**A compose file is refused when it asks for:** privileged containers; host network, pid, ipc
or hostname; devices/GPUs; another runtime; disabled security profiles; extra capabilities
beyond `SYS_NICE`, `IPC_LOCK`, `SYS_RESOURCE`; any server folder mounted (including the Docker
socket) — mounts must be inside the app's folder; its own `.env` mounted; another app's network
or volume (`external: true`, hand-written `name:`, volume driver options); `include:`,
`extends` from another file, `env_file` outside its folder; a port on every address (write
`127.0.0.1:8080:80`, or switch on **Publish ports the file gives no address on this server
only**).

**Supabase:** needs 4 GB memory (refused below 3,500 MB), about 1.8 GB free, 8 GB disk. Studio
at `https://<domain>/` (user `supabase`, password under **Show**). API URL
`https://<domain>`; **anon** key for browsers, **service_role** for server code only. Postgres
on `127.0.0.1` only. Sign-up emails fail until SMTP is set on Environment (`SMTP_USER`,
`SMTP_PASS` with SixPanel Email; else also `SMTP_HOST`, `SMTP_PORT`) or
`ENABLE_EMAIL_AUTOCONFIRM=true`. Connect a Node.js/Python/Java/PHP website through its
**Environment** → **Supabase** card. **Move from Supabase Cloud to this server** copies a Cloud
project into a new Supabase app (Edge Functions, secrets, pg_cron, Auth settings and custom
roles are not moved).

**BillionMail:** email marketing with its own mail server. Refused while SixPanel Email is
installed, while anything answers on 25/465/587/993/995, or if one already runs. Needs 2 GB
memory and 4 GB disk; mail host needs a DNS-only A record (create it yourself) plus MX, and a
PTR from the provider. Opens ports 25, 465, 587, 993, 995 to the internet. Dashboard and
password under **Show**; webmail at `https://<domain>/roundcube/`. `.env` values: letters,
digits and `. _ / : @ % + , ~ ^ -` only.

**Backups** include the app folder, named volumes and (Supabase, BillionMail) their Postgres.
**Delete** removes containers, networks and volumes (data); images stay until **Clean up**.

**Typical failures:** "Docker is not installed on this server" → install it; package lists
error → add universe; compose refused → each line says what to change, **Check** retries;
"being updated" → stopped or still starting; slow/restarting under load → raise the memory
ceiling.

---

## Create with AI

A Next.js website Tia writes in chat (**Build with AI** page), run like a Node.js app.
**Asking Tia needs SixPanel Pro**; without it, the site stays live and History, Undo,
**Publish**, preview controls and git still work. Needs an AI provider on **AI → Providers**
(a model good at tool calling). **Publish** runs `next build` and goes live only when the new
release answers; the kept releases (3 by default, 1–10 per website) on **Deploys** for rollback. The instant preview on a
`sixpanel.dev` address needs the panel connected to an AllsWeb account whose plan includes test
addresses. Keep the code in git with a token that can push (GitHub: fine-grained,
*Contents: read and write*). No upload form; no staging site; not moved to another server.

---

## Runtimes: PHP, Node.js, Python, Java versions

| Runtime | Where (panel, owner) | Per website | Notes |
|---|---|---|---|
| PHP | **Server** → **PHP** tab → **Install another PHP version** (about 6–9 MB download, 25–40 MB disk each); **Use for new projects**; **Manage** (ionCube, Xdebug, OPcache, patches) | **PHP** page → **PHP version** → **Apply** | Extra versions come from packages.sury.org. Remove is held while anything uses the version. ionCube/Xdebug are per version, not per site. 6amMart stays on the server's own PHP |
| Node.js | **Server** → **Node.js** tab → **Download another Node.js version** or **Or a specific version** (about 20–32 MB download, 140–210 MB disk); **Updates** (**Check for updates**, **Update**, **Hold**, **Skip this release**); **Websites and their Node.js** → **Move** | **Settings** → **Node.js version** → **Build with this version** | Downloads checked against nodejs.org signed checksums. The server's own Node.js moves only with a SixPanel update |
| Python | **Software → Python** → **Versions** (python-build-standalone, SHA-256 checked, about 100 MB each), **Build tools** | **Settings → Python version** (or **Match the project**) | Server's own: Ubuntu 26.04 = 3.14, Ubuntu 24.04 = 3.12, Debian 13 = 3.13. A patch update replaces the folder in place |
| Java | **Software → Java** → **Install** / **Remove** (distribution's LTS OpenJDK) | **Settings → Java version** | Installed by itself when a build needs one |

A version change never moves a running release silently: the next build uses it, and a
rollback runs on the version that release was built with.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| Wrong page served (static/PHP) | document root guessed wrong | **Settings** → document root |
| Node.js build waits forever | address not answering over HTTPS yet | finish **Domain & SSL** |
| App refused at go-live, "listens on another address" | own start command binds `0.0.0.0` or a fixed port | bind `127.0.0.1:$PORT` |
| Python: "no way to start this app was found" | detection failed | set **Runs with**/**App module**, **Build again** |
| Python package build error | no build tools | **Software → Python → Build tools → Install** |
| Java stopped before it answers | slow start / low memory | raise **Start time allowed** or memory |
| Gradle refused | no wrapper | add `gradle wrapper`, commit |
| Reverse proxy 502 | target unreachable from the server | **Test the target** |
| Reverse proxy 403 "has no users yet" | login on with no users | add a user or turn login off |
| Docker compose refused | forbidden option | follow each line, **Check** again |
| WordPress sends no mail | `mail()` off, no SMTP plugin | install an SMTP plugin with a mailbox |
| PHP version change "did not answer" | new pool failed test | website unchanged; check **Server → Health** |
| Redis choice greyed under Sessions | Redis not added/stopped, or extension missing | add Redis on **Database**; **Start Redis**; reinstall the PHP version |

## Ask the user first

- Creating a website with a web address (writes a DNS record when the domain is in a
  Cloudflare account added to the panel).
- Deleting a website, a Docker app (deletes its volumes = data), Redis (**Remove Redis**), a
  runtime version.
- Installing Docker, Apache, Python build tools, PHP/Node/Python/Java versions (server-wide
  software, disk use).
- Turning on `mail()`/sendmail, ionCube or Xdebug (whole PHP version), switching Sessions
  (signs everyone out once).
- BillionMail (opens mail ports to the internet; DNS records and PTR).
- Supabase Cloud migration, keys, passwords: the user types secrets into the panel's hidden
  fields; **Show** reveals and is logged in Activity.
- Changing a reverse proxy target, its secret headers or login.

## Limits and facts

- Supported OS: Ubuntu 26.04, Ubuntu 24.04, Debian 13 (Docker: amd64 or arm64).
- Folder `/var/www/_sites/<short id>`, account `site-<short id>`; live release `current/`
  (static, Node.js, Python, Java, Create with AI).
- Releases kept for rollback: 3 by default, 1–10 per website (Settings → Advanced or
  `releases.keep`) (static, Node.js, Python, Java, Create with AI);
  WordPress keeps three restore points; PHP updates in place.
- Python workers 1–32 (default 2); threads 2–16 (default 4); workers × threads ≤ 32.
- Start time allowed: default 90 s (Node.js, Python), 180 s (Java). Stop: Node.js 15 s grace
  (systemd limit 20 s), Python up to 20 s, Java up to 30 s.
- Java: heap 70% of memory setting.
- Node.js processes: Auto up to 8; needs Node.js 22.12+. Page cache keeps pages 10 s.
- Docker app ports 7100–7999 on `127.0.0.1`; container logs capped 10 MB × 3.
- Redis per website: 16–1024 MB (starts at 64 MB); unix socket only.
- Staging sites: WordPress, Laravel app, static website only (not Python, Java, Docker, reverse
  proxy; Node.js/other PHP only through AI Coding, SixPanel Pro).
- Move to another server (**Migration**): static, Node.js, PHP, WordPress. Not Create with AI
  or staging sites.
- A website is deleted at once (no seven-day window, unlike a 6amMart project).
