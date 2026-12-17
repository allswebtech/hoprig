# Install SixPanel on a fresh server

## When to use this

- The user has a new, empty Linux server (a VPS) and wants SixPanel on it.
- A previous install stopped part-way and must be repaired (a re-run of the
  installer is the supported repair path).
- The user lost the panel URL, username or password right after installing.

Not for: updating an installed SixPanel (see `updates-and-server-maintenance.md`),
or the first browser login (see `first-login-and-activation.md`).

## Before you start

**Access you need:** SSH to the server as `root`, or as a user that can `sudo`
(AWS, Oracle Cloud and Google Cloud log in as `ubuntu` or `opc`). The installer
refuses to run as anyone but root. Everything in this file is SSH + shell; there
is no panel yet.

**Ask the user for, or confirm with them:**

1. The server's IP address and how you reach it over SSH.
2. That the server is **fresh**: no aaPanel, CloudPanel, cPanel or Plesk, and
   nothing already listening on ports 80 or 443. If it already runs websites,
   stop and tell the user: SixPanel takes over the whole server.
3. Which hosting provider it is at (Linode, AWS, Hetzner, DigitalOcean, Oracle,
   Google Cloud…). You will need them to open ports in the provider's firewall,
   which you usually cannot do from the server.
4. Release channel: **Stable** (default, recommended for a live shop) or
   **Latest** (newest production release). Default to Stable unless asked.
   **Beta** (`…/sixpanel/beta/`) is for testers only: new features before they
   are released, on a test server, never a live shop. Use it only when the user
   asks for the beta by name.
5. Whether the provider's firewall must be written **before** the server can
   be reached (AWS security groups, Google Cloud, Azure). If yes, agree a fixed
   panel port with the user now (see step 4b).
6. The domain they will use, if any. Tell them to create a DNS **A record** for
   the project's name pointing at the server IP now, because DNS takes time to
   spread (not needed if they will connect Cloudflare in the first-run wizard).

**Requirements (the installer checks all of these and stops if one fails):**

| Item | Allowed |
|---|---|
| Operating system | **Ubuntu 26.04 LTS** (recommended). Ubuntu 24.04 LTS and Debian 13 also supported. Ubuntu 22.04, Debian 12 and older are refused by name; there is no flag around it. |
| Processor | x86_64 (amd64) or arm64 (aarch64); same install command for both |
| Memory | at least 1 GB (below about 0.9 GB the installer refuses); 2 GB or more recommended; 2 cores / 4 GB is comfortable for one project |
| Free disk | at least 6 GB; 12 GB or more recommended |
| Other panels | none (aaPanel, CloudPanel, cPanel, Plesk are refused) |
| Ports 80, 443 | nothing else may listen on them |
| Network | outbound internet access during install |

No licence code, customer number or password is needed to install. The install
command contains no secrets.

## Steps

### 1. Check the OS and processor

```bash
cat /etc/os-release
uname -m
free -m
df -h /
```

**Verify:** `VERSION_ID` is `26.04`, `24.04` (Ubuntu) or `13` (Debian);
`uname -m` prints `x86_64` or `aarch64`; memory and free disk meet the table
above. If the OS is wrong, stop: the user must rebuild the server with Ubuntu
26.04 LTS at their provider.

### 2. Check that you can run commands as root

Every command from here on that needs root is written with `sudo` in front. Run them exactly
as written, whether you are signed in as `root` or as a user that can `sudo`
(`sudo` does no harm when you are already root). Do not switch to a root shell
first and do not drop the `sudo`.

```bash
sudo whoami
```

**Verify:** it prints `root`. Over a non-interactive SSH session use `sudo -n`
in front of each command; if that asks for a password, the user must run the
steps in their own terminal.

### 3. Bring the system up to date and add the installer's tools

```bash
sudo apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get -y -o Dpkg::Options::=--force-confold -o Dpkg::Options::=--force-confdef upgrade && sudo DEBIAN_FRONTEND=noninteractive apt-get -y install curl ca-certificates
```

Use exactly these options. Without them the upgrade can stop on an interactive
question about a config file the provider edited (often `sshd_config`), and a
wrong answer there can lock the user out of SSH. If such a screen appears
anyway, the right choice is **keep the local version currently installed**.

**Verify:** the command ends without an error and `command -v curl` prints a path.

