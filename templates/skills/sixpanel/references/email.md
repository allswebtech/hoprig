# Email (SixPanel Email)

## When to use this

- Host mailboxes (`info@example.com`) on this server: install the mail server, add mail domains, create mailboxes, forwarders, autoresponders, filters, catch-all, webmail.
- Publish the mail DNS records (MX, SPF, DKIM, DMARC, SRV, the mail host A record) and fix deliverability ("my mail goes to spam", "no mail arrives", "mail does not leave").
- Port 25 blocked by the cloud provider → send through a relay (smarthost).
- Let a website or 6amMart send mail through a mailbox (SMTP), or decide about PHP `mail()` / `sendmail`.

Email is managed in the panel (**Email** page, right after **Projects** in the menu) or through Tia. There is **no `sixpanel` CLI command for email**; use the panel. For Cloudflare accounts and the DNS tab, read `cloudflare-and-dns.md`.

## Before you start

Ask the user:

1. **Which domain(s)** get mail, and whether that domain already receives mail elsewhere (Google Workspace, Microsoft 365…). An existing MX pointing elsewhere is shown and only changed when ticked — changing it moves the user's incoming mail. Ask.
2. **Where the DNS lives.** On a Cloudflare account added to the panel → the panel writes the records. Elsewhere → the panel lists them and the user creates them.
3. **The mail host name** — default `mail.<first domain>`. It must be a name of its own: never a website's, a shop's, the panel's address, a webmail name, or the bare domain itself.
4. **Server provider** (AWS, Google Cloud, Hetzner…) — needed for opening ports and setting reverse DNS (PTR), which only the user can do in the provider's dashboard.
5. **A relay service account** (host, user name) if outbound port 25 is blocked. The relay **password** is typed by the user into the panel's field; never via chat.
6. **Mailbox passwords are the user's.** Tia never handles one; you must not either. The user types it on **Email → Mailboxes**, or presses **Make one** and writes it down (shown once).

Check requirements:
- Memory: about **350 MB** when quiet; server with at least **1.4 GB** RAM in all.
- OS: Ubuntu 26.04, Ubuntu 24.04, Debian 13; amd64 and arm64.
- **BillionMail** and SixPanel Email cannot run on the same server (both need port 25); the second install is refused.

## What gets installed

| Part | Does | Listens |
|---|---|---|
| Postfix | receives mail, sends what mailboxes write | 25, 465, 587 |
| Dovecot | stores mailboxes, IMAP/POP3, checks passwords | 993, 995 |
| Rspamd | spam scoring, DKIM signing, SPF/DKIM/DMARC checks, per-mailbox send limit | local socket only |
| Redis (its own) | spam-filter counters | local socket only |
| Roundcube (optional) | webmail | through nginx |

## Steps

### 1. Open the ports at the provider

SixPanel opens the mail ports on the server's own firewall when Email is installed (shown on **Server → Firewall → Port rules** as *Opened by SixPanel Email — follows the service*) and closes them on removal. It cannot open the **provider's** firewall (security group / VPC rule). The user must open TCP inbound there:

| Port | For |
|---|---|
| 25 | other servers delivering to you (cannot be moved to another port) |
| 465 | mail apps sending, TLS |
| 587 | mail apps sending, STARTTLS |
| 993 | IMAP over TLS |
| 995 | POP3 over TLS |

**Verify:** **Email** page → **Can mail reach this server?** → **Check reachability** (works before install too). Each port reads reachable, **Blocked by your server provider**, or **Nothing listens** (normal before install). Inbound 25 may read **Not checked from outside**. Same on **Server → Health**, row **Ports SixPanel needs**. `sudo sixpanel server firewall` lists the ports this server needs, mail ports included once installed.

### 2. Install the mail server

