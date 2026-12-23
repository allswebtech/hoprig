# First login, setup wizard, plans, addons and finding your way

## When to use this

- SixPanel was just installed and the user has to sign in the first time and
  finish the setup wizard (password, panel address, two-factor, email alerts).
- The user asks what is free and what needs **SixPanel Pro** / **Pro+**, wants
  to connect their AllsWeb account, start the Pro trial, or redeem a code.
- The user needs the **6amMart for SixPanel** addon (or another addon), or a
  6amMart shop keeps bouncing to a licence activation form.
- You need to find which panel page or tab holds a feature, where a file lives
  on the server, or what happened on the server (**Activity**).

## Before you start

**What you need:**

- The **Panel URL** (with the secret entry code at the end), the **username**
  and the **password** the installer printed. Lost? Over SSH:
  `sudo sixpanel info` (URL and username), `sudo sixpanel username`,
  `sudo sixpanel password reset` (new password, see "Ask the user first").
- The panel port, 80 and 443 open at the hosting provider (see `install.md`).
- The user's phone with an authenticator app (Google Authenticator, Aegis,
  Authy, 1Password …) for two-factor login.

**Who does what.** The browser steps (login, 2FA QR code, passwords, purchase
codes, approving on allsweb.com) are the **user's**. You guide them page by
page; you never type their password, TOTP code, API token or purchase code for
them, and you never ask them to paste one into chat. Secrets go into the
panel's own (hidden) fields, typed by the user.

**Ways to act on the server:**

| Access | Use it for | Notes |
|---|---|---|
| SSH + `sixpanel` CLI | Everything in this skill's runbooks; rescue when the panel is down | Root/sudo. `sixpanel help`, `sixpanel help <cmd>`, `man sixpanel`. |
| Panel pages | Wizard, Pro/AllsWeb account, addons, anything visual | The user's browser. |
| SixPanel API | A billing system or script | Keys made on **Settings → API keys** (shown once). |
| MCP | The user's own AI agent connected to the server | **AI agent** in the main menu (**AI → Connect** on 1.6.1 or older), or one project only on the project's **AI agent** page. Needs no Pro since SixPanel 1.6.0 (a server on 1.5.8 still needs Pro for it). |

## Steps — first login and the setup wizard

### 1. Open the whole address

Have the user paste the **entire** Panel URL, e.g.
`https://<server-ip>:<port>/<secret-code>`, and bookmark it. The panel is
always `https`.

**Verify:** a login page appears. A blank "not found" page means the entry code
is missing or wrong (on purpose, to hide the login page). Nothing loading at all
means the provider firewall (see If it fails).

### 2. Accept the certificate warning once

Until the panel has its own domain it uses a self-made certificate. The browser
says "Your connection is not private": **Advanced**, then continue. The
connection is still encrypted. The warning also appears later when the panel is
opened by IP instead of its domain; that is normal.

### 3. Log in

Username (`admin` + random characters) and password from the installer.

**Verify:** on a new server the **setup wizard** opens instead of the panel.

### 4. Walk the setup wizard (four steps and a finish screen)