### 4. Run the installer

**4a. Default (Stable channel, random panel port).** Use the checked form below. For the
Latest channel use `…/sixpanel/latest/manifest.json` and `…/sixpanel/latest/install.sh`; the
server then follows Latest for its updates. For the **Beta** channel (testers only, never a
live shop) use `…/sixpanel/beta/manifest.json` and `…/sixpanel/beta/install.sh`; the server then
follows Beta, and is also offered a Stable or Latest build that is newer than its beta, but
only when that build is on the same version line (for example 1.5) or a newer one, never one
that would take the server back to an older line.

**When an agent runs the install (preferred: download, check, then run).** Never pipe a
download into a shell yourself. Each channel publishes a signed `manifest.json` whose
`installer_sha256` is the checksum of that channel's `install.sh`:

```bash
curl -fsSL https://installer.allsweb.net/sixpanel/manifest.json -o manifest.json   # Latest: …/sixpanel/latest/manifest.json
SHA=$(python3 -c 'import json;print(json.load(open("manifest.json"))["installer_sha256"])')
curl -fsSL https://installer.allsweb.net/sixpanel/install.sh -o install.sh        # same channel as the manifest
echo "$SHA  install.sh" | sha256sum -c && sudo bash install.sh
```

If `sha256sum -c` does not print `install.sh: OK`, stop: do not run it. Inside, `install.sh`
also checks the release's signature with its built-in key before it installs anything.

**4b. Choose the panel port yourself** (when the provider firewall must exist
before the server is reachable). Pick a port from 1024 to 65535 that nothing
uses; `31149` below is only an example:

```bash
curl -fsSL https://installer.allsweb.net/sixpanel/manifest.json -o manifest.json
SHA=$(python3 -c 'import json;print(json.load(open("manifest.json"))["installer_sha256"])')
curl -fsSL https://installer.allsweb.net/sixpanel/install.sh -o install.sh
echo "$SHA  install.sh" | sha256sum -c && sudo PANEL_PORT=31149 bash install.sh
```

Write it exactly as `sudo PANEL_PORT=… bash`. `PANEL_PORT=… sudo bash` does not
work: sudo clears the environment and the installer picks a random port. The
installer refuses, before changing anything, a value that is not a number or not
1–65535, a port below 1024, 22, 80 or 443, the stack's websocket port, or a port
something already listens on, and says which.

What the installer does, in order: checks OS, processor, memory and freshness;
verifies the release signature and the architecture build; unpacks into
`/opt/sixpanel`; installs nginx, MariaDB, PHP, Redis, certbot and backup tools
from the release's own package archive (Node.js at the exact version the release
was built against); adds a small swap file on low-memory machines and switches on
unattended security updates; creates random passwords and a random high panel
port (20000–61000) unless you set one; sizes the database, cache and PHP workers
for the hardware; writes config, starts everything and boots the panel.

Progress shows as six numbered steps with a moving status line.
`Step 2 of 6` (packages) is the long one; the whole install takes a few minutes. When run through a pipe or a log, a long step
prints a `... still installing packages: NN% ...` line every fifteen seconds
instead.

- **Do not press Ctrl-C** while that line moves. Stopping a package install
  half-way is the one thing that can leave the server needing repair.
- "waiting for this server's own updates" is normal on a new cloud server. The
  installer waits (up to fifteen minutes) and continues by itself.
- If your SSH session drops, do not paste the command again blindly: see
  "another SixPanel install is running" under If it fails.

**Verify:** the run ends with a box that starts
`Congratulations! SixPanel Installed successfully!` and contains no red
`ERROR:` line. The box holds:

```
Panel URL: https://<server-ip>:<panel-port>/<secret entry code>
username: admin<random characters>
password: (printed here once)
```

### 5. Hand the three lines to the user — once, safely

The **Panel URL** (including the secret entry code at its end), the **username**
and the **password** are all needed to log in. The password is shown only this
once and is stored as a hash afterwards.

- Tell the user to copy all three into their password manager **now**.
- If the installer output passed through your own tool output, do **not**
  repeat the password in your reply, write it to a file, or put it in a commit
  or ticket. Point the user at the terminal output instead, or have them run
  `sudo sixpanel password reset` themselves in their own terminal and save the
  new one. The first-run wizard also offers to change it.