1. **Software → Email server → Install**, or **Install the email server** on the **Email** page. Optionally name the first domain and the mail host.
2. Read the pre-install check: everything reachable → **Install**; own firewall closes them → the install allows them; provider firewall closes them → the dialog lists the rule per port in that provider's click-path; outbound 25 blocked → mail will need a relay. In the last two cases **Install anyway** is allowed (receiving, webmail and mail between local addresses still work). **Check again** repeats the check. The install is refused only when it cannot run (e.g. another mail server already on port 25).
3. Takes a few minutes (packages, mail account, config, first certificate, port 25 test).
4. **Verify:** **Email → Overview** shows the services running and the checklist *Before mail can go out*:

| Line | Ticked when | Fix |
|---|---|---|
| Mail ports reachable from the internet | all five reach the server | provider rule per port, then **Check reachability** |
| DNS records applied | every mail domain's records applied | **Apply DNS records** |
| Certificate of the mail host | Let's Encrypt's, not self-signed | **Get the certificate** |
| A way out for mail | outbound 25 open, or relay's last message accepted | **Set up a relay**, **Send a test message**, **Test port 25** |
| Reverse DNS (PTR) | server IP names the mail host | provider setting (warning only) |

### 3. Add a mail domain and publish its DNS records

1. **Email → Domains → Add a mail domain** (optionally tie it to its website).
2. Open **DNS records** on the domain. It shows needed vs present:

| Record | Name | Why |
|---|---|---|
| A (and AAAA) | the mail host | where servers and apps connect — **DNS only** (the one non-proxied record) |
| MX | the domain | mail for the domain comes here |
| TXT (SPF) | the domain | this server may send for it |
| TXT (DKIM) | `<selector>._domainkey.<domain>` | signing key |
| TXT (DMARC) | `_dmarc.<domain>` | policy for forged mail |
| SRV | `_submissions._tcp`, `_submission._tcp`, `_imaps._tcp`, `_pop3s._tcp` | mail apps find the servers |

3. **Ask the user**, then press **Apply** (Cloudflare-held zones). Apply re-reads the zone, writes what is missing, corrects SixPanel's own records, **merges SPF** (existing senders stay allowed), keeps an existing DMARC, deletes nothing. An MX pointing elsewhere is changed only if ticked. New domains get DMARC `quarantine`, or `none` when their SPF already names another sender.
   For DNS not on Cloudflare: give the user the exact list from this page to create at their provider.
