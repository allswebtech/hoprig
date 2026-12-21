# sixpanel.json: the project descriptor

## When to use this

- The user wants a website's whole setup (build, start, variables, cron jobs, databases,
  domains, PHP settings, web rules) to live in its own repository and come with every deploy.
- A deploy stopped at **Read the project**, or its log names a `sixpanel.json` key.
- A variable is reported missing, a cron job or deploy command must change, or the app moves
  to SixPanel from Vercel, Netlify, Railway, Render, Fly.io or Heroku.
- The user wants to copy a website's setup to another server (Export, then Create from it).

**Not for:** a 6amMart shop (its setup stays on its own pages; a `sixpanel.json` in a shop's
code is reported in the update log and nothing of it is applied — see `6ammart.md`), a Docker
app, a reverse proxy, or a Create with AI website (none of them reads the file).

It applies to these website kinds only: static website, Node.js app, PHP website, WordPress,
Python app, Java app.

## Before you start

You need:

- The website's repository (or the folder/ZIP the user uploads), and its kind.
- Which secrets the app needs. Never write a secret value anywhere: you only name it.
- Whether the website already exists on the server, or is to be made from the file.

Ask the user:

- Which names are secrets (they go in `env.required` or `env.generate`, never a value).
- Which domains are production and whether this server should take them over.
- Whether a database, Redis, Memcached, Varnish, Apache or Vhost directives are wanted: each
  is made only after a yes (see "Who says yes").

Access, by task:

| Task | Where |
|---|---|
| See what the next deploy would change, without deploying | Panel: website **Overview** → **sixpanel.json** card → **Check sixpanel.json** |
| Approve settings changes of an update | Panel: **Deploys → Update** (ticked lines), or the bell at the top of the panel |
| Deploy a git or npm website over SSH | `sudo sixpanel site <slug> deploy` (asks first; `--yes` skips) |
| Read releases and recent jobs | `sudo sixpanel site <slug> history [-n N]` |
| Read logs | `sudo sixpanel site <slug> logs [app\|access\|error\|php\|slow\|applog\|wpdebug] [-n N] [--since 15m] [--grep RE]` |
| Set a secret value | Panel: website **Environment** page, or `sixpanel site <slug> env set NAME` with the value on stdin (below) |
| Check an uncommitted file | `sixpanel appfile check` as the project's own account (Pro only on a server before 1.6.0, see step 3), or the MCP tool `check_sixpanel_json` |

## Where the file lives and its format

- Name `sixpanel.json`, at the **top** of the website's files: the root of the git repository,
  or the top of the ZIP or folder uploaded. A monorepo has no per-app key: the file sits at the
  top and its commands name the app folder.
- Strict JSON: no comments, no trailing commas, only `"` quotes. At most 64 KB, nested at most
  8 deep. It must be a plain file: a link or a folder at that name is refused.
- `"version": 1` is required. Every other key is optional.
- Keep `"$schema": "https://installer.allsweb.net/sixpanel/sixpanel.schema.json"` so editors
  check keys as they are typed. SixPanel never reads `$schema`.
- The file is never served to visitors: `sixpanel.json` answers 404 from the website's address.
- A website with no `sixpanel.json` deploys exactly as it always did.

Smallest file (changes nothing; SixPanel still detects build and start commands):

```json
{ "$schema": "https://installer.allsweb.net/sixpanel/sixpanel.schema.json", "version": 1 }
```

## How a deploy reads it

Every deploy (git push, **Deploy now**, an upload, files sent by the API, Tia or an MCP client)
reads the new version's file after its files arrive and before anything of them runs:

1. **Checked.** Invalid JSON, another `version`, or a value of the wrong kind (a two-line
   command, a folder outside the project, a bad cron schedule, a value past the account's
   package) **stops the deploy before anything changes**; the live version keeps serving and the
   log names the key. An **unknown key is only a warning**, never a stop.
2. **A runtime it needs** is installed (with the owner's yes or `runtime.autoInstall`), or the
   deploy stops and asks in the bell.
3. **What the app needs before it is built**: a database, the website's Redis or its Supabase is
   made now, once it has its yes. One still waiting for its yes stops the deploy; so does an
   `env.required` variable with no value. A PHP or WordPress website does not stop for either:
   it goes on and the log names what is missing.
4. **Install and build** in a new release folder with the file's commands (or the detected
   ones), `build.env` and `build.memoryMb`. Then `hooks.afterBuild`, then `hooks.deploy`.
5. **Go live.** The new version starts and must answer `health.path`. Only then are visitors
   moved to it.
6. **Settings** the update's ticked lines say are applied (on a first deploy, the whole file).
   What a push, an upload or Tia would change waits in the bell. Domains and other "asked once"
   items are made now, each with its yes.

A deploy that fails changes **nothing** the file asked for. Things that stay after a stop: a
runtime installed in step 2, a database made in step 3, a secret `env.generate` made, and
whatever a deploy command changed (a migration stays).

A PHP or WordPress website is updated **in place** (no release folder): if a step fails after
**Put the files in place**, **Put back what was there before** restores the old files; what a
deploy command changed elsewhere (the database) stays.

