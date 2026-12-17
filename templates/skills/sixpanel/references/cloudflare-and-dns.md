# Cloudflare and DNS

## When to use this

- Put the panel, a website or a 6amMart project behind Cloudflare.
- Add a Cloudflare account to the panel (API token + Account ID), replace or remove one.
- Apply SixPanel's recommended Cloudflare settings, or keep a value the user set in Cloudflare.
- Read, add, edit, delete, import or export DNS records of a Cloudflare zone from the panel (**Cloudflare → DNS** tab).
- Turn on, check or lift the origin lock (**Allow traffic from Cloudflare only**), including from SSH when it locks everyone out.
- Diagnose "domain not held by any account", missing token permissions, 521/522/526.

For adding a name to a site and certificates, read `domains-and-https.md`. For mail records, read `email.md`.

## Before you start

**Every DNS change here is outward-facing and live.** Get the user's explicit yes for each write (see *Ask the user first*).

You need, or must ask the user for:

1. The domain(s), and whether they are already **Active** on Cloudflare (nameservers changed at the registrar).
2. Which Cloudflare account holds each domain. Recommend **one Cloudflare account for every domain** on this server: one token, one place to look. Use a second account only when a domain belongs to someone else (e.g. the user's customer).
3. The user creates the API token themselves in the Cloudflare dashboard and pastes it into the panel's hidden field. **Never ask for the token in chat, never put it on a command line, never ask for the Global API Key or the Cloudflare password.**

Access:

| Access | What it covers here |
|---|---|
| Panel → **Cloudflare** page (**Overview** and **DNS** tabs) | Everything: accounts, tokens, settings, records, zone files, origin lock |
| SSH + `sudo sixpanel origin-lock status\|off` | Read or lift the origin lock, works with the panel down. No way to turn it on from SSH |
| Tia | Reads zones, records and suggestions; can add/change/delete records, Apply and import — asks first every time, naming each record. Never sees a token |

Only the server's **owner** may change records. A temporary login sees records and changes nothing; the public demo does not show them.

## Rules the panel enforces (do not try to work around them)

- **Every A, AAAA and CNAME record the panel writes is proxied** (orange cloud). There is no switch to make one DNS-only. A DNS-only web record publishes the server's IP.
- **The one exception: the mail host** (`mail.example.com`, the name mail servers and mail apps connect to) is DNS-only by design, shown as **DNS only — mail host**, and is set up only from the **Email** page.
- **Mail records are not web records:** MX and the TXT records for SPF, DKIM, DMARC are never proxied (Cloudflare does not proxy mail). When moving a domain to Cloudflare, make sure they came across; the panel's Cloudflare settings never touch them.
- **Depth:** Cloudflare's free certificate covers the zone and one label below it. `dash.shop.example.com` is refused; the panel offers `dash-shop.example.com` (likewise `ws-shop…`, `panel-shop…`).
- A record that must stay DNS-only for another service (SSH host, game server) is made in Cloudflare's own dashboard; the panel shows it marked **DNS only**.
- The panel only writes Cloudflare rules whose description starts with `sixpanel:`; rules the user made in Cloudflare are kept, in their order.

## Steps

### 1. Put the domain on Cloudflare (user does this in a browser, once)

1. At cloudflare.com: **Add a site**, type the domain without `www` and without `https://`, choose the **Free** plan.
2. Check the imported DNS records; add missing ones. **Check MX and mail TXT records came across** if the domain receives email.
3. At the registrar, replace the nameservers with Cloudflare's two.
4. Wait for Cloudflare to say **Active** (minutes, sometimes hours).
5. **Verify:** `dig +short NS example.com` returns the two Cloudflare nameservers. In the panel's **DNS** tab the zone shows **Active** (not **Waiting for nameservers**, which also lists the two nameservers to set under **Cloudflare nameservers**).

### 2. Create the API token (user does this in the Cloudflare dashboard)

Create it **in the Cloudflare account that holds the domains**. In the Cloudflare dashboard: (**Manage Account → Account API tokens**). The same instructions are shown on the panel's **Cloudflare** page above the paste box.

Recommended (simplest) token:
1. **Create Token**, name it (e.g. `sixpanel-token`).
2. Under *Permission policies* press **Start from scratch** (*Build a custom permission policy*), not a template.
3. Policy row: **Specified Domains** → the user's domain → level **Read & Write**. Every group then shows all permissions selected. Add each domain on this server that lives in this account.
4. **Token expiration**: *No expiration* is least trouble. An expiry is supported; the panel warns 14 days ahead on the Cloudflare page and Health tab.
5. **Client IP address filtering**: leave empty unless the server's IP will never change (a wrong IP makes every panel request fail with an authentication error).
6. **Review token** → **Create Token**. Cloudflare shows the token **once**, beside the **Account ID**.

Narrowest token (optional; **Create Custom Token → Get started**, left box **Zone** on every line):

| Permission | Level | Needed for |
|---|---|---|
| Zone | Read | Finding the site and its plan. Without it the panel sees nothing |
| Zone Settings | Edit | HTTPS mode, Always Use HTTPS, TLS, Brotli, HTTP/3, security level, HSTS, ciphers… |
| DNS | Edit | Creating proxied records, the watch-only DMARC record, **certificates via DNS-01**, and the whole **DNS** tab |
| Cache Rules | Edit | The three 6amMart cache rules |
| Cache Purge | Purge | Emptying Cloudflare's copy after each deploy |
| Zone WAF | Edit | Payment-callback exemption and scanner-path blocks |
| Page Rules | Read | Read only, to warn about old Page Rules overriding cache rules |
| Bot Management | Edit | Optional, bot fight mode only |

"Edit" includes read. Zone Resources: **Include → Specific zone →** each domain; prefer specific zones over *All zones*. Cloudflare renames entries sometimes (*Zone WAF* was *Firewall Services*; *Cache Rules* lived under *Cache Settings*); a missing one only makes those rows unreadable.

A **user** token (profile menu → **API Tokens**) also works and needs no Account ID.

### 3. Add the account in the panel

1. Panel → **Cloudflare** → **Add a Cloudflare account**.
2. The user pastes the **Account ID** and the **API token** into the panel fields themselves, then presses **Verify and save**. (Account ID: 32 characters, not secret. Token: secret — never displayed again, only its last four characters.)
3. Only then press *Confirm* in Cloudflare's dialog.
4. **Verify:** the answer names the account, its sites and **Used by**; a card appears with the token's last four characters and that Cloudflare accepts it. Addresses on this server that no account reaches are listed under *Domains no added account holds*. Missing permissions are listed on the card by Cloudflare's names.

Account card buttons: **Refresh from Cloudflare**, **Replace token** (new token from the same account, takes the old one's place everywhere), **Remove account** (lists every address that would lose Cloudflare management first).

### 4. Apply recommended settings

1. On the account card, press **Manage** on a Cloudflare site (or **Manage →** on a site's/project's **Domain & SSL** strip).
2. Read **What is different right now**.
3. Press **Apply recommended settings** at the top (every use of that site in one run) or on one card (that use only). The panel re-reads Cloudflare live, shows what it will change and what it leaves alone, changes only what differs, purges cache only if needed, and prints a report as the job's last line.
4. **Verify:** the verdict at the top of the Cloudflare page no longer says settings are waiting; the site's rows match. Visitors still load the site over HTTPS.

What it sets (examples): orange cloud on web records, 6amMart cache rules (never-cache for `/api`, `/admin`, login cookies), payment-callback skip rule pinned first, SSL mode **Full (Strict)** or **Full** depending on the origin certificate, Always Use HTTPS, TLS 1.2 minimum, TLS 1.3, 0-RTT off, Brotli, HTTP/3, early hints, WebSockets, security level, scanner-path blocks, Scrape Shield, and a watch-only DMARC record when the domain has none. A site that is only a website (no 6amMart project) does not get the 6amMart rule rows.

Always left alone, one-by-one decisions for the user: **HSTS**, **Bot fight mode**, **Hotlink protection**, **Cipher list** (marked **"Read before turning this on"**), plan-limited items (tiered cache, Polish, Mirage need a paid plan), and any row the user chose to keep.

Per-row: **Fix this** (take the recommendation) or **Keep Cloudflare's value** (send nothing, stop nagging; still watched). **Use the recommendation** undoes a keep. **Read this site's settings in** keeps all current Cloudflare values at once (orange cloud excepted). **Re-write every setting** rewrites everything (rarely needed).

New addresses are set up automatically a few minutes after they are added (switch: **Set up new domains automatically** on the accounts page).

**Advanced** fold per site: **Development mode** (Cloudflare switches it off by itself after a few hours; **Turn off now**), **Cache level**, **Empty everything on this Cloudflare site**, read-only list of rules. **Empty Cloudflare's copy** on a project empties only that project's addresses.

### 5. Work with DNS records (Cloudflare → DNS tab)

Needs a token with **DNS → Edit** on the zone.

1. Pick the zone in **Zone** (zones this server uses come first). It shows **Active** / **Waiting for nameservers**, the plan, and **Used on this server by**. **Read again** re-reads Cloudflare (otherwise the panel may show a recent copy).
2. **What SixPanel suggests** lists every record this server needs (panel address, each project and website as proxied A records, and mail records when Email is installed), each **In place**, **Missing**, **Different**, **Conflict** or **Cannot be written**.
   - **Apply** on a row writes that one record; **Apply N suggestions** writes every row SixPanel may write by itself. Before writing, the zone is re-read and a row that changed meanwhile is skipped and named.
   - Apply never deletes, never overwrites a record the user made (their SPF, their MX, an address pointing elsewhere), and changes a SixPanel record only while it still holds the value SixPanel wrote.
   - Conflict buttons: **Point it at this server** (asks first, changes only if still pointing where shown), **Edit that record**, **Show these records**, **Open the Email page** (mail host).
   - **Records SixPanel wrote that nothing uses now** have a **Delete** button; never deleted by themselves.
3. **Records**: every record, 50 per page (**Per page** 100/200), type filters (**All**, **A**, **AAAA**, **CNAME**, **MX**, **TXT**, **SRV**, **CAA**, **NS**, **Other**), **Show** (used on this server / written by SixPanel / DNS only), search, sortable columns. Usage marks: **SixPanel**, a project/website/**This panel** name, **this server**, **certificate check** (`_acme-challenge`), **Locked**.
4. **Add record** / **Edit**: name is `@` or the part before the zone. Types: A (**Use this server** fills the IP), AAAA, CNAME, MX, TXT (one line, no quotes), SRV (`_submission._tcp` as name, priority, weight, port, target), CAA (`letsencrypt.org`), NS, HTTPS, SVCB. TTL **Auto** or 1 minute to 1 day (proxied records have none). Note up to 100 characters. A record's type cannot change — delete and add. An edit is refused if the record changed in Cloudflare since the page read it.
5. **Delete**: asks first, naming the record and value. If something on the server uses it, the user must type the record's name. **Delete selected**: up to 200 at once; when something uses one, type the zone's name. **Export zone file** first if the user may want it back.
6. **Export zone file** downloads a BIND zone file. **Import zone file**: **Check the file** shows **New**, **Already there**, **Refused**, **Skipped** per line and writes nothing; **Import N records** adds only new ones, all A/AAAA/CNAME proxied (a DNS-only line, or an address for a name mail is delivered to, is refused). Max 512 KB.
7. **Verify** after any write: the row shows in **Records** with the expected value and **Proxied**; `dig +short <name>` from outside returns Cloudflare addresses for proxied records (the user's IP must not appear); every change is listed in **Activity** under Cloudflare.

### 6. Origin lock: Allow traffic from Cloudflare only

While on, the server answers only connections that came through Cloudflare; its own checks and certificate renewals (`/.well-known/acme-challenge/`) still get through. Mail ports and the mail host are not affected.

Turn on (panel only — **ask the user first**):
1. Make sure every address the server serves is proxied through Cloudflare (Health and the DNS tab help). The webmail/autoconfig names of a SixPanel Email domain count too.
2. Ask the user about anything that reaches the server by its bare IP (uptime monitors, a payment callback configured with the IP). Those stop working.
3. Switch **Allow traffic from Cloudflare only** on (**Server → Firewall**, **Security → Access** or the **Cloudflare** page — one switch). The panel refuses while any address resolves elsewhere and names it.
4. **Verify:** `sudo sixpanel origin-lock status` says the lock is on; `curl -sI https://<domain>/` (through Cloudflare) still answers.

Check or lift from SSH (works with the panel down):

```
sudo sixpanel origin-lock status     # is it on, and what it is turning away
sudo sixpanel origin-lock off        # lift it (asks first; --yes skips the question)
```

It changes one flag in `/etc/sixpanel/nginx/origin-lock.conf`; nginx is validated before reload and the old file put back if it objects. There is **no** `origin-lock on`.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| Address under *Domains no added account holds* | Domain not on Cloudflare; in an account not added; or missing from the token's Zone Resources | Check in that order. Add the site, add that account's token, or edit the token and **Refresh from Cloudflare** / **Replace token** |
| "This looks like an account token…" | Account token pasted without Account ID | Paste the 32-character Account ID from the same Cloudflare page; the token is fine |
| "its nameservers are somebody else's" | Domain not on Cloudflare | Add site, change nameservers, wait for **Active** |
| "Cloudflare is waiting for the nameserver change" (*pending*) | Nameservers not finished | Finish at the registrar, press **Refresh** |
| Site **paused** | Cloudflare paused | Un-pause in Cloudflare → Overview |
| Partial (CNAME) setup | Orange cloud cannot be switched from the panel | A full setup (Cloudflare nameservers) is simpler |
| "may not read its DNS records" (DNS tab) | Token lacks **DNS → Edit** for the zone | Edit the token; the Overview tab lists what each token misses |
| Token "no longer accepted" | Deleted or expired | New token in the same account → **Replace token**. Until then cache purge and DNS-01 renewals stop |
| Bot fight mode will not switch on | Free plan refuses it via API | User switches it in Cloudflare → **Security → Bots → Bot Fight Mode** (and watches orders) |
| Page Rules could not be read | Account tokens cannot read Page Rules | Nothing, unless caching misbehaves — then check Cloudflare → Rules → Page Rules by hand |
| 526 | **Full (strict)** with a self-signed origin certificate | **Get free SSL** again on Domain & SSL (with a token: real certificate), or set mode **Full** |
| 521 / 522 | Cloudflare cannot reach the server | Provider firewall blocks Cloudflare, or server down (`sudo sixpanel doctor`) |
| Handshake error on one name | Name too deep (hand-made record) | Use the hyphenated spelling |
| Old content shown | Cloudflare cache | **Empty Cloudflare's copy** |
| Payment callbacks stopped | A rule dragged above the payment skip in Cloudflare | Look for *changed in Cloudflare* on the rules row → **Fix this** |
| Someone sees another user's page | Never-cache rule missing | **Fix this** on the cache rules row, then empty cache |
| Security level / Browser integrity check refused | Payment-callback rule missing | Apply the payment-callback row first |
| "was changed in Cloudflare after this page read it" | Concurrent change | Page re-read it; look, then retry |
| Suggested record keeps showing as conflict | Another record holds the place | Use the row's button or change it by hand (with the user's yes) |
| Everyone but Cloudflare refused / site dark on direct IP | Origin lock on and an address left Cloudflare | `sudo sixpanel origin-lock off` (ask first), fix the record, re-arm in the panel |
| Health: *Other websites on your Cloudflare site* | Cloudflare serves addresses this server does not; panel rules may reach them | If they are the user's and intended: **I know about these** (owner only). Otherwise look at them in Cloudflare |

## Ask the user first

- Any DNS write: **Add record**, **Edit**, **Delete**, **Delete selected**, **Apply**, **Apply N suggestions**, **Import N records**, **Point it at this server**, deleting **Records SixPanel wrote that nothing uses now**. Name type, name, value and what on the server uses it.
- **Apply recommended settings**, **Re-write every setting**, **Fix this** on rules rows, and especially HSTS (browsers refuse plain http for six months even after switching off), bot fight mode (can break app and payment callbacks), hotlink protection, cipher list (old list is not kept).
- **Empty everything on this Cloudflare site**, **Development mode**.
- **Remove account**, **Replace token**.
- Turning **Allow traffic from Cloudflare only** on or off (`origin-lock off` from SSH included).
- Nameserver changes, buying a Cloudflare plan, tightening DMARC beyond watch-only — these stay manual and are the user's.
- Pasting secrets: the user pastes the token into the panel's field; never via chat or CLI argument.

## Limits and facts

- Free Cloudflare plan is enough except tiered cache, Polish, Mirage.
- A token sees exactly **one** Cloudflare account; one token per account.
- Token storage: on the server, readable only by root; only the last four characters are ever shown.
- Expiry warning: **14 days** ahead (Cloudflare page and Health).
- Account ID: 32 characters, needed for account tokens, not for user tokens.
- DNS tab: 50/100/200 records per page; bulk delete max **200**; zone file import max **512 KB** (BIND format); record note max 100 characters; TTL Auto or 1 minute – 1 day.
- Certificates via DNS-01 need **DNS → Edit**; without a token the panel falls back to port 80 for certificates.
- Origin lock file: `/etc/sixpanel/nginx/origin-lock.conf`; off on every install; never turned on by an update.
