# Security, firewall and SSH

## When to use this

- The user wants to harden the panel login: two-factor, the secret entry code, a panel domain, the panel port, a login IP allowlist, blocked addresses.
- The user wants the server's own firewall on, a port opened or closed, an address blocked, or "only Cloudflare may reach this server".
- The user wants to change SSH: password login off, root login, a new SSH port, the SSH sign-in email, fail2ban bans.
- The user wants to give somebody else access (a temporary login, the public demo login) or wants to know who did what (the activity log).
- The user, or you, is locked out of the panel or the server. Jump to **Lockout recovery** below.

The in-panel Terminal, SSH access for one project or website, "let an agent work on the server itself", and FTP/SFTP users are in `ftp-sftp-and-terminal.md`.

## Before you start

Read these facts first; they decide how careful you must be.

- **The panel runs as root.** Whoever can log in to the panel can do anything on the server. Treat the panel link, username and password like a root SSH key.
- **Root SSH beats the panel.** Anyone with root SSH can reset the panel password, turn two-factor off and put the panel back on its IP address, one command each. That is the way back in for every lock below, so guard SSH just as carefully, and never lose it.
- **The panel link is a secret.** It ends in a secret entry code. `sixpanel info`, `sixpanel url`, `sixpanel panel open` and `sixpanel entry-code` print it. Do not paste their output into chat, a ticket, a commit or a log. Tell the user to read it in their own terminal.
- **You cannot answer "Confirming it is you".** Opening a root terminal, turning SSH on, adding an SSH key, making a temporary login, changing the entry code or the allowlist, and similar actions ask for the user's current 6-digit code (or their panel password when two-factor is off). The user does those in the panel. Never ask the user to paste a code or password into chat.

Which access to use:

| Job | Where |
|---|---|
| Lockout recovery | SSH as root (or `sudo`), `sixpanel` CLI |
| Panel port | CLI only (`sixpanel port`) |
| Panel domain | panel (**Security → Access → Panel address**) or CLI (`sixpanel domain`) |
| 2FA enrolment, temp logins, demo on, allowlist add, Close IP access | panel only |
| Server firewall rules, SSH settings, fail2ban | panel only (**Server → Firewall**, **Security → SSH**, **Security → Brute-force protection**); the CLI has only the rescue `sixpanel server firewall off` |
| Activity | panel (**Activity**, or **Security → Activity log**) |

The CLI must run as root. As a normal login user, type the command anyway (it re-runs itself through `sudo`) or put `sudo` in front. In a script, use `sudo sixpanel ...` directly. `sp` is the same tool. `sixpanel help <command>` shows the exact usage on that server; if a command here disagrees with it, the server's help wins.

Ask the user before you start:

1. Do you have root SSH (or a sudo user) to this server, and does it work right now?
2. Does your hosting provider offer a web console (Linode LISH, AWS Session Manager, Hetzner console)? It is the last way in.
3. Is your own IP address stable? (Decides whether an allowlist or an SSH-from-my-IP rule is safe.)
4. Is the server behind Cloudflare?

## The lock-out safety rule (follow it for every firewall, SSH, allowlist and domain change)