Every deploy log has one **sixpanel.json** section: each change as a line, each cron job
added/changed/removed, each ignored key and why, each missing variable, each warning.

## Who says yes (the three kinds of key)

- **With the code** (every deploy, no question): build/install/start commands, runtime, `root`,
  `build.*`, `hooks.*`, `health.path`, `env.required`, `env.generate`, `keep`, `web.spa`,
  `web.notFound`, `web.frontController`, `node.mode`, `python.server` and similar. **Update**
  lists the change without a tick. To keep the old value, do not update.
- **A setting of the website** (each update asks: a ticked line): memory, processes, PHP
  settings, cron jobs, env defaults, headers, redirects, rewrites, releases kept. On **Deploys →
  Update** each change is a ticked line (`Memory (MB): 512 MB → 1024 MB`); untick to keep the
  current value. A line that turns `APP_DEBUG` on starts unticked. A line unticked last time says
  "kept last time" and starts unticked.
- **Asked once: a yes for this value**: `domains`, `databases`, `redis`, `supabase`, `saas`,
  `cache.memcached`, `cache.varnish`, `web.server`, `web.nginx`, `php.mail: true`, and a runtime
  the server lacks. Nothing is made before a yes. A changed value asks again. Taking it out of the
  file **never removes** what it made (the Overview card links to the page that removes it).
- **Never, whoever says yes**: firewall, SSH and FTP, Cloudflare, the panel's own settings,
  another website, a secret's value, anything past the account's limits. Such keys (`firewall`,
  `cloudflare`, `ssh`, `secrets`, `sites` …) are read and listed as ignored with the page where
  they are set.

Who deployed decides what applies:

| The deploy | What happens to settings |
|---|---|
| The owner's own press on **Update** / **Update now** | Ticked lines apply when the new version is live; the press is the yes. |
| A website's first deploy | The whole file applies; "asked once" items still wait for their yes. |
| A git push, an upload, files sent by the API, **Pull first**, **Commit and push**, a staging promote | Code goes live; every setting waits in the bell (one card per deploy). **Apply these settings** on Update, or a yes in the bell, applies them from the live version with no rebuild. |
| `sixpanel site <slug> deploy` | Same as a git push: settings wait in the bell. |
| An account | PHP settings, PHP workers and PHP extensions are not applied (owner's), listed as ignored. |
| A temporary login | No environment variable added; PHP settings, workers and sessions not changed. Never a yes. |
| Tia or an MCP client | Applies only what her tools may change unasked; `php.settings`, `php.pool`, `php.sessions`, `java.jvmOptions`, `java.args`, a new or changed `cron` job, and `env.defaults` that switch a Laravel app's debug pages on wait in the bell. A runtime is never installed without the owner's yes, `autoInstall` or not. Tia and MCP **never** say yes. |
| **Build again** | Rebuilds that version's files with that version's file; keeps every value kept on its update. |
| A rollback | Runs the earlier version with what its own file set and the choices made when it went live. Settings change when **Make live** is pressed. |

Who may approve "asked once" items: the server's owner, any line. An account, on its own
website: a domain, a database (one without a PostgreSQL setup) and its Redis; a reseller on its
users' websites. Memcached, Varnish, Apache, Vhost directives, PHP `mail()`, a runtime install,
`redis.memoryMb`, `supabase`, `saas`, and a PostgreSQL database with setup keys are the **server
owner's alone**. Vhost directives and PHP `mail()` are never pre-ticked: read them, then tick.

**No** in the bell, or **Skip it on this server** on Update, is kept for that line until the
file changes it. A domain whose names point at another server is not asked in the bell and is
never ticked on Update: approve it only on the server that should take it over.

## Steps

1. **Write or edit the file** at the repository root. Start from a recipe below. Name secrets in
   `env.required` (typed by the user) or `env.generate` (made on the server). Put migrations in
   `hooks.deploy`, never before the build.
   **Verify:** it parses:
   `node -e "JSON.parse(require('fs').readFileSync('sixpanel.json','utf8'))"` exits 0, and every
   key is in the tables below.

2. **Check the secret rule.** No name ending `_SECRET`, `_KEY`, `_TOKEN` (or `SECRET`, `KEY`,
   `TOKEN`), holding `PASSWORD`/`PASSWD`/`_PRIVATE`, starting `PRIVATE_`, or `DATABASE_URL` may be in
   `env.defaults`. Public-by-design keys named like keys (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, a Stripe
   publishable key) go in `env.optional` or `env.required`.
   **Verify:** `grep -nE '"[A-Z_]*(_SECRET|_KEY|_TOKEN|PASSWORD)"\s*:' sixpanel.json` finds nothing
   inside `env.defaults`.

3. **Check it against the server before committing**, using one of:
   - Panel: website **Overview** → **sixpanel.json** card → **Check sixpanel.json** (reads the
     newest commit of the branch, or the last upload — so this checks a committed file).
   - As the project's own account (only when the owner switched on **Let an agent work on the
     server itself** on the project's **AI agent** page; SixPanel Pro), in the folder holding the
     file: `sixpanel appfile check` (or `sixpanel appfile check other.json`;
     `sixpanel appfile check --committed` for the committed one). Exit code is non-zero while the
     next deploy would stop on the file, so `sixpanel appfile check && git commit` commits only a
     file that works.
   - An MCP client: the `check_sixpanel_json` tool, which takes the file's text.
   **Verify:** the check prints valid, lists what would change, what is ignored and why, and which
   variables are still missing.

4. **Commit and push** to the branch the website deploys (see **Deploys → Change git connection**
   for which branch that is). A different `source.branch` in the file is only logged; it never
   switches the branch.

5. **Deploy.** Preferred: ask the user to open **Deploys → Update**, read each line, untick what
   they want to keep, and press **Update now** (this is their yes). A push with push-to-deploy on,
   or `sudo sixpanel site <slug> deploy --yes`, also deploys, but every settings change then waits
   in the bell.
   **Verify:** `sudo sixpanel site <slug> history -n 3` shows the new release live; the deploy log's
   **sixpanel.json** section lists the changes and nothing missing.

6. **Fill missing secrets** the log names. Ask the user to type them on the website's
   **Environment** page (or press **Type the missing values** on **Deploys**). Over SSH, read the
   value without echo and pipe it:
   `read -rs VALUE && printf %s "$VALUE" | sudo sixpanel site <slug> env set APP_SECRET`
   (never put the value on the command line or in chat). Then deploy again.
   **Verify:** `sudo sixpanel site <slug> env` lists the name; the Overview card shows no missing
   variable.

7. **Tell the user what waits for their yes**: every item in the bell or under **Waiting for your
   yes since …** on Update. Never say a domain, database or cache exists before that yes.
   **Verify:** the Overview card's "waiting" list is empty after they approve; a second deploy of the
   same file shows no ticked line on **Update**.

## Every key

Legend for **When**: *code* = each deploy, with the code; *ask* = each update asks (ticked line);
*once* = asked once, a yes for this value; *read* = read and checked each deploy, writes nothing;
*made* = read only when a website is made from the file.

### The file and the source

| Key | Type / limits | For | When | Notes |
|---|---|---|---|---|
| `version` | `1` | all | read | Required. |
| `$schema` | text | all | never read | Editor only. |
| `kind` | `static` `node` `php` `wordpress` `python` `java` | all | read | A website of another kind is never converted: the deploy stops naming both. |
| `name` | text | all | made | Name of a website made from the file. |
| `source.git` / `source.branch` / `source.autoDeploy` | text / text / bool | all | made | Never a token. A token or deploy key is typed in the Create dialog or **Deploys → Change git connection**. |
| `source.npm` / `source.version` / `source.registry` / `source.autoDeploy` | text / text (default `latest`) / `https://` URL / bool | Node.js | made | A prebuilt npm package; nothing built on the server. Token typed in the panel, never in the file. |
| `source.wp` | `{ "dir", "activate" }` | WordPress | made | A theme or plugin repository; `activate` defaults `true`. |

### Runtime

| Key | Type | For | When | Notes |
|---|---|---|---|---|
| `runtime.node` | text, e.g. `"26"` | static (built), Node.js | code; missing on server: once (owner) | Newest installed of that line. |
| `runtime.php` | text, e.g. `"8.4"` | PHP, WordPress | code; once (owner) | A website whose PHP sessions are in Redis never moves PHP version. |
| `runtime.python` | text, e.g. `"3.13"` | Python | code; once (owner) | |
| `runtime.java` | text, e.g. `"21"` | Java | code; once (owner) | That version, else oldest installed newer one. |
| `runtime.autoInstall` | bool, default `false` | all | read | `true`: a missing runtime installs without asking at the owner's own deploy or a push to the owner's own website. Never on an account's website, never on a Tia/MCP deploy. Only versions the **Software** page offers. |

### Build, start, deploy commands

| Key | Type / limits | For | When | Notes |
|---|---|---|---|---|
| `build.install` | text | Node.js, Python | code | Never `--allow-scripts` (npm 11 fails with `EALLOWSCRIPTS`). Use `npx --yes pnpm@<exact> …`, never bare `pnpm` (Node.js 25+ ships no corepack). |
| `build.command` | text | static (built), Node.js, Java | code | A migrate tool before the build is warned about, never refused. |
| `build.output` | text | static, Node.js, Java | code | Served folder (static), build output (Node.js), the JAR (Java, e.g. `target/app.jar`). |
| `build.memoryMb` | 512–65536 | static (built), Node.js | code | What the build needs; the panel plans swap and heap for it. Not a limit. Held to 3× server memory. |
| `build.env` | object, ≤ 50 names | static (built), Node.js | code | Build-only variables. Ignored (listed with reason): `NODE_ENV`, `NODE_OPTIONS`, `PATH`, `HOME`, `USER`, `TMPDIR`, build caches, `LD_…`, `GCONV_PATH`, `GLIBC_TUNABLES`, `MALLOC_…`, `BASH_ENV`, secret-looking names or key-looking values. The website's own variable wins. |
| `start` | text | Node.js, Python | code | Leave out for Next.js `output: 'standalone'`. |
| `root` | text | static (not built), PHP | code | Served folder, e.g. `public`. |
| `hooks.afterBuild` | text | static (built), Node.js, PHP, Python, Java | code | Runs as the website after the build (PHP: after composer) before going live. Failure stops the deploy. |
| `hooks.deploy` | list, ≤ 20 | Node.js, PHP, Python, Java | code | The Settings page's **Commands after each deploy**. **Migrations go here.** |
| `keep` | list, ≤ 30 | Node.js, PHP, Python, Java | code | Kept between deploys (a folder ends in `/`). Node/Python/Java: in the website's `data/` folder, carried by backups. PHP: left in place. |

### Variables

| Key | Type / limits | For | When | Notes |
|---|---|---|---|---|
| `env.required` | list, ≤ 200 | static (built), Node.js, PHP, Python, Java | read | Missing value stops the deploy before its build (PHP/WordPress: logged only). A name the panel fills, or one the app's own `.env`/`.env.production` really gives, never stops it. |
| `env.optional` | list, ≤ 50; each a name or `{ name, about (≤200 chars), group, pattern, link }` | same | read | Empty = feature off. Never stops a deploy. Partly filled group or pattern mismatch = warning. A name may not also be in required/generate/defaults. |
| `env.defaults` | object, ≤ 100 | same | ask (owner or account) | Non-secret values, set only where the website has none. `${SITE_URL}` (`https://` + primary address) and `${SITE_HOST}` are filled in Node.js, Python, Java apps. PHP: written as `.env` lines. Static: build variables (public). |
| `env.generate` | list, ≤ 50 | Node.js, PHP, Python, Java | code | Secrets made fresh where none exists (also fills an empty `APP_KEY=`); kept from then on. Value shown only on **Environment**. Never one that seals data. |

### Cron jobs

| Key | Type | For | When |
|---|---|---|---|
| `cron` | list, ≤ 50 jobs including the website's own | all but static | ask (owner or account) |

Each job: `name` (lower-case letters, digits, dashes; unique), `schedule` (five fields, or
`@hourly` `@daily` `@weekly` `@monthly` `@yearly`, or `@always` = keeps running, restarted on
exit), exactly one of `command` (runs as the website in its live version) or `path` (GET of the
website's own address; cannot be `@always`), optional `"enabled": false`.

- A `path` job sends `Authorization: Bearer <CRON_SECRET>` when the website has `CRON_SECRET`, and
  `User-Agent: SixPanel-Cron/1`. Answer must be 2xx. Redirects to the website's own names are
  followed (3 hops max).
- Node.js/Python/Java: asked on the server at the live version, even before a domain; not while
  the app is stopped. PHP/WordPress: asked through the web server at its domain, so it needs the
  domain with HTTPS.
- The file's list is the list: jobs added, changed, removed per ticked line. A hand-made job is
  never touched, even with the same name. A later version with no file removes the file's jobs. A
  rollback brings back that version's jobs.
- Command length: 2000 characters for a cron command, 500 for other commands.

### How the app runs

| Key | Type / range (default) | For | When |
|---|---|---|---|
| `node.mode` | `server` `static` | Node.js | code |
| `node.memoryMb` | 128–65536 | Node.js | ask (heap = ¾) |
| `node.processes` | 1–16 or `"auto"` (1) | Node.js | ask. Keep `1` if the app holds sessions, websockets or timers in memory. `auto` = min(cores, memoryMb/512), max 8. |
| `node.pageCache` | bool | Node.js | ask. Public pages kept 10 s for cookie-less visitors. |
| `python.server` | `gunicorn` `uvicorn` `custom` | Python | code |
| `python.appModule` / `python.settingsModule` | text | Python | code |
| `python.collectstatic` | bool (`true`) | Python | code |
| `python.memoryMb` | 128–65536 | Python | ask |
| `python.workers` | 1–32 (2) | Python | ask |
| `python.workerClass` | `sync` `gthread` (`sync`) | Python | ask |
| `python.threads` | 2–16 (4); workers × threads ≤ 32 | Python | ask |
| `python.startTimeoutSec` | 15–900 (90) | Python | ask |
| `java.mainClass` | text | Java | code |
| `java.memoryMb` | 128–65536 | Java | ask (heap follows) |
| `java.jvmOptions` | text, one line, no `-Xmx` | Java | ask |
| `java.args` | text, one line | Java | ask |
| `java.startTimeoutSec` | 15–900 (180) | Java | ask |
| `health.path` | text, e.g. `/api/health` | Node.js, Python, Java | code. Must answer before visitors move. |
| `releases.keep` | 1–10 (3) | static, Node.js, Python, Java | ask |

### PHP

| Key | Type | For | When | Who |
|---|---|---|---|---|
| `php.settings` | object: `memory_limit`, `upload_max_filesize`, `post_max_size`, `max_execution_time`, `max_input_time`, `max_input_vars`, `display_errors`, `short_open_tag`, `timezone`, `allow_url_fopen`, `session_lifetime` | PHP, WordPress | ask | server owner |
| `php.extensions` | list, ≤ 60 (only ever turned on) | PHP, WordPress | ask | server owner |
| `php.pool` | `pm` (`ondemand` `dynamic` `static`), `max_children` 1–200, `idle_timeout` 5–600, `max_requests` 50–100000 | PHP, WordPress | ask | server owner |
| `php.sessions` | `files` `redis` (Redis needs the website's own Redis; switching signs everyone out once) | PHP | ask | owner or account |
| `php.mail` | bool: `false` each update asks; `true` asked once | PHP, WordPress | ask / once | server owner |

### Web rules and caches

| Key | Type / limits | For | When |
|---|---|---|---|
| `web.spa` | bool | static | code |
| `web.notFound` | text or `null` | static | code |
| `web.frontController` | bool | PHP | code |
| `web.maxBodyMb` | 1–4096 (16 static, 64 others) | static, Node.js, Python, Java | ask. PHP: use `php.settings.upload_max_filesize`. |
| `web.headers` | list ≤ 10 of `{ name, value }` or `{ name, remove: true }`, optional `always: false` | all | ask. Never `Set-Cookie`, `Strict-Transport-Security`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` (deploy stops). |
| `web.redirects` | list; `from`, `to`, `status` 301/302/307/308 (301), `match` `exact`/`prefix`/`regex`, `keepQuery` | all | ask. Replaces the website's redirects. |
| `web.rewrites` | list; `from`, `to`, `match` | all | ask. Redirects + rewrites ≤ 25. |
| `web.blockPaths` | list ≤ 20 | PHP | ask. 404 before PHP. |
| `cache.page` | bool | WordPress | ask. On turns Varnish off for the site. |
| `cache.brotli` | bool | all | read. Brotli is server-wide (**Software → Brotli**). |
| `cache.varnish.purgeOnDeploy` | bool (`true`) | all but static | ask (server owner) |
| `wordpress.security` | `{ xmlrpc, userEnum, loginLimit, fileEdit }` | WordPress | ask |
| `web.server` | `nginx` `apache` (Apache must be installed) | PHP | once (server owner) |
| `web.nginx` | `{ "server": [lines], "locations": { "root", "php", "app": [lines] } }`, ≤ 300 lines; needs the website's HTTPS first | all | once (server owner) |

Redirects and rewrites accept `"when": { "type": "uri"|"query"|"host"|"country"|"device", "op":
"eq"|"ne"|"re"|"nre", "value": … }` and `"enabled": false`.

### What it makes (asked once)

| Key | Shape | For | Who says yes |
|---|---|---|---|
| `domains` | list ≤ 50 of `{ name, primary, www, redirectTo }` | all | owner or account. HTTPS the panel's way; a name not pointing here yet connects itself once it does. `redirectTo` names the primary. |
| `databases` | list ≤ 11 of `{ engine: mariadb\|postgres\|mongodb\|mssql, name: 1–16 lower-case letters/digits starting with a letter, env }` | Node.js, PHP, Python, Java | owner or account; with PostgreSQL setup keys: server owner. First is `site_<website>`, others `site_<website>_<name>`. Made **before** the build. Password never in file, log or answers. PHP: address written to `.env`, plus Laravel `DB_*` lines for the first database. |
| `redis` | `true` or `{ env (default REDIS_URL), memoryMb 16–1024 }` | all but static | owner or account; `memoryMb` is a separate owner line |
| `supabase` | `{ use: "<Supabase app on this server>", env: { url, anon, service, db } }` | Node.js, PHP, Python, Java | server owner. Make the Supabase first (**Projects → Create → Docker app → Supabase**). Never Supabase Cloud. |
| `saas` | `{ domains: true, maxDomains 1–20000 (1000), cloudflare: { target } }` | Node.js, Python, Java | server owner; `saas.cloudflare` is its own owner yes |
| `cache.memcached` | `true` or `{ memoryMb }` | all but static | server owner |
| `cache.varnish` | `{ enabled, ttl }` | all but static | server owner |

PostgreSQL database extras (any of them makes the line the server owner's): `locale`
(`icu:<lang>-<REGION>`, only at creation), `extensions` (trusted modules, PostGIS, etc.;
`name@schema`), `extensionSchema`, `apiRoles: "supabase"` (`anon`, `authenticated`,
`service_role`), `app: { env, statementTimeout, lockTimeout }` (a second login role
`<owner>_app`; once set, **the running app and cron jobs no longer get the owner's address** —
run migrations only in build/hooks/deploy commands), `settings` (`timezone`, `search_path`,
`statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`,
`default_text_search_config`), `rlsAutoEnable` (`true` or list of schemas).

Renaming only a database's `env` (e.g. `DATABASE_OWNER_URL` → `DATABASE_URL`) needs no yes and
never makes a second database.

### Never in the file (stays on its page)

Laravel configuration cache (**Caching**; SixPanel decides it per app), WordPress debug and
maintenance mode, extra database users and passwords, backups, SSH and FTP users, firewall,
Cloudflare, another website. Misnamed keys (`domain`, `ssl`, `database`) are pointed at the right
key in the log.

## Recipes

Each is a complete file. Change names, then run **Check sixpanel.json** first.

**Next.js + PostgreSQL** (`output: 'standalone'`):

```json
{
  "$schema": "https://installer.allsweb.net/sixpanel/sixpanel.schema.json",
  "version": 1,
  "kind": "node",
  "runtime": { "node": "26" },
  "build": {
    "install": "npx --yes pnpm@12.16.1 install --frozen-lockfile",
    "command": "npx --yes pnpm@12.16.1 run build",
    "memoryMb": 4096,
    "env": { "NEXT_TELEMETRY_DISABLED": "1" }
  },
  "start": "node .next/standalone/server.js",
  "node": { "mode": "server", "memoryMb": 1024 },
  "health": { "path": "/api/health" },
  "releases": { "keep": 3 },
  "hooks": { "deploy": ["node scripts/db.mjs up"] },
  "databases": [
    { "engine": "postgres", "name": "app", "env": "DATABASE_URL", "app": { "env": "APP_DATABASE_URL" } }
  ],
  "env": {
    "required": ["APP_SECRET"],
    "generate": ["CRON_SECRET"],
    "optional": [
      { "name": "NEXT_PUBLIC_TURNSTILE_SITE_KEY", "group": "turnstile", "about": "turns on the Turnstile check on sign-up" },
      { "name": "TURNSTILE_SECRET_KEY", "group": "turnstile" }
    ]
  },
  "cron": [{ "name": "daily", "schedule": "30 0 * * *", "path": "/api/cron/daily" }],
  "domains": [{ "name": "www.example.com", "primary": true }, { "name": "example.com", "redirectTo": "www.example.com" }]
}
```

Use the project's own `packageManager` version in `pnpm@…`. Leaving `build` and `start` out
entirely also works for Next.js: SixPanel reads them from the project.

**Static site (Vite or Astro):**

```json
{
  "version": 1,
  "kind": "static",
  "runtime": { "node": "26" },
  "build": { "command": "npm run build", "output": "dist" },
  "web": { "spa": true, "headers": [{ "name": "Permissions-Policy", "value": "camera=(), microphone=()" }] }
}
```

A static site has no run-time variables and no cron jobs; build values go in `build.env`.

**Node.js API with Redis and a cleanup job:**

```json
{
  "version": 1,
  "kind": "node",
  "runtime": { "node": "26" },
  "build": { "install": "npm ci", "command": "npm run build" },
  "start": "node dist/index.js",
  "node": { "memoryMb": 1024, "processes": 1 },
  "health": { "path": "/healthz" },
  "hooks": { "deploy": ["npx prisma migrate deploy"] },
  "redis": { "env": "REDIS_URL" },
  "env": {
    "required": ["SESSION_SECRET"],
    "defaults": { "NODE_ENV": "production", "LOG_LEVEL": "info", "PUBLIC_URL": "${SITE_URL}" }
  },
  "cron": [{ "name": "cleanup", "schedule": "*/15 * * * *", "command": "node dist/cleanup.js" }]
}
```

The app must listen on `process.env.PORT`.

**Laravel (PHP 8.4, MariaDB, scheduler, queue worker):**

```json
{
  "version": 1,
  "kind": "php",
  "runtime": { "php": "8.4" },
  "root": "public",
  "databases": [{ "engine": "mariadb", "name": "app", "env": "DATABASE_URL" }],
  "keep": ["storage/"],
  "hooks": { "deploy": ["php artisan migrate --force"] },
  "env": { "generate": ["APP_KEY"], "defaults": { "APP_ENV": "production", "APP_DEBUG": "false" } },
  "cron": [
    { "name": "scheduler", "schedule": "* * * * *", "command": "php artisan schedule:run" },
    { "name": "queue", "schedule": "@always", "command": "php artisan queue:work --sleep=3 --tries=3 --max-time=3600" }
  ],
  "php": {
    "settings": { "memory_limit": "512M", "upload_max_filesize": "64M", "post_max_size": "64M" },
    "extensions": ["intl"],
    "mail": false
  }
}
```

Do not add `config:cache`: SixPanel decides it per app (**Caching** shows the decision).

**WordPress theme/plugin repository:**

```json
{
  "version": 1,
  "kind": "wordpress",
  "runtime": { "php": "8.3" },
  "php": { "settings": { "memory_limit": "256M", "max_execution_time": 120 }, "extensions": ["imagick"] }
}
```

**Python (Django):**

```json
{
  "version": 1,
  "kind": "python",
  "build": { "install": "pip install -r requirements.txt" },
  "start": "gunicorn mysite.wsgi:application --workers 3",
  "env": { "required": ["DJANGO_SECRET_KEY"], "defaults": { "DJANGO_SETTINGS_MODULE": "mysite.settings" } },
  "cron": [{ "name": "clearsessions", "schedule": "0 3 * * *", "command": "python manage.py clearsessions" }]
}
```

**Java (Spring Boot):**

```json
{
  "version": 1,
  "kind": "java",
  "runtime": { "java": "21" },
  "build": { "command": "./mvnw -q -DskipTests package", "output": "target/app.jar" },
  "env": { "defaults": { "SPRING_PROFILES_ACTIVE": "prod" } }
}
```

**App published to npm (made on Projects → Create → From a sixpanel.json):**

```json
{
  "version": 1,
  "kind": "node",
  "source": { "npm": "my-app", "version": "^1.0.0", "autoDeploy": true },
  "health": { "path": "/api/health" },
  "env": { "required": ["APP_SECRET"] }
}
```

**Monorepo (pnpm workspaces, app in `apps/web`):** start with `next start` through the filter,
not a standalone server:

```json
{
  "version": 1,
  "kind": "node",
  "runtime": { "node": "26" },
  "build": {
    "install": "npx --yes pnpm@12.16.1 install --frozen-lockfile",
    "command": "npx --yes pnpm@12.16.1 --filter web build"
  },
  "start": "npx --yes pnpm@12.16.1 --filter web start",
  "node": { "mode": "server" },
  "health": { "path": "/api/health" }
}
```

## Moving from another host

| From | To sixpanel.json |
|---|---|
| vercel.json `crons` | `cron` with a `name` added and the same `path`/`schedule` |
| `installCommand` / `buildCommand` / `outputDirectory` | `build.install` / `build.command` / `build.output` |
| Vercel `headers`, `redirects` (`permanent: true` → 308, false → 307), `rewrites` | `web.headers`, `web.redirects`, `web.rewrites` |
| netlify.toml `[build.environment]`; `status = 200` redirect | `build.env`; `web.rewrites` |
| railway/render `startCommand`, `healthcheckPath`, `preDeployCommand` | `start`, `health.path`, `hooks.deploy` |
| render `sync: false` / `generateValue: true` / non-secret `value` | `env.required` / `env.generate` / `env.defaults` |
| fly.toml `release_command`, `[[vm]] memory`, worker process | `hooks.deploy`, `node.memoryMb`, a `cron` job with `"schedule": "@always"` |
| Heroku `Procfile` `web:` / `release:` / `worker:` | `start` / `hooks.deploy` / `@always` cron job |

SixPanel reads none of those files. `cleanUrls`, `trailingSlash`, `internal_port` have no key.
Keep `CRON_SECRET` the same value on the new **Environment** page so Vercel-style cron routes work.

## Export and create from a file

- **Export:** website **Overview** → **sixpanel.json** card → **Export sixpanel.json** →
  **Download sixpanel.json** or **Copy**. No secret value is written: outside secrets become
  `env.required`, app-made secrets `env.generate`, panel-given variables are left out.
- **Create:** **Projects → Create → From a sixpanel.json**: (1) paste or choose the file, or
  **Read it from a repository**; (2) **Connect the repository** (HTTPS with a token, or SSH with a
  deploy key the dialog generates; **Continue** tests the connection); (3) **What it sets up**: type
  each `env.required` secret (empty is allowed, typed later on **Environment**), fill optional
  ones, and review "What it makes". **Make the website** is the yes for the ticked items.
- Moving a website's setup to another server: Export here, Create from it there, type the secrets.

## If it fails

| Log says | Cause | Fix |
|---|---|---|
| "it is not valid JSON (…) — strict JSON, no comments" | Comment, trailing comma, wrong quote | Fix at the line/column given; re-check; deploy again. |
| `"version" is 2 — this panel reads version 1` | Wrong version | `"version": 1`. |
| "sixpanel.json is a link …" / "is not a plain file" | Symlink or folder | Commit a real file at the top. |
| "sixpanel.json is 80 KB — at most 64 KB" | Too big | Move long lists into the app. |
| "is written for a Node.js app … and this is a PHP website" | Wrong `kind` | Correct `kind`, or make a website of that kind. |
| "sixpanel.json is not read for a Docker app" | Kind has no file | Use that kind's pages. |
| "sixpanel.json needs the variable X (env.required) …" | Missing secret | **Type the missing values** on **Deploys**, or **Update now** (asks for it); deploy again. A push stops here every time until it is set. |
| "…the app needs it before it is built, and it waits for a yes" | Database/Redis/Supabase not approved | Tick it on **Update** and press **Update now**, or yes in the bell. |
| "waits for a yes" | Asked-once item not approved | Ask the user to approve on **Update** or in the bell. |
| "asks for Node.js 22, which this server does not have yet" | Missing runtime | Owner ticks it on Update or answers the bell card, or add `"autoInstall": true`. |
| "… so it is never installed from a file" | EOL or not offered | Use a version the message names. |
| "…and the server's owner said it is not for this server" | Owner skipped that version | Change `runtime` to one the server has. |
| "Node.js 22 was installed, and is still not on this server" | Install failed | Read the **Software** page's install log; deploy again once listed. |
| "the server ran out of memory while this was building …" | Build OOM | Set `build.memoryMb` (large Next.js: 4096–6144); deploy again; raise the account's memory on **Accounts** if it names the account limit; free disk if it says no room for swap. |
| "V8 stopped the build at a heap limit" | Heap full | Deploy again (next plan is larger); use `build.memoryMb`, not `--max-old-space-size`. |
| `pnpm: not found` / `yarn: not found` | No corepack on Node.js 25+ | `npx --yes pnpm@<ver> install --frozen-lockfile`, or leave `build.install` out; Yarn 1: `npx --yes yarn@1 install --frozen-lockfile`. |
| `EALLOWSCRIPTS` | `--allow-scripts` in the install | Remove it; approve packages in `package.json` (`npm install-scripts approve <pkg>`), commit. |
| "build.command runs "…" before the build" | Migration before build (warning) | Move it to `hooks.deploy`, or build compile → migrate → generate. |
| "the start command runs …, which this version does not have" | Wrong `start` or wrong branch | Fix `start`; if it names another branch, **Update** → **Switch to <branch> and deploy**, or change the branch on **Deploys → Change git connection**. |
| "sixpanel.json's afterBuild "…" failed" | Hook exited non-zero | Read the output above it, fix, deploy again. |
| "…this website's account has 768 MB for all its websites" (or PHP workers, PHP memory) | Past the package | Lower the value, or ask the owner for a larger package. |
| "…php.pool.max_children 500 — the website's PHP page takes 1 to 200" | Out of range | Use the page's range. |
| "…X-Frame-Options is one of the security headers SixPanel sends" / "Set-Cookie is never set …" | Forbidden header | Remove it from `web.headers`. |
| "sixpanel.json lists 48 cron jobs and the website has 5 of its own …" | Over 50 jobs | Fewer jobs. |
| "sixpanel.json asks for PHP 8.4: … its sessions are in Redis" | Sessions block PHP move | Switch **Sessions** to **Files** on the PHP tab, deploy, switch back. |
| Cron "not run: this website has no domain that answers over HTTPS yet" | PHP/WP path job, no domain | Add the domain on **Domain & SSL**. |
| Cron "HTTP 401" | No or wrong `CRON_SECRET` | Set it on **Environment**. |
| "sixpanel.json: databases — `app2`: …" | Bad database name | 1–16 lower-case letters/digits, starting with a letter. |
| "… — what the file had changed was put back" | PHP side failed going live | Read the sentence; the old version was put back. |

## Common mistakes

- Migrations in `build.command`/`build.install` (old version then serves a new schema if the
  build fails). Use `hooks.deploy`, and write migrations that only add.
- With a PostgreSQL `app` role, running migrations at app start: they fail by design.
- A secret in `env.defaults`, or a token in `source`: refused / never allowed.
- Bare `pnpm`, or `--allow-scripts` in `build.install`.
- Expecting `source.branch` to switch the deployed branch: it never does by itself.
- Expecting removal from the file to delete a domain, database or runtime: it never does.
- Expecting a push or upload to apply settings: they wait in the bell.
- A `NEXT_PUBLIC_` value filled after deploy: deploy again to build it in.
- Lockfile pins: `"latest"` in `package.json` does not move until the lockfile does.

## Ask the user first

- Approving anything in the bell or ticking lines on **Update** (the user must press it; Tia/MCP
  can never approve).
- Domains (takes production names onto this server), databases, Redis, Memcached, Varnish, Apache,
  Vhost directives, PHP `mail()` on, runtime installs, SaaS domains.
- `env.defaults` that turn `APP_DEBUG` on or set a non-production `APP_ENV`.
- `php.sessions` changes (signs every visitor out once).
- Deploying with `hooks.deploy` migrations to a live website (they are not undone by a rollback).
- Typing any secret: ask the user to type it on **Environment**; never ask them to paste it into chat.

## Limits and facts

| Item | Limit |
|---|---|
| File | 64 KB, nesting 8 |
| Command | 500 characters (cron command 2000) |
| `env.required` / `env.defaults` / `env.generate` / `env.optional` | 200 / 100 / 50 / 50 |
| `build.env` | 50 names |
| `cron` | 50 jobs, including the website's own |
| `web.headers` / `web.redirects` + `web.rewrites` | 10 / 25 |
| `web.nginx` | 300 lines |
| `web.blockPaths` / `keep` / `hooks.deploy` | 20 / 30 / 20 |
| `domains` / `databases` | 50 / 11 |
| `releases.keep` | 1–10, default 3 |
| `build.memoryMb` | 512–65536 |
| Schema URL | `https://installer.allsweb.net/sixpanel/sixpanel.schema.json` |
| Panel-filled templates | `${SITE_URL}`, `${SITE_HOST}` (Node.js, Python, Java) |
| `sixpanel appfile check` | Project's own account only, with **Let an agent work on the server itself** on; SixPanel Pro |

The manual page "sixpanel.json" in the panel's Help (or `sixpanel docs sixpanel.json` from a
project account) is authoritative where this file and it disagree.