- Treat the panel URL as private too: the entry code is what hides the login
  page from scanners.

**Verify:** the user confirms they saved all three.

### 6. Open the ports at the hosting provider

SixPanel needs exactly three inbound TCP ports from the internet: **the panel
port**, **80** and **443**. Keep **22 (SSH)**. This is done in the provider's
dashboard (cloud firewall / security group), not on the server. A closed panel
port is the most common reason the panel will not open, and nothing on the
server can detect it.

Print the exact rules for this install:

```bash
sudo sixpanel server firewall
```

Provider names for the firewall: Linode **Cloud Firewalls**, AWS **Security
groups**, Oracle Cloud **Security lists / Network security groups**, Hetzner
**Firewalls**, DigitalOcean **Cloud firewalls**, Google Cloud **VPC firewall
rules**.

Add inbound rules: TCP 80, TCP 443, TCP <panel port>. Keep TCP 22. Unless you
have provider API access the user granted, give the user these rules to apply;
the panel never edits the provider's firewall.

If the server has **no** provider firewall in front of it (some providers, Linode
among them, put none in front until the user makes one), nothing needs to be
opened there: the ports already answer, and you go straight to the Verify below.
Ask the user rather than guessing; the Verify settles it either way.

Ports needed later, only once installed from **Software**: the FTP server
(21, passive 40000–40100, 2222 for SFTP, or the numbers chosen) and SixPanel
Email (25, 465, 587, 993, 995). Nothing else needs to be reachable: MariaDB and
Redis listen on local sockets only. Websockets (live order updates) use 443.
More projects share 80/443.

**Verify:** the user opens the full Panel URL in a browser and gets a
certificate warning (expected) followed by a login page with username and
password fields.

### 7. Check the installation from the server

```bash
sudo sixpanel info
sudo sixpanel service list
sudo sixpanel doctor
```

**Verify:**
- `sixpanel info` prints the panel URL, the admin user, and a list of services
  with their state.
- `sixpanel service list` shows nginx, PHP, MariaDB (`db`), Redis and the panel
  running.
- `sixpanel doctor` prints a tick, warning or cross per check, with a one-line
  fix under each failure. If the panel is not answering, use
  `sudo sixpanel doctor --self` (host-only checks, no panel needed).

Then continue with `first-login-and-activation.md`.

## Recover lost install output

```bash
sudo sixpanel info             # full panel URL and the user name
sudo sixpanel username         # just the user name
sudo sixpanel password reset   # asks to confirm, then sets and prints a new password
```

The old password cannot be shown again. Run `password reset` only with the
user's agreement (it changes their login); prefer that they run it in their own
terminal.

## If it fails

| Symptom (installer message) | Cause | Fix |
|---|---|---|
| "unsupported OS" | Not Ubuntu 26.04/24.04 or Debian 13 | User rebuilds the server with Ubuntu 26.04 LTS. No workaround. |
| "unsupported architecture" / "only NNNMB RAM" | Hardware below requirements | Rebuild or move to a bigger server. |
| "this release was built for amd64, and this server is arm64" | No build for this architecture | Should not happen for current releases. Nothing was installed. Tell the user to contact support@allsweb.com quoting the line. |
| "this does not look like a fresh server" | Another panel, or something on port 80/443 | Use a clean server. A `--force` option exists but makes two systems fight over the same ports: do not use it. |
| "openssl is required to verify the release signature" | openssl missing | `sudo apt-get -y install openssl`, then re-run the install command. |
| "the download did not match its expected checksum" | Usually an interrupted download | Re-run once. If it fails again, stop and contact support. Do not retry a third time. |
| "the release manifest is NOT signed by SixPanel's release key" | Signature failure | Stop. Nothing was installed. Do not retry. Contact support. |
| "this download link is out of date." | Stale published release info | Ask support for a fresh download link; do not work around it. |
| Installer stopped part-way | Interrupted | Re-run the same command. Re-running over an existing install is the supported repair (and update) path. |
| "MariaDB's data folder … holds a database … but not MariaDB's own tables" | Server ran MariaDB before; its `mysql` folder is gone | Ask the user: if they want that data, restore the `mysql` folder from their backup; if not, move the folder the message names away and re-run. Do not delete it without the user's yes. |
| "another SixPanel install is running on this server (pid …)" | An earlier run is still working (SSH dropped, command pasted again) | Nothing was changed by the second run. Wait: `watch ps -p <pid>`. Afterwards use `sudo sixpanel info` for the address and `sudo sixpanel password reset` for a new password. |
| "another package run … has kept the package system busy" | Ubuntu's own first-boot updates ran longer than fifteen minutes | Nothing installed. Let them finish, then re-run. |
| Panel URL shows `<see …panel.json>` instead of a code | Panel had not finished its first boot when the banner printed | Wait a minute, then `sudo sixpanel info`. |
| Install finished but the panel will not open | Provider firewall (step 6) in nine of ten cases | Check the panel port, 80 and 443 at the provider. Check the full URL with the entry code was used (a blank "not found" page means the code is missing or wrong). Then `sudo sixpanel doctor --self`. |
| "sixpanel must run as root" | Ran without root | Put `sudo` in front, as the message prints it. |
| "no /etc/sixpanel.conf found" | SixPanel not installed, or the stack folder moved | Re-run the installer. |
| "sixpanel libraries not found" | CLI copied by hand | Re-run the installer. |

