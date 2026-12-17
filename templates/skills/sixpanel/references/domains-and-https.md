# Domains and HTTPS

## When to use this

- The user wants a website, a Node.js/PHP/WordPress/static app or a 6amMart project to answer on their own domain with HTTPS.
- The user wants `www` and the bare domain to both work, or one to redirect to the other.
- A second domain (old name, typo, other spelling) should show the site or redirect to it.
- The panel itself should move from `https://IP:PORT/CODE` to a name like `panel.example.com`, or that move broke and must be undone.
- A certificate failed, expired, or the padlock is missing; Cloudflare shows 521/522/526.
- The user wants extra nginx directives on a site (the **Vhost** page) or to manage Apache behind nginx.

For Cloudflare accounts, tokens, proxied records, the DNS page and the origin lock, read `cloudflare-and-dns.md`. For mail domains and the mail host, read `email.md`.

## Before you start

Find out, or ask the user:

1. **The exact name** — bare, no `https://`, no path: `shop.example.com`. Spell it back to the user before you act; a typo plus a certificate is how panel lock-outs happen.
2. **Which thing gets the name** — a website (its slug), a 6amMart project (and which card: **Admin & API**, **Customer website** or **Live updates**), or the panel itself.
3. **Where the domain's DNS lives:**
   - In a Cloudflare account already added on the panel's **Cloudflare** page → the panel creates the record and gets HTTPS by itself.
   - On Cloudflare under an account not added → add that account first (see `cloudflare-and-dns.md`) or the user makes the record by hand.
   - At another DNS provider → the user (or you, if they give you access to that provider) creates an **A record** pointing at this server's IP.
4. **Does the name already point somewhere else?** If it does, re-pointing it moves live traffic — ask the user first (see *Ask the user first*).

Access you can use:

| Access | What it covers here |
|---|---|
| Panel pages | Everything: adding names, DNS records through Cloudflare, issuing certificates, redirects, Vhost, Apache |
| SSH + `sudo sixpanel …` | Read certificates (`ssl status`), set or clear the panel's own domain (`domain`), reopen IP access, lift the origin lock. **Issuing and renewing certificates is panel-only** |
| Tia (the panel's assistant) | Can point a name and edit Vhost blocks, but asks the user first every time |

Run every CLI command below as root (`sudo`). Over SSH as `ubuntu`, the tool re-runs itself through `sudo`.

## How it works (read once)

- Each name moves through three chips on **Domain & SSL**: **added** → **pointed** → **secured**.
- **Pointed** means the name really resolves to this server. A `www` that is a CNAME to a root domain that points here also counts as pointed.
- Certificates are free Let's Encrypt certificates. The panel picks the proof method itself and the log says which ran:
  - **DNS-01 through Cloudflare** — when a stored Cloudflare token manages the name's zone. Needs no port 80, works with the orange cloud on, always a real certificate. Use Cloudflare SSL/TLS mode **Full (strict)**.
  - **HTTP-01 over port 80** — otherwise. Port **80** must be reachable from the internet, or from Cloudflare's addresses when proxied.
  - **Self-signed fallback** — proxied by Cloudflare, no token, and HTTP-01 cannot pass: the server gets a certificate it signs itself for the Cloudflare-to-server leg. Visitors still see Cloudflare's trusted certificate. Cloudflare mode must then be **Full**, not **Full (strict)**.
- Renewal is automatic: a daily job renews every certificate before it expires and reloads the web server per certificate. Nothing to do or pay.
- When Cloudflare is connected, every record the panel creates is **proxied** (orange cloud) and names deeper than one label below the zone are refused (`dash.shop.example.com` → use `dash-shop.example.com`).

## Steps

### A. Point the domain at this server (DNS not on a connected Cloudflare account)

1. Get this server's IP: open the site's/project's **Domain & SSL** page; the card shows **This server’s IP address** (projects) or **How pointing a domain here works** with the IP to copy (websites).
2. Ask the user to create, at their DNS provider:

   | Field | Value |
   |---|---|
   | Type | `A` |
   | Name / Host | the part before the domain (`shop`), or `@` for the domain itself |
   | Value | the server IP |
   | TTL | default |

3. **Verify:** `dig +short shop.example.com A` returns the server IP (behind Cloudflare it returns Cloudflare addresses instead — then trust the panel's chip). On the page press **Re-check** on the row or **Re-check DNS** at the top → chip turns **pointed**. DNS can take minutes, sometimes longer; the row shows what the name resolves to now.

If the domain is in a Cloudflare account added to the panel, skip this: the panel writes the proxied A record itself (step B/C). A "not pointed" row then offers **Create the DNS record** (name resolves to nothing) or **Point this at my server** (name points elsewhere — asks first and names the current value; ask the user before confirming).

### B. Add a domain to a website (static, Node.js, PHP, WordPress, Python, Java)

1. Panel → the website → **Domain & SSL** → **Add an address** (or **Add another address**).
2. Type the bare name. Read the line under the field: it says whether an added Cloudflare account holds it, it is on Cloudflare under another account, it is not on Cloudflare (shows the A record to make), or it already points here.
3. For a root domain, tick **Also answer on …** to add the `www` / bare twin, and choose **Visitors see**: `example.com` or `www.example.com`. The other spelling becomes a 301 to it (path and query kept).
4. Press **Add and connect**.
   - Panel can make the record, or the name already points here → it connects at once: record, one certificate for every address, serving (WordPress is installed on it at the end). **Watch the log** opens the full log.
   - Record is the user's to make → the address is added and its card shows the record. The panel checks once a minute for seven days and connects by itself when it answers; **Re-check** does it now.
5. If something is not secure, the verdict offers **Connect & get HTTPS** (or **Get HTTPS again** when a certificate exists).
6. **Verify:** the page verdict reads **Every address is set up and secure**; each card shows **Reaches this server** and **Secure — the https padlock is on**. Then `curl -sI https://shop.example.com/ | head -1` returns an HTTP status line without a TLS error, and `sudo sixpanel ssl status shop.example.com` lists a Let's Encrypt certificate with days left.

Other website actions on the card (**More**): **Make primary** (the address the app is told about; WordPress moves with it — every stored address is rewritten) and **Remove**. A second domain's card has **This domain**: **Shows this website** or **Send visitors to …** (every page becomes a 301 to the same page on the primary). You do not need a Web Rule for www ↔ non-www; it is done here.

### C. Add a domain to a 6amMart project

Before 6amMart is installed, the page says **This project gets its address when 6amMart is installed** with **Go to install**; the install on **Deploys** asks for the admin address. The install address becomes the **admin panel** address only; the website and websocket addresses are added here.

1. Panel → the project → **Domain & SSL** → the right card (**Admin & API**, **Customer website**, **Live updates**) → **Add an address** (or **Add another address**) → type the bare name.
2. Wait for the answer under the box (Cloudflare account manages it / not under this account / too deep — with a button that fills in the working spelling).
3. Press **Add it**. On a Cloudflare-managed domain the panel goes on to create the record and get HTTPS by itself.
4. If not already secured, press **Get free SSL** on the row (disabled until the row is **pointed**). Under a minute; the log shows which proof method ran.
5. **Verify:** the row shows **added**, **pointed**, **secured**; `https://<name>` opens with a padlock; **Server → Health** shows no certificate problem; `sudo sixpanel ssl status <name>` lists it with issuer and days left.

**Keep one card consistent:** all names on one card are either all proxied or all direct. A mixed name is left off the certificate and the panel says so.

**Make primary** on the **Admin & API** card changes the address the app and mobile apps switch to — ask the user first. The admin primary cannot be removed, only replaced.

### D. www and the bare domain (6amMart project, root domains only)

1. If only one is added, press **Add www.example.com** (or the bare one), then **Get free SSL** — one certificate covers both.
2. Once both are added, choose one: **Serve both addresses** (default), **Send example.com to www.example.com**, or **Send www.example.com to example.com**. It is written immediately; nothing goes offline.
3. You can only redirect **to** the primary. To make the other one the real address: **Make primary** on it first (the panel moves the app's address and rebuilds its cache as one job), then set the redirect on the demoted name.
4. Set the redirect only after both names have their certificate.
5. **Verify:** `curl -sI http://<redirected-name>/some/path` → then `curl -sI https://<redirected-name>/some/path` returns a 301 whose `Location` is the primary with the same path.

The same choice appears on the **Live updates** card only when its address is a root domain. Subdomains get no www twin.

### E. Give the panel its own domain

Read the lock-out note first: the IP:port address keeps working until the user closes it, so this is safe if done in this order.

Panel way (preferred: it creates the record when Cloudflare manages the domain):
1. Panel → **Security → Access → Panel address** → **Custom domain** (or the first-run wizard step **Panel address** → **Panel domain** → **Check**).
2. Press **Make the panel live on this address**. One job: DNS record (if Cloudflare manages the domain), wait for the name to point here, certificate, web server config.
3. **Verify:** **Panel address** shows the domain with an active HTTPS chip; `sudo sixpanel ssl status panel.example.com` lists its certificate; the new address opens the login page.

SSH way (checks the name resolves here before saving):

```
sudo sixpanel domain panel.example.com
```

- Refuses a name that does not point here yet (`--force` skips the refusal, not the lookup — do not use `--force` without the user's say-so).
- Refuses a name a project or website on this server already answers on (`--force` does not lift this).
- Accepts a name that answers through Cloudflare's proxy.
- Then, per the CLI's own help, finish HTTPS on the panel's **Security → Access → Panel address** page.

Closing the IP door (**Close IP access**, offered only when you are reading the panel at the new domain and it has answered from the internet) is the user's decision. Ask first.

**Way back over SSH:**

```
sudo sixpanel panel ip-access open     # reopen IP:port, keep the domain, its certificate and DNS record
sudo sixpanel domain none              # drop the panel domain, back to IP:port
sudo sixpanel info                     # print the address to open
```

`sixpanel domain none` also asks the panel to **delete the Cloudflare A record the panel created** for that name, so typing the name back later needs the record recreated first (the command prints both ways back). Prefer `panel ip-access open` when the domain itself is fine.

### F. Read certificates from SSH

```
sudo sixpanel ssl status                       # every certificate: domain, cert name, LE or self-signed, issuer, days left, vhost, file
sudo sixpanel ssl status shop.example.com      # one name
sudo sixpanel ssl status --json                # machine-readable; adds every name a certificate covers
```

Works with the panel down; reads files only. A self-signed certificate is **normal** on the panel before it has a domain, and on a Cloudflare-proxied host in mode **Full**.

`sudo sixpanel ssl renew [<domain>]` does not issue anything: it is marked **[panel]** and points you to **Domain & SSL → Get SSL**, because issuing validates DNS, writes the vhost and reloads nginx as one step with rollback. Renew in the panel.

### G. Custom nginx directives (Vhost) and Apache

Owner login only. The site needs an HTTPS address first.

1. Panel → the website → **Vhost** (6amMart: project → **Vhost**, pick **Admin panel** or **Customer website**).
2. Read the rendered files (read-only; each marked **As SixPanel wrote it**, **Changed since SixPanel wrote it** or **Not in the record**). Never edit the rendered files by hand — SixPanel rewrites them on the next certificate, domain or deploy.
3. Under **Your own directives**, pick a block: **Server block**, **Every page (location /)**, **PHP files (location ~ \.php$)**, **The app's answers (location @app)** (6amMart hosts: server block only). Up to 16 KB and 300 lines per block.
4. Press **Check with nginx** (tests a copy, saves nothing). Then **Save and reload** (tests, writes, reloads, asks the site again; a site that stops answering gets the previous directives back).
5. **Verify:** **Live** shows beside **Your own directives**; the effect is visible, e.g. `curl -sI https://<domain>/ | grep -i x-robots-tag`; the job's last step says the address still answers.

Refused directives (the page names the line): `include`, `load_module`, Lua/Perl/njs; `listen`, `server_name` (Domain & SSL owns them); `ssl_*` file directives; `return`/`rewrite`/`if` at server level (use a location or **Web Rules**); `*_pass` except `proxy_pass` to the site's own app; `resolver`; `=` or `^~` locations; anything under `/.well-known/acme-challenge/`; `access_log` other than `off`. A directive SixPanel already sets in the same place is refused. For redirects and headers, prefer **Web Rules** (up to 25 redirect rules; 301/302/307/308/Rewrite). **Clear all** returns to exactly what SixPanel renders.

Apache (**Software → Apache**, or **Manage Apache** on **Server → Services**): runs behind nginx on `127.0.0.1` only, for PHP sites using `.htaccess`. Turned on per website on its **PHP** page. **Install**, **Repair**, **Remove** (refused while a site uses it), **Restart**. Workers (event MPM) are sized from memory; **Use this server's own** resets them. Apache's own directives go in `zz-sixpanel-owner.conf` through the page (16 KB, 200 lines), checked before saving.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| "does not resolve to \<ip\>" | A record missing, wrong, or not spread yet | Fix the record, wait a few minutes, **Re-check DNS**, press **Get free SSL** again |
| Certificate step times out | HTTP-01 in use and port 80 closed | Open TCP 80 at the provider (to everyone, or at least Cloudflare's ranges when proxied). `sudo sixpanel server firewall` prints the ports this server needs. Connecting a Cloudflare token removes the port-80 dependency |
| "ACME_EMAIL is not set" / email unusable | Let's Encrypt needs a real email | Set it under **Settings**, retry. Without one only a self-signed certificate is possible |
| Cloudflare 526 | Zone on **Full (strict)**, origin certificate self-signed | Press **Get free SSL** again (upgrades when the check can pass; best after connecting a token), or set the zone to **Full** |
| Cloudflare 521 / 522 | Cloudflare cannot reach the server | Provider firewall blocks Cloudflare, or the server is down. Check ports 80/443 and services (`sudo sixpanel doctor`) |
| HTTPS handshake error on one name only | Proxied name more than one label below the zone | Use the hyphenated spelling the panel offers |
| "…points straight at this server, and this server is set to refuse visitors that do not come through Cloudflare" | **Allow traffic from Cloudflare only** (origin lock) is on and this name is DNS-only/elsewhere | Put the name behind Cloudflare (orange cloud) and retry, or (ask the user) switch the lock off — see `cloudflare-and-dns.md` |
| Panel refused a name and suggested another spelling | Too deep for Cloudflare's free certificate | Use the suggested spelling |
| Panel refused a name as too long | Longer than nginx's name limit (110 characters with the shipped settings) | Use a shorter name (same limit for `sixpanel domain`) |
| "nginx refused the configuration … nothing changed" | A hand-edited file, or disk full / unwritable | Read nginx's words in the message, fix that file or free disk space, retry. The previous config was put back |
| "Let's Encrypt is limiting requests for these names" | Rate limit (5 certificates per week per set of names; failed validations per name per hour) | Do not retry until the time the message gives. Proxied names keep working on their current origin certificate; with none yet, set Cloudflare mode to **Full** meanwhile |
| A name was removed and the certificate later stops renewing | The certificate still lists the removed name | After any **Remove** of a secured name, press **Get SSL** / **Connect & get HTTPS** on the names kept so the certificate is reissued without it. The panel does not do this by itself |
| Redirect loop after a redirect change | Panel redirect and app's own redirect circle | The page/job log names it and what to change |
| Panel domain does not open | No certificate yet, typo, or DNS broke | `sudo sixpanel ssl status`; then `sudo sixpanel panel ip-access open` or `sudo sixpanel domain none`, and `sudo sixpanel info` |
| Vhost: "There is no HTTPS server here yet" | No domain with a certificate | Do step B/C first |
| Vhost block **Held** | nginx/Apache stopped accepting it after an update | Change and save it again, or **Clear all** |

More symptoms: the manual page *When something is broken*, section *SSL failed, or the padlock is missing*.

## Ask the user first

- Pointing a name that already resolves elsewhere at this server (**Point this at my server**, **Point it at this server**) — it moves live traffic. Name the current value to the user.
- Replacing a `www` CNAME with an A record (the name stops resolving for a moment).
- **Remove** on a domain, and the optional tick box that also deletes its Cloudflare record (DNS deletion cannot be undone).
- **Make primary** on a 6amMart admin address (the app and mobile apps switch to it) or on a WordPress site (every stored address is rewritten).
- Setting a www/bare redirect (search engines follow the 301).
- The panel's own domain: setting it, **Close IP access**, `sixpanel domain none` (it deletes the panel-created Cloudflare record), and any use of `--force`.
- Using an alert/ACME email address — confirm which address the user wants on **Settings**.
- Vhost **Save and reload**, **Clear all**, Apache **Remove**/**Restart** and module changes on a live site.

## Limits and facts

- Ports: **80** (certificate checks and redirect to HTTPS) and **443** (sites, HTTPS, websockets) open at the provider; the panel port separately. `sudo sixpanel server firewall` prints the real list.
- Name length: read from nginx's `server_names_hash_bucket_size`: at most **110 characters** at the shipped 128 (46 if a hand-edited config sets nginx's default 64).
- Cloudflare free certificate: zone apex and **one label below** only; deeper names are hyphen-flattened.
- Let's Encrypt: **5** certificates per week per set of names, plus a failed-validation limit per name per hour.
- Renewal: daily, automatic, per-certificate reload; a certificate whose names no longer all point here stops renewing (~60 days later the kept names go insecure).
- Website addresses share **one certificate** per website; a 6amMart card's names are on its own certificate.
- Website address without a record yet: re-checked once a minute for **seven days**.
- Vhost: 16 KB and 300 lines per block; Apache owner directives: 16 KB, 200 lines.
- Web Rules redirects: up to 25 per website.
- `sixpanel ssl status` and `sixpanel domain` work with the panel down. `sixpanel ssl renew` is panel-only.
- Certificate files live in `/etc/letsencrypt` (not deleted by `sixpanel server uninstall`).
- A staging site on a temporary `sixpanel.dev` address: its records are AllsWeb's and never changed from the user's Cloudflare.