The wizard is about the panel, not a project. Until it is finished the login
can run the wizard and nothing else (turning two-factor on, or the finish
screen's way out, ends that). Each step has a button that moves on
without doing it (**Skip this step**, **Decide later**, **Set the panel address
later**); a done step shows **Continue**. **Exit setup** (under the list of
steps; not on phones) leaves the wizard.

1. **Welcome** — **Language**, **Panel timezone**, **Your email address**
   (pre-filled from the browser). The email matters: certificates are issued
   against it and alerts go to it. The panel timezone is only the panel's clock
   (displays, backup and task schedules); every database stays on **UTC**.
   Press **Save and continue**. **Verify:** step marked **done**.
2. **Password** — **Current password**, **New password**, repeat;
   **Suggest a strong password** shows one once for the password manager; then
   **Change password** (signs out every other browser). Or **Keep the current
   password** (24 random characters; change it if the installer output may have
   been seen by others — e.g. it passed through an agent's log).
   **Verify:** step marked **done**.
3. **Panel address** — moves the panel to a name like `panel.example.com` with a
   real certificate. Type the **Panel domain** (no `https://`, no slash), press
   **Check**. Three outcomes: on Cloudflare under the connected account (one
   click); on Cloudflare under another account (enter **Account ID** and **API
   token** in the hidden field — the user types it); not on Cloudflare (the
   panel shows the exact **A record** to create, then **check again**). Press
   **Make the panel live on this address**; one job creates the record (when it
   manages the Cloudflare zone), waits for DNS, gets the certificate and
   rewrites the web server. **Verify:** "Your panel has a new address" with a
   button to open it. The IP:port address keeps working beside it until the
   user closes it under **Security → Access → Panel address**.
4. **Two-factor** — the user scans the QR code (or types the setup key) in the
   authenticator app, enters the current 6-digit code, presses **Turn on
   two-factor login**. **Not now — continue without two-factor login** is a real
   way through (logged in Activity; turn on later on **Security**). Recommend a
   phone the user keeps. **Verify:** signing out and in asks for username,
   password and the 6-digit code.
5. **Finished** — **Panel setup complete**, or **You can finish these later**
   with the open steps named. Two optional buttons:
   - **Set up email alerts** (same form as **Settings → Alerts**): pick the mail
     provider, the user adds user name, password, a *send from* and a *to*
     address, then **Send a test email**; a passing test saves the settings.
   - **Turn on daily backups** (keeps 7 daily, 4 weekly, 3 monthly, encrypted
     on this server; add off-server storage later on **Backups**).
   Then **Create your first project** (next runbook: domains and app install).

**Verify overall:** **Home** opens and shows processor, memory and disk;
**Server → Health** runs its 30+ checks, each failure with a one-line fix.

Email alert providers (choosing one under **Your mail provider:** fills server, port, security):

| Provider | Fills | User name | Password |
|---|---|---|---|
| Resend | `smtp.resend.com`, 2465, SSL/TLS | `resend` | a Resend API key |
| Brevo | `smtp-relay.brevo.com`, 2525, STARTTLS | SMTP login from *SMTP & API* | SMTP key (not API key) |
| SendGrid | `smtp.sendgrid.net`, 2525, STARTTLS | `apikey` | API key with *Mail Send* |
| Mailgun | `smtp.mailgun.org`, 2525, STARTTLS | domain SMTP login | its SMTP password |
| Amazon SES | `email-smtp.us-east-1.amazonaws.com`, 2587, STARTTLS (change region) | SES SMTP credentials | SES SMTP password |
| Gmail | `smtp.gmail.com`, 587, STARTTLS | Gmail address | an app password |
| Outlook / Microsoft 365 | `smtp.office365.com`, 587, STARTTLS | the address | its password, Authenticated SMTP allowed |
| Zoho Mail | `smtp.zoho.com`, 587, STARTTLS | the address | app-specific password if 2FA is on |

Hosts often block outbound 25/465/587: if a test times out, try the
2000-series port with the same encryption (2465 TLS, 2587/2525 STARTTLS). 465 and
2465 are TLS from the first byte; 587, 2587, 2525 use STARTTLS. An empty password
field keeps the saved one only for the same SMTP server.

### 5. "Setup is not finished" afterwards

If a step was left open, every page shows **Setup is not finished** /
**Still to do:** with **Finish setting up**. Where a "no" is valid it offers
**Keep my current password** or **Keep the panel on its IP address** (confirm
once; logged). With **Language, timezone and email** or **Two-factor** open,
only **Finish setting up** is offered.

**The order matters for "Keep the panel on its IP address".** Until the wizard is finished
(or left with **Exit setup**) the login is limited to the wizard's own screens,
and this answer is not one of them (**Keep my current password** is): pressed then, it
is refused with "finish the first-run setup first". So answer the wizard first
(Two-factor turned on or **Not now**, then the finish screen), and only then
use the banner's **Keep the panel on its IP address**. Inside the wizard, **Set
the panel address later** moves on without recording an answer; the banner
then still lists **Panel address**.

## Steps — plans: free, Pro, Pro+

**Free, with no account and no limit:** projects, websites, domains and HTTPS,
databases, email, backups, files, security, monitoring and its alert emails,
updates.

**SixPanel Pro** (price on allsweb.com is the one that counts; the manual names
$5 a month): Tia the AI assistant (chat, **Ask Tia**, automations), AI analysis
of incidents, Create/Build with AI, AI providers (AllsWeb AI or the
user's own), MCP for the user's own AI agent, Tia on Telegram and WhatsApp, and
the project-account `sixpanel` command set. AI requests are paid from the
account's **AI credit** (AllsWeb AI) or the user's own provider. One Pro covers
every server connected to the account.

**SixPanel Pro+:** Pro plus **Accounts** (packages, resellers, users).

Without Pro every AI page still opens with an upgrade card; nothing is deleted.

### Connect the AllsWeb account

1. **Settings → AllsWeb account** → **Connect AllsWeb account**.
2. The panel shows a short code; the user presses **Open allsweb.com**, signs
   in, checks the code matches and presses **Approve**.
3. The panel notices within seconds. No password is typed into the panel; the
   code lasts 15 minutes (**Get a new code** if it expires).

**Verify:** the card shows **Connected as**, **Plan** (Free / Pro / Pro+ /
Pro trial …), **AI credit**, **Support**.

### Pro trial, purchase, codes

- **Start a …-day free trial** (the panel shows the number of days; once per account and per email address, no
  card), then start the trial on allsweb.com, then **I have started
  it — check again** in the panel.
- **Upgrade to Pro** / **Upgrade to Pro+** opens allsweb.com; after paying press
  **I have upgraded — check again** or **Refresh**.
- **Activate with a code** (account must be connected): the user pastes an
  AllsWeb coupon or a CodeCanyon purchase code for SixPanel and presses
  **Activate**. Coupons are 16 letters/digits (no I, O, 0, 1) and give 12 months.
  Or **Redeem it on allsweb.com**.

**Verify:** a **Pro** (or **Pro trial**, **Pro+**) badge appears after the
version under the panel's name.

If allsweb.com is unreachable the panel keeps the last answer for up to 7 days.
**Disconnect** stops AI on this server only; plan and projects are untouched.

## Steps — addons (6amMart for SixPanel and others)

An addon is an extra from AllsWeb. **6amMart for SixPanel** (paid, sold on
CodeCanyon) is what creates, installs and updates 6amMart shops; without it
**Projects → Create new project** offers only website kinds.

- **Free addon:** **Addons** → **Available addons** → **Install**.
- **Paid addon:** the user pastes the **Purchase code** (CodeCanyon:
  **Downloads** → item → **License certificate & purchase code**) or the
  **Licence code** (bought on allsweb.com) on the addon's card and presses
  **Activate**. The addon then downloads and installs by itself.
- **Zip instead:** **Upload an addon zip** (upload as downloaded; if unzipped,
  re-zip the `sixpanel-addon-<name>-<version>` folder), then activate on the card.

Every addon is checked before install: AllsWeb signature, every file, size
(max 64 MB), clean unpack, required SixPanel version. Any failure installs
nothing.

**Verify:** the addon is under **Installed addons**, **Active** (paid) or
**Free**; for 6amMart, **Projects → Create new project** now offers **6amMart**.
A server that ran SixPanel before addons shows 6amMart as **Included with this
server — installed before addons**.

Licence facts: one purchase code active on one server at a time; renewed weekly
(**Refresh licence** now); works offline up to 30 days past expiry; move with
**Release (move to another server)**. A lapsed licence never takes a shop down:
serving, backups, certificates, monitoring, rollback and migration go on; only
creating, installing, updating and deploy-on-push wait. Tia never handles a
purchase code; neither should you.

## Steps — 6amMart CodeCanyon activation (inside the shop)

Symptom: the shop is installed, admin sign-in works, and every admin page
bounces to an activation form. That is 6amMart's own licence check, not a broken
install.

1. Open the project → **Deploys**. The activation card says whether this
   codebase checks activation at all, whether it is activated, and whether the
   panel holds a code.
2. The **owner** enters **CodeCanyon username** and **purchase code** (36
   characters, `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`) and presses **Activate**.
   **Use the code saved on this server** re-runs it later.
3. The React storefront is a separate CodeCanyon item with its own code and its
   own card on **Deploys** once the website is deployed (symptom: "Please check
   activation for react web").

**Verify:** the admin pages answer normally; **Server → Health** row
**CodeCanyon activation** is fine. "not applicable" means the build has no
check: nothing to do. After a domain change, activate again for the new address
(6amMart re-checks about a day later).

## Panel map — where things live

The menu has two groups. **Panel** pages act on the whole server; **Project**
pages on one project. URLs: `…/#/server` is a Panel page,
`…/#/p/<project>/logs` a Project page. **Search** (Ctrl K / ⌘K / `/`) finds any
page, tab, setting, project or manual section by common words (e.g. *cron*,
*SSL*, *ufw*). The **bell** lists approvals waiting and what needs attention.

**Server-wide pages and tabs:**

| Page | Tabs / what it holds |
|---|---|
| **Home** | System monitor (opt-in history), per-service usage, project cards, Backups, Recent activity |
| **Projects** | Create and list 6amMart projects, websites and apps |
| **Email** | Overview, Domains, Mailboxes, Forwarders, Queue, Delivery log, Webmail, Settings |
| **Cloudflare** | Overview, DNS |
| **Server** | Health, Monitoring, Services (incl. **Restart this server**), Memory, Disk, Database, Cron jobs, Terminal, Firewall, Info |
| **Software** | All software, PHP, Node.js |
| **Backups** | Destinations, schedule, restore, restore test |
| **Activity** | Everything that happened (below) |
| **Security** | Sign-in, Access, SSH, Brute-force protection, Security score, Sharing, Deploy keys, Activity log |
| **AI** (Pro) | Tia, AI Coding (the notice of its removal), Skills, Automations, Monitoring, Connect, Chat apps, Providers, Settings |
| **Accounts** (Pro+) | Packages, resellers, users |
| **Migration** | Servers, One project, Bring here, Everything, Import from cPanel |
| **Addons** | Installed and available addons |
| **Settings** | General, Alerts, Repairs, Performance, Maintenance, Updates, AllsWeb account, Problem reports, API keys, Webhooks |

**A 6amMart project's pages:** Overview (incl. maintenance mode), Deploys,
Domain & SSL, Database, App .env, Logs, Web Rules, SSH/FTP, Vhost, Staging &
Testing, AI agent, SixChecker, Advanced (Files, Cron jobs, Services,
PHP, Terminal).

**A website's or app's pages** (only those its kind uses): Overview, the kind's
own page (Docker app, Build with AI, WordPress, Reverse proxy), Deploys,
Domain & SSL, SaaS domains, Database, Environment, Logs, Web Rules, Vhost, PHP,
Caching, Cron jobs, Files, Terminal, SSH/FTP, Backups, Staging & Testing,
AI agent, Settings.

Three different "updates", often confused:

| What should be newer | Panel | SSH |
|---|---|---|
| The user's 6amMart code | **Deploys** → **Get the latest code** | `sudo sixpanel deploy` |
| SixPanel itself | **Settings → Updates** → **Panel updates** | `sudo sixpanel server update` |
| The OS (security fixes) | **Settings → Updates** → **Server security updates** | `sudo sixpanel server os-update` |

## Where things are on disk

| Path | Contents |
|---|---|
| `/opt/sixpanel` | SixPanel: panel, CLI, installer, settings file |
| `/opt/sixpanel/data/panel` | the panel's own state |
| `/opt/sixpanel/data/backups` | local backups (root only) |
| `/opt/sixpanel/.previous` | the previous release kept by the last update |
| `/etc/sixpanel.conf` | the file the CLI reads to find the install |
| `/var/www/admin`, `/var/www/react` | first project's 6amMart code and customer website |
| `/var/www/<short id>/admin`, `/var/www/<short id>/react` | other projects |
| `/var/www/_sites/<short id>` | each website or app |
| `/var/vmail` | mailboxes (once Email is installed) |
| `/var/lib/mysql` or `/var/lib/mariadb` | database files (`sudo sixpanel disk` names the one in use) |
| `/etc/letsencrypt` | certificates |
| `/etc/nginx`, `/etc/sixpanel/nginx` | web server and the site files the panel writes |
| `/etc/php/<series>/fpm/pool.d` | one PHP-FPM pool per project |
| `/var/cache/sixpanel` | per-project home and tool caches for `exec`/`artisan`/Terminal |

Services are ordinary systemd units (nginx, your release's `php<series>-fpm`,
`mariadb`, `redis-server@six-<project>`, `sixpanel-queue@<slug>`,
`sixpanel-schedule@<slug>.timer`, `sixpanel-reverb@<slug>`,
`sixpanel-react@<slug>`, and `sixpanel` for the panel). Do not add your own
systemd units or Supervisor for the queue, scheduler or websocket service.

## Activity — what happened on this server

**Activity** (Panel menu) is one newest-first timeline of everything asked of
the panel (by the owner, a temporary login, an account, Tia, an MCP client) and
everything the panel did itself (jobs, renewals, backups, Self-heal), with
chips for outcome (**Done**, **Refused**, **Failed**, **Running**, **Waiting**),
project and kind.

- Filters: **Who**, **Project** (or **Server-wide (no project)**), **Kind**,
  **Outcome**, **When**, **Search**. Filters are in the URL, e.g.
  `#/activity?outcome=failed`.
- **Details** on an entry: who, from which address, reason for a refusal or
  failure, duration, related entries, and the job log while it is still kept.
- **Download CSV** (up to 20,000 entries of the current filter).
- Kept for a year (archive bound 32 MB compressed). Job logs live only while the
  job is in the job history (newest twenty, plus each project's newest eight
  from the last fourteen days, max 200). Copy out a log you need to keep.
- Request contents (form fields, passwords, files) are never recorded.
- **Security → Activity log** is the same record filtered by action short name,
  focused on who signed in and what they touched.

**Verify:** set **Outcome** to **Failed** to see everything that did not go
through, each with its reason under **Details**.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| Panel URL does not load at all | Provider firewall blocks the panel port (most common) | Open panel port, 80, 443 at the provider; `sudo sixpanel server firewall` prints them. |
| Blank "not found" page | Entry code missing or wrong | Use the full URL from `sudo sixpanel info`. |
| Still unreachable | Something on the host | `sudo sixpanel doctor --self` (prints a fix under each failure). |
| Panel domain set, now nothing opens | DNS/typo on the panel domain | Try the IP:port URL from `sudo sixpanel info`. If IP access was closed: `sudo sixpanel domain none`, then `sudo sixpanel info` (works even with nginx broken). |
| Lost username / password | — | `sudo sixpanel username`; `sudo sixpanel password reset` (ask first). |
| Lost the 2FA phone | — | `sudo sixpanel 2fa off` forgets the phone; next login shows a fresh QR (with **Not now**). |
| Wizard keeps coming back | Steps still open | Finish them, or **Exit setup** and confirm. |
| Site shows a 500 before the app is installed | Normal | Continue with the app install. |
| "allsweb.com could not be reached from this server" | No outbound HTTPS | Check outbound HTTPS, then retry. |
| AllsWeb code expired / "denied" | 15-minute code / someone pressed Deny | **Get a new code** / **Connect AllsWeb account** again. |
| Pro bought but upgrade card still shown | Payment delay | **I have upgraded — check again** or **Refresh**. |
| "You have already had a SixPanel Pro trial" | One trial per account and email | **Upgrade to Pro**. |
| "your AllsWeb AI credit is used up" | — | **Buy AI credit**, or another provider on **AI → Providers**. |
| Addon: "That purchase code was not found" / "for a different CodeCanyon item" | Wrong or partial code | User copies the full code of this addon again. |
| Addon: "active on another server" | Licence in use elsewhere | **Addons → Release** there, or release from the allsweb.com dashboard. |
| Addon: "allsweb.com has no download of this addon yet" | — | Upload the zip; the activated licence is kept. |
| Addon: "…needs SixPanel … or newer" | Panel too old | Update SixPanel (**Settings → Updates**). |
| Addon: "The package signature does not match" | Damaged or changed file | Download again; never bypass. |
| 6amMart activation: code refused | Item id or another item's code | Use the 6amMart purchase code. |
| Activity: "Nothing has been recorded …" on a used server | Record could not be read | **Try again**, then **Server → Health**. |

## Ask the user first

- Anything shown once: the installer password, **Suggest a strong password**,
  `sudo sixpanel password reset`, API keys (**Settings → API keys** → **New
  key**), monitoring keys. The user copies them into their password manager;
  do not echo them in chat or store them in files.
- Changing the panel password (signs out every other browser).
- Skipping two-factor (**Not now**): recommend against; if the user chooses it,
  remind them to enable it the same day on **Security**.
- **Make the panel live on this address** (writes DNS when it manages the zone)
  and later closing IP access under **Security → Access → Panel address**.
- **Change entry code** on **Security → Access**: kills the old panel link on
  every device at once.
- Entering a Cloudflare API token, AllsWeb approval, purchase/licence codes,
  coupons: the user does these themselves in the hidden fields / on allsweb.com.
- Purchases: **Upgrade to Pro**, **Upgrade to Pro+**, **Buy AI credit**,
  **Get Managed SixPanel**.
- **Disconnect** the AllsWeb account; **Release** or **Remove** an addon.
- **Send a test email** sends real mail to the address the user gave.

## Limits and facts

- Wizard: four steps (Welcome, Password, Panel address, Two-factor) and a
  finish screen.
- Username `admin` + random; installer password 24 random characters, stored as
  a hash only.
- Health: 30+ checks on **Server → Health**; **Re-run checks** forces a fresh run.
- Pro trial 14 days, once per account and email; coupon = 12 months;
  AllsWeb connect code valid 15 minutes; plan cache 7 days when allsweb.com is
  unreachable; account re-checked every six hours.
- Addons: max 64 MB, signed by AllsWeb, licence renewed weekly, 30-day offline
  grace, one server per purchase code.
- Activity: one year (32 MB compressed archive bound), 100 entries per page,
  CSV up to 20,000 rows.
- What goes to AllsWeb (only once an AllsWeb feature is used): server name and
  address, panel domain without the secret part, panel version, OS, number of
  projects and websites, plus what the feature needs. Never passwords, files,
  databases or customer data.
- Support: **Server → Health** first; `sudo sixpanel support-bundle` writes one
  redacted `.tgz` (default in `/root/`); `sudo sixpanel report "what happened"`
  files a problem report even with the panel down (`--preview` shows it and
  sends nothing); email support@allsweb.com.