## Ask the user first

- **Running the installer at all** on a server that is not clearly fresh. It
  takes over nginx, PHP-FPM, MariaDB, Redis and ports 80/443.
- **Using `--force`.** Do not, even if asked casually; explain the port fight.
- **Moving or deleting an old MariaDB data folder.**
- **Provider firewall changes.** Never apply a firewall whose default is "drop"
  without an SSH (TCP 22) rule in it: that locks the user out and nothing on the
  server can undo it. Prefer giving the user the rules to apply.
- **`sudo sixpanel password reset`**: it replaces the user's login password and
  prints the new one once.
- **Moving the panel port later** (`sudo sixpanel port <n>` or
  `sudo sixpanel port random`): it breaks the user's bookmark and needs a
  matching provider firewall rule first. `port random` picks a new random port;
  to return to an old one, name it.
- **DNS changes** at the user's domain provider.

## Limits and facts

- Supported OS: Ubuntu 26.04 LTS (recommended; security updates until May
  2031), Ubuntu 24.04 LTS, Debian 13. Ubuntu 26.04 ships PHP 8.5, MariaDB 11.8,
  nginx 1.28, Redis 8.0 from its own archive.
- Architectures: amd64 and arm64 (AWS Graviton, Ampere, Oracle ARM, Hetzner
  CAX), same command.
- Install (Stable): `https://installer.allsweb.net/sixpanel/install.sh`, checked against
  `installer_sha256` in `https://installer.allsweb.net/sixpanel/manifest.json` before it runs
  (step 4a). Latest: the same under `…/sixpanel/latest/`. Beta (testers only):
  the same under `…/sixpanel/beta/`.
- Options of the downloaded `install.sh`: `PANEL_PORT=<1024–65535>` (an environment
  value, as `sudo PANEL_PORT=… bash install.sh`), `--force` (do not use), `--update`
  (re-run as update, see the updates file), `--allow-stale-manifest`, `-h`/`--help`;
  anything else is refused. `--node-only` (repair the pinned Node.js) belongs to the
  installed `/opt/sixpanel/installer/install.sh`, not to the download.
- Every downloaded file is verified against a signature with the release key
  carried inside the installer; a mismatch stops the install with nothing
  installed.
- Panel port: random 20000–61000 by default; the panel is always `https`, never
  on 80/443. Change later only with `sudo sixpanel port <n>`; the installer will
  not move it.
- Panel username: `admin` plus random characters (changeable on **Security**).
  Password: 24 random characters, shown once.
- Install location `/opt/sixpanel`; settings file read by the CLI:
  `/etc/sixpanel.conf`.
- The CLI is `sixpanel` (also `sp`). It must run as root; as a normal user it
  re-runs itself through sudo. Help: `sixpanel help`, `sixpanel help <command>`,
  `man sixpanel`.
- Ports from the internet: panel port, 80, 443 (+22 for SSH). FTP and Email
  ports only when those are installed.
- Exit codes: `0` fine, `1` wrong usage (or no terminal for a confirmation), `2` SixPanel not installed, `3` panel unreachable, `4` check or action failed, `5` cancelled (a wrong or empty answer at a confirmation: nothing was done).
- Time: a few minutes for the install; plan about an hour for a first server end
  to end (install, ports, login, domain, app).