4. **Verify:** **Check delivery** on the domain shows each line green; from outside, `dig +short MX example.com`, `dig +short TXT example.com`, `dig +short TXT _dmarc.example.com` and `dig +short A mail.example.com` (must return the **server IP**, not Cloudflare's) match the page.

The **DNS** tab of the **Cloudflare** page shows the same records, the mail host marked **DNS only — mail host**.

After moving to a new server, the SPF still names the old address: tick **Change it** on that address and Apply.

### 4. Get the mail host certificate

1. Once the mail host's A record points here: **Email → Overview → Get the certificate**. Through Cloudflare DNS when a token holds the zone, else over port 80. Renews by itself.
2. **Verify:** checklist line *Certificate of the mail host* is ticked; mail apps stop warning. `sudo sixpanel ssl status mail.example.com` lists it.

### 5. Reverse DNS (PTR)

**Email → Overview** shows the exact request, e.g. "set the reverse DNS of `203.0.113.10` to `mail.yourdomain.com`". It is set at the provider, not in the DNS zone:
- **Google Cloud:** Compute Engine → VM instances → the VM → **Edit** → **Network interfaces** → interface → **External IPv4 address** → turn on **public DNS PTR record**, enter the mail host (domain verification first).
- **AWS:** needs an **Elastic IP**: EC2 → Elastic IPs → the address → **Actions → Update reverse DNS** (mail host A record must point at it first).
- Other providers: ask them.

**Verify:** `dig +short -x <server-ip>` returns the mail host; **Server → Health** stops warning. With a relay carrying the mail, PTR does not matter for receivers.

### 6. Outbound port 25 and a relay

Google Cloud always blocks outbound 25; AWS until asked; many others too.
1. **Email → Overview → Test port 25** (connects to a big mail server, sends nothing).
2. Blocked → either the user asks the provider to open it, or set **Email → Settings → Send through a relay**: host, user name, password (typed by the user; kept root-only, never shown again), **Port** on **Automatic** (tries 587, 465, 2525, 2587, 2465), and the relay's SPF name in **Its SPF name**. If **Settings → Alert email** already uses a relay, the card offers it in one press.
3. Saving signs in to the relay (sends nothing). It fails as **could not be reached on that port** or **refused the sign-in**; nothing is saved then.
4. Add the relay's own records under **Records this relay needs** (TXT, CNAME or MX only, inside the mail domain, one per line: `TYPE name value`), then **Apply DNS records** on the domain. An SPF line is merged into the one SPF record.
5. **Verify:** **Test the relay** succeeds; queued mail is sent at once; **Every port mail uses** shows outbound 25 as **blocked — mail goes through the relay**.

### 7. Mailboxes, forwarders, catch-all, autoresponder

- **Email → Mailboxes → Create a mailbox**: address, password (user types it, or **Make one** — write it down, shown once), size limit (0 = none), name. the mailbox's **Password** button sets a new one (apps must sign in again). **Edit**: size, **Suspend sign-in**, **Suspend incoming mail**. **Remove** keeps the mail aside unless **Delete its mail too** is ticked.
- **Email → Forwarders**: address → one or more addresses (a copy stays if it is also a mailbox).
- **Unrouted mail** (per domain): refused by default; can forward to one mailbox of the same domain, or refuse with a message. Never forwarded outside the domain.
- **Autoresponder & filters** on a mailbox: auto-answer (subject, message, days between answers, optional dates); filters move / forward a copy / mark read / delete by sender, recipient or subject.
- Domain **More**: **New DKIM key** (apply DNS records right after), **Suspend**, **Remove** (mailboxes only if ticked; mail kept unless ticked too).
- **Verify:** the mailbox appears in the list; a mail app signs in with the whole address on IMAP 993 / SMTP 465 or 587 (see *Mail app settings*).

Mail app settings (most apps auto-detect):

| | Server | Port | Security |
|---|---|---|---|
| IMAP | mail host | 993 | SSL/TLS |
| POP3 | mail host | 995 | SSL/TLS |
| SMTP | mail host | 465 or 587 | SSL/TLS or STARTTLS |

User name = whole address. The mailbox's **Settings for mail apps** card shows the same. If 587/465 are blocked on the user's network, **Email → Settings → Extra ports for mail apps** can turn on **2525** / **2587** (like 587, STARTTLS) or **2465** (like 465, TLS) — off by default, asks first, also needs opening at the provider.

### 8. Programs sending mail

A website, contact form or 6amMart (its **Mail Config** page) signs in with a mailbox's address and password on **465 or 587**. Port 25 relays nothing for anyone. PHP `mail()` / `sendmail` is **off** on every site; turning it on (site's **PHP** page, **Settings → sendmail** for Node.js/Python/Java, 6amMart **Advanced → PHP**) is the owner's decision and a spam/blocklist risk — recommend an SMTP mailbox instead.

### 9. Webmail (optional)

1. **Email → Webmail → Install the webmail** (Roundcube).
2. **Turn on** per domain (asks first): it points `webmail.<domain>`, `autoconfig.<domain>`, `autodiscover.<domain>` here through Cloudflare (proxied) and gets their certificate. For a domain that is a subdomain, the webmail name is flattened (e.g. `webmail-shop.example.com`).
3. **Verify:** `https://webmail.<domain>` opens Roundcube; sign in with the whole address and mailbox password.

### 10. Test delivery (outward-facing — ask first)