1. Keep one working SSH session open for the whole change. Do not close it.
2. Make the change.
3. From a **second, new** connection (a new SSH login from the user's computer, or the panel in a new private browser window) prove you can still get in.
4. Only then close the first session.
5. Before the change, write down the rescue command for it (see **Lockout recovery**) somewhere the user can read without the panel.

A connection the server makes to itself (`ssh` typed into the panel's Terminal) does not prove anything about the provider's firewall.

## Steps

### 1. Check the starting state

1. Print the overall state:
   ```bash
   sudo sixpanel doctor
   sudo sixpanel ssl status
   sudo sixpanel panel ip-access show
   sudo sixpanel allowlist
   sudo sixpanel block
   sudo sixpanel unlock
   sudo sixpanel origin-lock status
   ```
   **Verify:** each answers without an error. `unlock` with no argument lists locks and changes nothing.
2. Panel: **Security → Security score**. Each line is **Done**, **To do** or **Does not apply**. **Fix** applies the fix through the same route as its tab; **Open** goes to the page where the decision is the user's.
   **Verify:** the score lists two-step sign-in, panel domain with HTTPS and IP closed, SSH keys only, no root password login, fail2ban for SSH, the server firewall, Cloudflare-only traffic, automatic security updates, a waiting restart, alert email, SSH sign-in email, and PHP mail()/sendmail off.

### 2. Username and password

- **Change the username:** **Security → Sign-in → Your login name** → type the new name → **Change username**. 3 to 32 characters: small letters, numbers, dot, dash, underscore. The old name stops working at once. The panel asks for the password (and code) every time.
  CLI: `sudo sixpanel username` shows it; `sudo sixpanel username set <name>` changes it.
  **Verify:** `sudo sixpanel username` prints the new name.
- **Change the password:** **Security → Sign-in**: current password, new one twice, save. 8 characters minimum, 72 bytes maximum. It signs out every other browser.
- **Forgotten password:** the user runs `sudo sixpanel password reset` in their own terminal. It confirms, then prints a new password. To set a chosen password without it appearing on the command line:
  ```bash
  read -rs NEW && printf '%s' "$NEW" | sudo sixpanel password --stdin
  ```
  The CLI refuses a password given as an argument. Never write a password into a command.

### 3. Two-factor login

- It is set up at first login and should stay on. The enrolment screen offers **Not now — continue without two-factor login**; skipping is written to the activity log.
- **New phone:** **Security → Sign-in → Two-factor login** → the button to move to a new phone → scan the fresh code. Other owner browsers are signed out.
- **Lost phone:** `sudo sixpanel 2fa off`. It forgets the phone and signs out every owner browser. The next login shows a fresh QR code.
- **Sign-in from AllsWeb** (servers ordered from AllsWeb): `sudo sixpanel sso` shows it, `sudo sixpanel sso off` switches the one-click sign-in off.
- **Confirming it is you:** **Security → Sign-in → Confirming it is you**: **Every time**, **2 minutes**, **5 minutes** (default) or **15 minutes**.
- **Logged-in devices:** **Sign out** on a row, or **Log out everywhere else**. A session lasts 7 days and ends after 24 hours idle.

**Verify:** **Security → Sign-in** shows two-factor as on.

### 4. Secret entry code (the end of the panel link)

- Panel: **Security → Access → Panel address → Change entry code** → confirm. The new link is shown once; the old link dies at once on every device.
- CLI: `sudo sixpanel entry-code reset` (it prints the new link: let the user run it and read it themselves). `sudo sixpanel entry-code` shows the current code and link.
- Servers from before 1.5.7 may have the old link in `/var/log/nginx/error.log` (readable by the `adm` group). Changing the entry code makes those lines useless.

**Verify:** the old link answers a blank "not found" page; the new one opens the login page.

### 5. Give the panel its own domain

Ask the user first: a misspelt name plus a certificate is a classic lockout.

1. Without Cloudflare connected: make an **A record** for the name pointing at the server (the page shows the value).
2. Safer path, checks the name resolves here before saving:
   ```bash
   sudo sixpanel domain panel.example.com
   ```
   Or in the panel: **Security → Access → Panel address → Custom domain** → **Make the panel live on this address**.
3. A name already used by a 6amMart project or a website on this server is refused; `--force` does not lift that.
4. With Cloudflare, the record is created **proxied**. A name deeper than one level below the Cloudflare domain is offered a flattened spelling (`panel-shop.example.com`).

**Verify:** `sudo sixpanel ssl status` lists a certificate for the panel domain; **Panel address** shows the domain with an active HTTPS chip; the panel opens at `https://panel.example.com/<code>` in a new browser window.

Optional, after the domain works: open the panel **at the domain** and press **Close IP access** (**Security → Access → Panel address**). It is offered only after the domain answered from the internet and only while you are reading the panel at that domain. **Reopen IP access** undoes it. Rescue: `sudo sixpanel panel ip-access open` (needs the panel running), then `sudo sixpanel info` for the address. To drop the domain completely: `sudo sixpanel domain none` (also brings the IP address back).

If the job says the new address answered but not with the panel and shows `HTTP 403`: a Cloudflare rule turned the check away. Add an allow rule for the server's own IP in Cloudflare's IP Access Rules and run the job again.

### 6. Change the panel port

CLI only, because the panel restarts.

1. Open the new TCP port at the hosting provider's firewall **first**.
2. ```bash
   sudo sixpanel port 30000
   ```
   `sudo sixpanel port` shows the current port. `sudo sixpanel port random` picks a **new** random port (it does not restore the old one; to go back, name the old number).
3. **Verify:** the panel opens on the new port from the user's browser before you close anything.

### 7. Login IP allowlist (optional, risky)

Only when the user's IP is stable. Before adding the first address, give the user the rescue line `sudo sixpanel allowlist clear` to save.

1. **Security → Access → Login IP allowlist** → type `203.0.113.5` or `203.0.113.0/24` → **Allow this address**. May ask to confirm it is you.
2. The panel refuses a list that leaves out the address in use now. An empty list means off.

**Verify:** `sudo sixpanel allowlist` prints the list the panel enforces.

### 8. Block an address from the panel

1. **Security → Access → Blocked addresses** → address, range or one IPv6 address → a short reason → **Block this address**. Effective at once, whole panel, even mid-session. It does not block websites or shops.
2. The panel refuses to block your own address and `127.0.0.1`.
3. CLI: `sudo sixpanel block 203.0.113.5` adds; `sudo sixpanel block` lists; `sudo sixpanel block clear 203.0.113.5` removes one; `sudo sixpanel block clear` empties the list.

**Verify:** `sudo sixpanel block` shows the entry.

### 9. Server firewall (Server → Firewall → This server's firewall)

Off until turned on. Its own nftables table, `inet sixpanel_fw`; it does not touch fail2ban's, Docker's or the distribution's rules.

Always open, whatever the rules say: every SSH port, the panel port, 80 and 443 (and UDP 443 with HTTP/3). A rule that would close one of these is refused.

Every change is checked with `nft -c`, applied with a 60-second undo timer, and kept only when **Keep** is pressed in the browser. If the change cuts the browser off, the old rules come back in a minute by themselves. A banner offers **Keep** and **Undo now**; no other change starts while one waits.

1. Turn it on: the **Firewall** switch. The dialog lists every public listener that would stop answering (mail, FTP...), each **ticked** to stay open. Press **Turn on**, then **Keep** within 60 seconds.
2. Port rules: open a port or range (`3000-3010`), TCP, UDP or both, to everyone or a few addresses, or close one. A close rule wins over an open one. **Common port** fills the form; then **Add rule**, then **Keep**.
3. Addresses: **Block on every port** (applies even while the firewall is off; also the **Blocked for good** list) or **Allow to every port**. Refused: your own address, any signed-in address, the server's own addresses, loopback/link-local/multicast, ranges wider than `/8` (IPv4) or `/16` (IPv6).
4. **Block ping** is optional (uptime monitors using ping will say "down").
5. **What listens on this server** shows each port's state; **Suggested rules** has an **Allow** button per program the firewall would close.
6. **Download the rules** / **Import a file…** (**Replace my rules** or **Add to my rules**, then Keep).

Rules for SixPanel Email and the FTP server are written by SixPanel itself (*Opened by SixPanel Email* / *by the FTP server — follows the service*), have no Remove button, and need a **deny** rule to keep closed.

Docker-published ports are not filtered by this firewall (row says **Docker — not filtered here**); publish on `127.0.0.1` if they must not be public. If ufw or firewalld is also on, a port must be open in both.

**Verify:** `sudo nft list table inet sixpanel_fw` shows the rules in force (no table when off and nothing blocked). The **Activity** page has a line for the change and the Keep.

### 10. The hosting provider's firewall

The panel never edits the provider's firewall; the user (a human) applies it. Get the exact list for this server:

```bash
sudo sixpanel server firewall
```

Needed inbound TCP: 80, 443, the panel port, and keep **22 (SSH)**. With the FTP server: 21, 40000–40100, 2222. With SixPanel Email: 25, 465, 587, 993, 995. Database and Redis have no network port. Never apply a provider firewall whose default is "drop" without an SSH rule in it.

Optional edge lock for sites already behind Cloudflare: **Server → Firewall → Your hosting provider's firewall** shows the ruleset and the Cloudflare IPv4/IPv6 lists. Allow 80+443 from those lists only (keep 80, certificate renewal needs it), 22 from the user's IP or anywhere, the panel port only if the tab says it is still needed.

**Verify:** **Server → Firewall → Can the internet reach this server? → Check reachability**. Each port gets a verdict (**Open**, **Nothing listens**, **Only this server**, **Refused**, **Blocked by this server's firewall**, **Some addresses only**, **Blocked before it arrives**, **Blocked by your server provider**, **Not checked from outside**, **Domain only**, **DNS not answering**). With an edge drop rule, from the user's computer `curl --max-time 6 http://SERVER-IP/` must time out while `curl -I https://your-domain/` still works.

### 11. Allow traffic from Cloudflare only

On **Server → Firewall** and **Security → Access** (same switch as on the **Cloudflare** page). The server then answers web traffic only when it came through Cloudflare. The panel refuses to turn it on until every address this server serves is proved to go through Cloudflare, and names the one that blocks it. Mail ports are not affected. Warn the user: an uptime monitor or a payment callback that uses the bare IP stops working.

There is no CLI `on`. `sudo sixpanel origin-lock status` shows it; `sudo sixpanel origin-lock off` lifts it.

### 12. SSH settings (Security → SSH)

Precondition: an SSH key that already works on an account that can use `sudo`.

- **Password login** off is safer. **Key login** keep on. **Root login**: **No**, **With a key only**, **With a key or a password**.
- The panel writes `/etc/ssh/sshd_config.d/05-sixpanel-server.conf`, checks with `sshd -t`, confirms the values in force, then reloads. Open connections stay open. If another file wins, the change is put back and the message names that file.
- Refused by the panel: password login off when no sudo/root account has an accepted key and nobody signed in with a key in 30 days; password and key both off; key off when no such account has a password; root off when root is the only account that can sign in.
- Turning password login or root password login **on** asks the user to confirm it is them.

**Move SSH to another port** (two steps, so it can never strand you):
1. Type the port → **Add this port**. SSH listens on old and new; the server firewall opens the new one. Open it at the provider too.
2. From the user's computer: `ssh -p <port> user@server` and keep that window open. **Check again** → the card sees the connection → **Finish — close the old port**. The panel refuses without a live connection from another machine. **Cancel the move** returns to the old port.

**Email on every SSH sign-in:** turn it on here; needs email alerts on **Settings → Alerts**. Max one per account and address every six hours, twelve an hour.

**Verify:** `sudo sshd -T | grep -E '^(port|passwordauthentication|pubkeyauthentication|permitrootlogin) '`. Then a new SSH login from the user's computer works with a key.

SSH for the whole server is switched on/off on **Server → Terminal** (see `ftp-sftp-and-terminal.md`).

### 13. Brute-force protection (fail2ban)

**Security → Brute-force protection**:
- **Jails**: per service, failures before a ban, the window, the ban length (minutes). **Change**, or **Back to the defaults**. Written to `/etc/fail2ban/jail.d/zz-sixpanel-owner.local`, checked with `fail2ban-client -t`, reloaded; bans stay.
- **Banned now**: **Let in** lifts a ban; **Block for good** blocks on the server firewall.
- **Never ban**: **Add my address** adds the address in use (and lets it in at once if banned).
- **Start fail2ban** shows when it is installed but stopped.

**Verify:** `sudo fail2ban-client status sshd`.

### 14. Let someone else in

Never hand over the owner's own login.

**Temporary login** (**Security → Sharing → Temporary logins**): type what it is for → **How long?** (1 hour, 8 hours, 24 hours, 7 days) → **Create temporary login**. The panel names it (`temp1`...) and shows **The temporary login is ready** with the address, username and password, once. Up to 20 at once. No 6-digit code is asked of it.
- It can: deploy/update/roll back from the saved repository, start/stop/restart services, read logs and files, see database pages, Health and activity of the site, report problems, change an installed PHP/Node.js version for a website and its extensions, use a website's Cron jobs tab.
- It can never: change logins, 2FA, allowlist, temp/demo logins; see the panel address; reveal secrets or open `.env`; backups (password, restore, destination, test); database download/import/phpMyAdmin; create/delete projects; change/upload/delete files; update the server; addons; server cron; Cloudflare; certificates and domains; migrations; self-heal; install software or PHP/Node versions; open a terminal or touch SSH.
- End early: **Delete** on its row. CLI: `sudo sixpanel temp-login` lists, `sudo sixpanel temp-login revoke-all` deletes all. There is no CLI to create one.

**Public demo login** (**Security → Sharing → Public demo login**): optional note → **Switch the demo on** → confirm. Username `demo`; link is the panel link plus `#demo`. Read-only, sessions last 2 hours. **Everything it can see is effectively published**, including the real addresses of shops and websites: tell the user to keep it off on a live project. **New demo password** rotates it. Off: **Switch the demo off** or `sudo sixpanel demo off`. There is no `demo on` in the CLI.

**Verify:** **Security** shows the temporary login in its table or the demo as on; the activity log has a row.

### 15. Activity log

- **Activity** (Panel menu): timeline by day of everything asked of the panel (done, refused, failed) and every job the panel ran. Filters: **Who**, **Project**, **Kind**, **Outcome**, **When**, **Search**. Filters live in the address, e.g. `#/activity?outcome=failed`. **Details** shows who, from which address, the reason for a refusal, the job log. **Download CSV** up to 20,000 entries.
- **Security → Activity log**: the same record, filtered by short action name (`login-ok`, `site-create`, `2fa-skip`).
- What a request **sent** (form fields, passwords, file contents) and what is typed in a terminal are never recorded.

Use it first when "something changed and nobody knows why": set **Outcome** to **Refused** or **Failed**.

## Lockout recovery

All of these run over SSH as root (or from the provider's web console). Each says what it will change and asks first. Run the read-only form first, then the fix.

| Symptom | Read first | Fix |
|---|---|---|
| Forgot the login name | `sudo sixpanel username` | `sudo sixpanel username set <name>` (or change it later in the panel) |
| Forgot the panel password | — | user runs `sudo sixpanel password reset` (prints a new one) |
| Lost the 2FA phone | — | `sudo sixpanel 2fa off` |
| Panel domain broken | `sudo sixpanel ssl status` | `sudo sixpanel domain none` (back to IP:port) |
| IP access was closed and the domain fails | `sudo sixpanel panel ip-access show` | `sudo sixpanel panel ip-access open`, then `sudo sixpanel info` (needs the panel running; start it with `sudo sixpanel panel restart` if needed) |
| Secret link leaked | `sudo sixpanel entry-code` | `sudo sixpanel entry-code reset` |
| Login IP allowlist shuts you out | `sudo sixpanel allowlist` | `sudo sixpanel allowlist clear` |
| Your address is on the panel block list | `sudo sixpanel block` | `sudo sixpanel block clear <ip>` or `sudo sixpanel block clear` |
| "Password is right but it won't take it" (lockout or flood shield) | `sudo sixpanel unlock` | `sudo sixpanel unlock <ip>` or `sudo sixpanel unlock all` |
| Every site refuses direct visits (Cloudflare-only) | `sudo sixpanel origin-lock status` | `sudo sixpanel origin-lock off` |
| The server's own firewall blocks your address | — | `sudo sixpanel server firewall off` (from the provider console if SSH is blocked) |
| A helper must be cut off now | `sudo sixpanel temp-login` | `sudo sixpanel temp-login revoke-all` |
| Demo login must go now | — | `sudo sixpanel demo off` |
| Panel unreachable after a port change | `sudo sixpanel port` / `sudo sixpanel server firewall` | open that port at the provider, or `sudo sixpanel port <old-number>` |
| AllsWeb one-click sign-in unwanted | `sudo sixpanel sso` | `sudo sixpanel sso off` |
| SSH stopped working because of the provider firewall | — | provider web console: remove the firewall, add it back with a TCP 22 rule |
| SSH was turned off on Server → Terminal | — | panel **Server → Terminal → Turn SSH on**, or provider console: `sudo systemctl enable --now ssh.socket` (Ubuntu) / `sudo systemctl enable --now ssh` (Debian) |

Notes:
- `password reset`, `username`, `entry-code`, `domain`, `port`, `2fa off`, `sso`, `temp-login`, `demo off`, `allowlist`, `block`, `unlock`, `server firewall` work with the panel stopped. If the panel is down, the CLI stops it, writes, starts it again (10–20 seconds, each stage announced).
- `unlock all` also clears the flood shield, which lives only in the panel's memory.
- `server firewall off` switches the server firewall off, answers ping, takes every blocked address off (the activity log names them), drops a change waiting for Keep. Port rules and "allow to every port" addresses are kept.
- From SixPanel 1.5.8 the whole firewall page has CLI verbs: `sudo sixpanel server firewall status`, `on`, `rule add|remove`, `block`, `allow`, `address remove`, `ping on|off`, `keep <id>`, `undo <id>` (see `cli-reference.md`). Every change asks first and **undoes itself in 60 seconds unless kept**. `keep` is accepted only from a **new** SSH sign-in made after the change, from an address that is not the server's own; an agent never keeps a change itself: give the user the id, and let them open a new SSH connection from their own computer and run `sudo sixpanel server firewall keep <id>`, or press **Keep** on the page.
- `allowlist clear` needs no JSON reader. `allowlist` (show) and `temp-login` (show) need `python3` or `jq`: `sudo apt-get install -y python3`.
- Lock-free check of everything: `sudo sixpanel doctor --self` (host-only, needs nothing from the panel).

## If it fails

- **Panel domain does not open** → certificate not there yet → `sudo sixpanel ssl status`; to go back: `sudo sixpanel domain none`.
- **Too many wrong tries** → 20 wrong passwords or 5 wrong codes in 15 minutes from one address lock it for 30 minutes; 30 attempts in 15 minutes trip the flood shield → `sudo sixpanel unlock all`.
- **Account-wide code lock** (20 wrong codes in 15 minutes from any address; no code accepted for 15 minutes; an email is sent) → `sudo sixpanel unlock all` ends the wait. If the user did not cause it, someone has their password: change it.
- **A firewall change cut you off** → wait a minute; nobody pressed Keep, the old rules return.
- **"Too late — the server has put the previous rules back by itself."** → the minute passed; make the change again and press Keep in time.
- **Own address inside a blocked range** → provider console: `sudo sixpanel server firewall off`.
- **Site unreachable on the server IP after Cloudflare-only** → that is the switch working → `sudo sixpanel origin-lock off` if unwanted.
- **"The SSH server refused the new settings"** → the panel restored the previous file; the message quotes `sshd -t`; fix the hand edit elsewhere in `/etc/ssh/` first.
- **Panel will not open on a new server** → the panel port is closed at the provider (the server cannot detect this) → open it; get the number with `sudo sixpanel server firewall`.
- **Certificates stop renewing months after an edge firewall** → Cloudflare added addresses or port 80 was dropped → refresh the two web rules from the Firewall tab's lists; keep 80.
- **Temporary login user says "wrong username or password"** → expired, or a line missing → delete it and create a new one.
- **A helper sees "this is the read-only demo"** → they used the demo login, not the temporary login.
- **CLI says it reads the panel's JSON and this host has no JSON reader** → `sudo apt-get install -y python3` (or `jq`).
- **"sixpanel must run as root"** → put `sudo` in front.

## Ask the user first

Always get an explicit yes before:

- turning the server firewall on, changing rules, importing rules, blocking addresses, `server firewall off`;
- any SSH setting (password login, root login, key login, port move), or turning SSH off;
- **Allow traffic from Cloudflare only** on or off;
- adding a login IP allowlist, blocking a panel address, **Close IP access**;
- changing the panel port, domain, username, password or entry code (each can strand saved bookmarks, agents and scripts using the old address);
- `2fa off`, `password reset`, `sso off`;
- creating a temporary login or switching the demo on (both publish a way in), and `temp-login revoke-all` / `demo off` (they sign people out);
- any change at the hosting provider's firewall (the user applies it).

## Limits and facts

- Panel URL form: `https://SERVER-IP:PORT/SECRET-CODE`; port is a random high number picked at install.
- Sessions: 7 days, end after 24 hours idle; demo 2 hours; "Log in as" up to 2 hours.
- Confirmation window: default 5 minutes (Every time / 2 / 5 / 15). Password, username, 2FA changes, and every Tia root command ask every time.
- Lockouts: 20 wrong passwords or 5 wrong codes in 15 min → 30 min per address; 30 attempts in 15 min → flood shield; 20 wrong codes per account in 15 min → no codes for 15 min.
- Password: 8 characters to 72 bytes. Username: 3–32, `a-z 0-9 . - _`.
- Temporary logins: up to 20; 1 h, 8 h, 24 h or 7 days.
- fail2ban default for SSH: 5 failures in 10 minutes → 1-hour ban. FTP the same.
- Server firewall: 60-second Keep; up to 200 rules, 20 source addresses each; block ranges no wider than `/8` / `/16`; rules at `/etc/sixpanel/firewall/rules.nft`, loaded by `sixpanel-firewall.service`, re-checked every 5 minutes.
- Reachability check (by AllsWeb, only this server's own address): at most ten checks per server in ten minutes.
- SSH settings file: `/etc/ssh/sshd_config.d/05-sixpanel-server.conf`. fail2ban owner settings: `/etc/fail2ban/jail.d/zz-sixpanel-owner.local`.
- Panel's own error log since 1.5.7: `/var/log/nginx/panel/error.log` (root and `www-data` only).
- Activity: kept 365 days (archive bound 32 MB compressed); CSV up to 20,000 rows; shows newest 100 matches, **Show older** for more.
- Shop traffic protection (no setup): rate limits per request kind return `429`; per-shop queue of 16 requests per PHP worker; PHP `mail()`/`sendmail` off on new sites.
- Tia can read all of this and propose firewall/fail2ban changes; a firewall change still waits for the user's Keep. She never changes who may sign in over SSH.
