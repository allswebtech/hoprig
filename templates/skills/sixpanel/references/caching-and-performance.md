# Caching and performance

## When to use this

- The user wants a website faster: Varnish, the WordPress page cache, a Memcached of its own, Redis (object cache or the app's own), Laravel's configuration cache, Brotli.
- A page shows old content after a change ("I changed a setting and nothing happened", stale page, stale CSS/JS).
- A 6amMart project's settings change did not take effect (`sixpanel cache clear`).
- The server feels slow and you need numbers: memory, CPU per service, disk, slow queries.

## Before you start

Two different worlds; do not mix them up:

| | Websites (static, PHP, WordPress, Laravel, Node.js, Python, Java, reverse proxy) | 6amMart projects |
|---|---|---|
| Where | the website → **Caching** page; server side on **Software** | managed by the panel per shop |
| Clear | **Purge cache** on the Caching page (or a deploy/rollback) | `sudo sixpanel cache clear` (Laravel caches of the project) |
| Laravel config cache | **Configuration cache** card, owner turns it on | decided by the panel per app; never run `artisan config:cache` or `optimize` by hand |

Access:
- **Panel** for everything on the Caching page and **Software**.
- **SSH + CLI** (root) for `cache clear`, `top`, `memory`, `disk`, `db slow`, `doctor`, `logs`, `prune`.
- A temporary login can read the Caching page and press **Purge cache** only. A reseller/user account can see its website's Caching page and press **Purge cache**; turning Varnish/Memcached on or off, their sizes, the object cache and Brotli stay with the owner.

Ask the user:
1. Which website or project (short name / slug)?
2. What kind is it (WordPress, PHP/Laravel, Node.js, ...)?
3. For stale content: what did they change, and where do they see the old version (browser, phone app, through Cloudflare)?

**The rule that does not move:** a cache keeps only what the app allows. Signed-in visitors, carts, cookies the app reads, admin, sign-in, cart and checkout always reach the app.

## Steps

### 1. See what fits this website

1. Website → **Caching** → card **Recommended for this website**. Per cache it shows what it is for, whether it is **on**, whether it **works**, a verdict (**Recommended**, **Optional**, **Not needed**, **In use**), why, and the memory it would use. **Measure again** re-checks.
2. It reads only names from the website's files (WordPress plugins and `object-cache.php`; Laravel `CACHE_STORE`, `CACHE_DRIVER`, `SESSION_DRIVER`, `QUEUE_CONNECTION`; `package.json`; `requirements.txt`/`pyproject.toml`; `pom.xml`/`build.gradle`) and asks the home page twice as an anonymous visitor.
3. **Apply** does a recommendation where safe, after a question that names the memory. **How to connect it** gives the steps where the app must be told (e.g. Laravel `.env`: `REDIS_HOST` = the socket, `REDIS_PORT=0`, `CACHE_STORE=redis`; Laravel 10 and older read `CACHE_DRIVER`; then `php artisan config:clear` if the app cached its config).

Which cache fits which kind:

| Website | Varnish | Memcached | Redis | Page cache |
|---|---|---|---|---|
| WordPress | yes (pages) | for plugins that use it | yes, object cache | yes (nginx), never with Varnish |
| PHP | yes | yes (PHP extension) | yes (and sessions) | — |
| Node.js, Create with AI | yes | yes (`MEMCACHED_SOCKET`) | yes (`REDIS_URL` …) | — |
| Python, Java | yes | yes (`MEMCACHED_SOCKET`) | yes (`REDIS_URL` …) | — |
| Reverse proxy | yes | — | — | — |
| Static | — | — | — | — |

Brotli is server-wide.

**Verify:** each row that is on says **Works**.

### 2. Varnish (pages for visitors who are not signed in)

1. Install Varnish once from **Software** (it shows the memory needed).
2. Website → **Caching** → **Turn Varnish on**. nginx keeps HTTPS and hands requests to Varnish on `127.0.0.1:6081` (never public).
3. How long a page is kept: the app's `Cache-Control` decides; without one, the website's **Keep a page that says nothing about caching for (seconds)** value: 1800 s for WordPress, 0 (nothing) for every other kind until set. Never longer than a day.
4. On WordPress, Varnish and the page cache are exclusive: turning one on turns the other off.

**Verify:** run twice:
```bash
curl -sI https://<website>/ | grep -i x-cache
```
The second says `HIT`. `MISS` = fetched and kept; `PASS` = not kept (cookie, `private`/`no-store`/`no-cache`, non-GET, `Authorization`, redirect, error, >10 MB).

If Varnish stops, nginx serves the site directly (not cached); the panel restarts it within minutes (up to 3 a day); **Software → Varnish → Start / repair** at once. Its memory is set on **Software → Varnish** (default 5 % of RAM, 64 MB to 1 GB, up to a quarter if chosen; a change restarts it empty). A staging site is never served through Varnish. Varnish takes no HTTP `PURGE`/`BAN` (a plugin sending `PURGE` gets 405); only the panel empties it.

**Turn Varnish off** puts nginx alone in front again and empties its copy.

### 3. WordPress page cache (nginx)

Ticked in the WordPress website's **Settings** (or via **Apply**). Uses no memory; offered before Varnish for WordPress.

**Verify:** the same `curl` twice → `HIT`. `PASS` means the last answer for that address could not be kept (no-store/private, set a cookie, a 404); for the next ten seconds that address goes straight to PHP.

### 4. Memcached of its own

1. Install once: **Software → Memcached**.
2. Website → **Caching** → choose memory (64 MB to start; 16 MB up to an eighth of RAM, 1 GB max) → **Add Memcached**.
3. It runs as the website's account on a unix socket only (`/run/memcached-site-<name>/memcached.sock`); no network port. The `memcached` PHP extension is turned on for that website only. Node.js finds it as `MEMCACHED_SOCKET` (restart the app).

**Verify:** the card shows **Running**, memory used and hits.

**Empty it** clears it (signs users out if the app keeps sessions there). **Remove Memcached** removes the instance (the PHP extension stays on). **Start Memcached** restarts a stopped one.

### 5. Redis

Added on the website's **Database** page (its own memory and password).
- **WordPress object cache:** **Caching** → **Keep the object cache in Redis**. Installs the **Redis Object Cache** plugin if missing, writes four lines into `wp-config.php`, switches it on with WP-CLI as the website's account, and checks WordPress says **Connected**. It never replaces another plugin's `object-cache.php`. **Take the object cache out of Redis** undoes it.
- **Node.js, Create with AI, Python, Java:** the app gets `REDIS_SOCKET`, `REDIS_PASSWORD`, `REDIS_URL`. Restart the app after adding Redis. **Change password** on the Database page hands a running Node.js app the new one and restarts it.
- Sessions in Redis is a plain PHP website choice: the **Sessions** setting on its PHP page (**Files** or Redis).
- 6amMart projects each have their own Redis (`redis-server@six-<project>.service`), reached through a socket only that project may open.

### 6. Laravel configuration cache (websites)

The **Configuration cache** card appears only on a website whose last deploy was read as Laravel. Off until turned on.

1. **Turn on** first scans the app's own code (not `vendor/`) for `env()`, `getenv()`, `$_ENV`, `$_SERVER` reads outside `config/` that have a value in `.env`. If it finds any, it lists them and changes nothing unless the user chooses **Turn it on anyway**. Those settings would read empty with the cache on, silently. If it could not read all of the code, it changes nothing.
2. It builds the cache as the website's user and checks the home page before and after; if the page breaks, both caches are removed again.
3. While on, every deploy and every `.env` change made through SixPanel rebuilds it, with the same before/after check.

Ask the user before **Turn it on anyway**. The right fix is to move the `env()` call into a `config/` file and read it with `config()`.

### 7. Brotli (server-wide)

**Server → Software** → Brotli → **Install** (turns it on). nginx sends Brotli to browsers that ask, gzip to others; each change is tested with `nginx -t`. Apps that compress themselves (Next.js, Express `compression`) are asked for uncompressed answers so nginx can Brotli them. Answers of a type outside Brotli's list then go out uncompressed to Brotli browsers: switch Brotli off if an app sends large answers of such a type.

Next.js build files under `/_next/static/` (Next.js websites and 6amMart storefronts) get `.gz` (and `.br` while Brotli is on) copies at deploy; the deploy log says **compressed copies for nginx:** (or **nothing new to compress**).

### 8. OPcache

PHP's code cache. Always on, set per PHP version on **Software → PHP** (with the size of the shared code cache). Saving a project's PHP settings reloads that PHP version, so the other projects on it start with an empty code cache too.

### 9. Clear caches

- **Website:** **Caching** → **Purge cache**. Empties Varnish, the WordPress page cache and Cloudflare's copy of its addresses. Every deploy and rollback does the same; WordPress behind Varnish is emptied when a post or page changes. **Software → Varnish → Empty everything** empties Varnish for every website.
- **6amMart project** (after a settings or `.env` change):
  ```bash
  sudo sixpanel cache clear
  sudo sixpanel --project <slug> cache clear
  ```
  It clears the app's config, route, view and event caches, rebuilds the fast caches (the config cache only where the panel judges it safe for that app), and restarts the workers. Works with the panel down.

**Verify:** website: the `curl` check returns the new content (`MISS` then `HIT`). 6amMart: the changed setting shows; `sudo sixpanel doctor` reports no "Performance caches" warning.

### 10. Performance checks (SSH, root)

```bash
sudo sixpanel doctor              # every check, with a one-line fix under each failure
sudo sixpanel doctor --self       # host-only checks, when the panel will not start
sudo sixpanel top                 # memory, tasks and CPU time per service, one screen
sudo sixpanel top --watch         # refreshes (Ctrl-C to stop)
sudo sixpanel memory              # where the memory is, what a build can have now (needs the panel running)
sudo sixpanel disk                # where the disk went, per project and per kind
sudo sixpanel db slow -n 20       # slowest queries the database has recorded
sudo sixpanel db info             # size, table count, biggest tables
sudo sixpanel logs php --since 10m --grep 'PHP Fatal'
sudo sixpanel site <slug> logs slow -n 50    # a website's PHP slow log
sudo sixpanel service list        # every service: state, health, uptime
```

Add `--project <slug>` for a 6amMart project other than the default; `--json` for machine output.

In the panel: **Server → Health** has rows **Websites' Memcached**, **Varnish**, **Brotli compression**, and **Requests being rate-limited** (a shop turning requests away with `429`).

Reclaim disk (asks first, removes no database, upload or backup): `sudo sixpanel prune`.

## If it fails

- **Stale page after a change** → website: **Purge cache** (also clears Cloudflare's copy); 6amMart: `sudo sixpanel cache clear`. If a phone or browser still shows old, check Cloudflare and the browser cache.
- **Stale storefront/Next.js build file after a hand edit** → nginx may keep serving a file it has opened for up to a minute. Rebuilding/deploying is better than editing build files in place.
- **A signed-in page shows to anonymous visitors** → the page reached Varnish without its cookie, or the app sent it without `private`/`no-cache` → **Purge cache**, then fix the page's `Cache-Control` in the app, or set **Keep a page that says nothing about caching for (seconds)** to 0.
- **Page that should be cached says `PASS`** → it carries a cookie or a forbidding `Cache-Control`; the app decides.
- **Varnish not running** → nothing is down; **Software → Varnish → Start / repair**; `journalctl -u varnish`.
- **Memcached does not start** → **Start Memcached**; `journalctl -u sixpanel-memcached@<name>`.
- **Object cache will not turn on** → job log says why: another plugin's object cache, WordPress not installed yet, or no Redis on the website.
- **App broke after turning on the configuration cache** → settings read with `env()` outside `config/` now read empty → **Turn off** on the card, fix the code, turn on again.
- **6amMart config cache skipped after `cache clear`** → the panel judged it unsafe for that app (bare `env()` reads); the shop works, a little slower. Do not force `artisan config:cache`.
- **Many `429` answers** → the shop's request line is full or a rate limit is hit; **Server → Health → Requests being rate-limited** says which shop. A scanner refused for secret files is information, not a reason to raise a limit.
- **Brotli switched itself off** → its module went away after an nginx update; **Health** says so; gzip carries on.

## Ask the user first

- Turning Varnish, Memcached, the object cache, the configuration cache or Brotli on or off, or changing their memory (each changes what runs on the server; memory changes restart the cache empty).
- **Turn it on anyway** on the configuration cache.
- **Empty it** on Memcached (may sign users out) and **Software → Varnish → Empty everything** (all websites).
- `sixpanel cache clear` on a live shop (restarts the workers).
- `sixpanel prune` (deletes old journal entries and empties the project's application log).

## Limits and facts

- Varnish: `127.0.0.1:6081`; memory default 5 % of RAM (64 MB–1 GB), up to 25 %; WordPress default keep 1800 s, others 0; max 1 day; 404s at most a minute unless the app says otherwise; objects over 10 MB never kept; auto-restart up to 3 a day.
- Memcached per website: 16 MB to 1/8 of RAM, max 1 GB; socket `/run/memcached-site-<name>/memcached.sock`; the shared `127.0.0.1:11211` is never switched on.
- 6amMart API micro-cache: five seconds for listed public endpoints (`/api/v1/config`, zones, modules, banners, policy pages); `X-Cache: HIT` when served from it.
- Build file copies: files under 1 KB, images (png, jpg, webp, gif, avif), woff/woff2 and already-compressed files get none; older releases keep copies 30 days.
- No PageSpeed module.
- Shop queue: 16 waiting requests per PHP worker; one address may hold at most half the line; overflow gets `429`.
- CLI exit codes: `0` fine, `1` usage, `2` not installed, `3` panel unreachable, `4` check or action failed, `5` cancelled at a confirmation.