- **Email → Settings → Send a test message**: pick a mailbox, type an address of the user's at another provider (given by the user), **Send**. Waits up to 30 s for the log: queue id, **status=sent / deferred / bounced**, receiving server's reply.
- Or **Send a test email** on a mailbox; **Open the delivery log** follows it.
- **Verify:** status=sent, then ask the user whether it arrived in the inbox or spam. **Check delivery** on the domain covers MX, mail host, PTR, SPF, DKIM, DMARC, relay records, block lists, outbound 25 and the certificate.

## If it fails

| Symptom | Fix |
|---|---|
| Mail goes to spam | **Check delivery**; fix each red line — most often PTR or a missing record |
| No mail arrives | **DNS records**: MX → mail host, mail host → this server (DNS only). Inbound 25 open at the provider |
| Mail does not leave | **Overview → Test port 25**; blocked → provider or relay. Then **Send a test message** shows the remote answer. **Queue** says why each message waits |
| Relay: 550/554 5.7.x "not verified" | Verify the domain in the relay's account, add **Records this relay needs**, **Apply DNS records** |
| Relay: 535 | Wrong relay user name/password — user re-enters it |
| Relay: 421/451/452 rate/quota | Wait or raise the limit with the relay; Postfix retries |
| Relay: 5xx spam/policy | **Check delivery** (SPF, DKIM, DMARC, PTR) and the message content |
| Mail app cannot send (waits on 587/465) | **Check reachability**; if blocked, turn on the suggested extra port and set the app to it |
| Mail app warns about the certificate | **Get the certificate** once the mail host points here |
| A service is not running | **Overview → Restart the mail server**; **Server → Health** row **Email server** names which |
| Mail host name refused | It clashes with a site/shop/panel/webmail name or is a bare domain — choose another |
| Webmail **Turn on** blocked | Its name was taken by something else — free it first |
| Origin lock refuses to switch on | A webmail/autoconfig name points straight at the server — proxy it or leave the lock off |

## Ask the user first

- Changing an existing MX that points elsewhere (moves their incoming mail), and **Apply** of DNS records in general.
- Sending any test message (**Send a test message**, **Send a test email**, alert-email test) and the recipient address.
- Setting or changing the relay, and turning extra ports on or off.
- **Retry now** / **Delete** in the **Queue** (deleted mail is never delivered; senders are not told).
- **Remove** a mailbox, a domain, **Suspend**, **New DKIM key**, renaming the mail host.
- **Remove the email server**; with **Also delete every mailbox and its mail** (requires typing `DELETE MAIL`) it is irreversible.
- Turning PHP `mail()`/`sendmail` on for a site.
- Anything at the provider (ports, PTR) and choosing DMARC policy beyond what the panel sets.
- Passwords: never request or relay a mailbox or relay password through chat; the user types it into the panel.

## Limits and facts

- Ports in: 25, 465, 587, 993, 995 (+ optional 2525, 2587, 2465). Plain IMAP 143 local only (for webmail); POP3 110 and 4190 never opened.
- Ports out: 25, and relay ports 465, 587, 2525, 2465, 2587.
- Default send limit: **300 messages per mailbox per hour** (**Email → Settings**).
- Brute force: 5 wrong passwords in 10 minutes ban the address for an hour, on every mail port.
- Largest message: **25 MB** by default. Spam filter: lenient / normal / strict.
- Test messages: at most **10 per hour** leave the server; result wait up to 30 s.
- Junk and Trash empty after **30 days**.
- One mail host serves every domain on the server; it is the only DNS-only record the panel writes.
- Reachability: after install, port 25 is judged from the mail log (any outside connection in the last three days).
- IPv6 sending only when the server has an IPv6 route; rechecked every five minutes.
- Removing the email server keeps mailboxes, mail, passwords and DKIM keys unless explicitly deleted; the mail host's DNS-only record is removed.
- Email marketing: **BillionMail** from **Software**, but never on the same server as SixPanel Email.
