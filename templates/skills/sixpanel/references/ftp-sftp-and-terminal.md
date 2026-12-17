# Terminal, project SSH access, agent on the server, FTP and SFTP

## When to use this

- The user wants a shell from the panel (as root, or as one project's own account).
- The user wants to sign in over SSH as one project's or website's own account with a key (for `rsync`, `scp`, SFTP).
- The user wants an AI coding agent (Claude Code, Codex, any shell agent) to work **on the server, inside one project only**.
- The user wants SSH for the whole server off or on.
- The user wants FTP/SFTP users for a PHP or WordPress website.

Panel login security, the server firewall, SSH server settings (password/root/port) and lockout recovery are in `security-firewall-ssh.md`.

## Before you start

- **Owner only.** A temporary login, the read-only demo, an account (reseller/user) for terminal and SSH, and Tia cannot open a terminal or see/change SSH access. Tia can read FTP users and switch one off, never add one or set a password.
- **The user must confirm it is them** for: opening a root terminal, adding an SSH key, turning on SSH access that has keys, turning SSH back on for the server, turning on **Let an agent work on the server itself**, adding an FTP user, setting an FTP password, switching an FTP user back on. That is the user's 6-digit code (or panel password when 2FA is off), typed in the panel by the user. Do not ask for it in chat.
- **Never ask for or handle a private key.** Only the public key line (`ssh-ed25519 ...`) is pasted into the panel. The panel refuses a private key.
- **FTP passwords are shown once.** The user copies it themselves. Do not write it into a file, a commit or chat.

Ask the user:
1. Which project or website (its short name / slug)?
2. For SSH access: the public key to add (the contents of `~/.ssh/id_ed25519.pub`, or let them run `ssh-keygen -t ed25519` first).
3. For FTP: who the user is for, which folder they need, and whether the FTP server is installed and its ports opened at the hosting provider.

## Steps

### 1. Open a terminal in the panel

1. Root shell: **Server → Terminal** → **Open terminal** (asks to confirm it is you). Runs as root in `/root`.
2. A 6amMart project: the project → **Advanced → Terminal** → **Open terminal**. Runs as `six-<name>` in `/var/www/<name>/admin`.
3. A website: the website → **Terminal** → **Open terminal**. Runs as `site-<name>` in its folder, with the website's PHP and Node.js first on the path.

**Verify:** in the terminal, `whoami` and `pwd` print the account and folder named under the title.

Facts:
- What is typed is never recorded; **Activity** records only open/close, who, which account, from where, and why it closed.
- It closes after 15 minutes without typing (warning one minute before), when the page is left, on sign-out, on a panel restart or update, when its website is moved, or on `exit`. Closing sends hang-up: use `nohup <command> &`, `tmux` or `screen` for long jobs.
- At most 3 terminals open on the server. **Server → Terminal** lists them; **Close** ends one.
- A root terminal from the panel cannot use some things (32-bit programs, `chrt -f`, `setarch -R`, uncommon socket kinds, `iopl`/`ioperm`, `accton` and a few more). Over real SSH they work.
- For one command as a project's or website's own user from root SSH, prefer the CLI so file ownership stays right:
  ```bash
  sudo sixpanel exec php              # a shell as the default 6amMart project's user, in its folder
  sudo sixpanel --project <slug> exec php
  sudo sixpanel --site <slug> run -- <cmd...>
  ```
  Never run composer, artisan or npm as root inside a project folder.

### 2. SSH access for one project or website (keys only)

Off by default. Turning it on for one project gives nothing to any other project, to root, or to the server's login user.

1. Open the card: 6amMart project → **Advanced → Terminal** → **SSH access**; website → **Terminal** (or **SSH/FTP** → **SSH users**).
2. Paste the public key line into **Add a public key** → **Add key** (asks to confirm it is you). `ssh-ed25519`, `ssh-rsa` (2048 bits or more), `ecdsa-sha2-nistp256|384|521`, or a security key (`sk-ssh-ed25519@openssh.com`, `sk-ecdsa-sha2-nistp256@openssh.com`); DSA is refused. Several keys, one per line; up to 20 per account. On a website's SSH/FTP page a key can get a **Name**.
3. Turn access on (asks to confirm when keys already exist).
4. The card shows the exact sign-in line with **Copy**, e.g.:
   ```bash
   ssh six-myshop@203.0.113.10 -p 22
   ```
   It uses the server's IP, not a Cloudflare domain.

**Verify:** from the user's computer, that line signs in with no password prompt, and `whoami` prints the project account. If refused, compare `ssh-keygen -lf ~/.ssh/id_ed25519.pub` with the fingerprint on the card.

Facts: no password sign-in ever; keys placed inside the project's own folder do not count; port, agent and X11 forwarding are off (VS Code Remote-SSH cannot connect; SFTP, `scp`, `rsync` work). **Turn SSH access off** stops every key at once and keeps the list. SSH access is not carried to another server by a move. Accounts (resellers/users) get no SSH; their websites' page shows FTP only.

### 3. Let an agent work on the server, inside one project

Use this when the user wants Claude Code, Codex or another shell agent to edit one project in place without root.

1. The project's **AI agent** page → card **Let an agent work on the server itself** → **Turn it on** (asks to confirm it is you).
2. The panel prepares the account: a shell with the project's own PHP and Node.js first, `npm i -g` without root (installs into the account's home), and a guide written to `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` and `~/AGENTS.md` (shown under **Read the guide the agent is given**).
3. Sign in as the account: the project's **Terminal**, or SSH with the card's line once **SSH access** is on and has the user's key (step 2 above).
4. Start the agent there:
   ```bash
   claude
   ```
   If missing: `npm install -g @anthropic-ai/claude-code`. No `claude mcp add` is needed on the server.

**Verify:** as the account, `sixpanel status` prints the project and `cat ~/AGENTS.md` prints the guide. `sixpanel whoami` names the account and its project.

The account's `sixpanel` command (the panel refuses it without **SixPanel Pro**, except `whoami` and `help`; the shell, guide and SSH access are on every plan):

```
sixpanel status                  what this project is, whether it is live, recent errors
sixpanel logs [what] [-n N]      recent log lines (sixpanel logs help names them)
sixpanel deploy                  pull, build, migrations, caches (6amMart: sixpanel deploy storefront)
sixpanel restart [what]          6amMart: php (default), queue, scheduler, reverb, storefront; Node.js app: its process
sixpanel jobs                    recent panel jobs for this project
sixpanel job <id>                one job: steps, error, last lines
sixpanel changes                 staging site on a branch: what changed on the server
sixpanel commit -m "<message>"   staging site on a branch: commit and push
sixpanel commit --workspace -m "<message>"   save the project's notes for AI Coding
sixpanel sync                    staging site on a branch: bring production's commits in
sixpanel docs <words>            search the manual; sixpanel docs read <page> [<section>]
sixpanel mcp                     the same tools as an MCP server on stdio
sixpanel whoami                  this account and its project
sixpanel help                    this list
```

Exit codes for the account: `0` worked, `1` command not available to the account, `3` panel not answering, `4` refused or failed. `--json` prints the panel's answer. `--project` is refused.

Rules the agent must keep (also in its guide):
- It reaches this project only: no other project, no server settings, no root, no `sudo`.
- Irreversible actions (promote staging to production, delete, restore a backup) wait on an approval card under **AI** for the user.
- 6amMart: never `php artisan config:cache` or `optimize` by hand; `sixpanel restart php` after a PHP file changes; no destructive database command on production (`migrate:fresh`, `db:wipe` ...). Uncommitted changes in the code stop the next deploy; on a staging site use `sixpanel commit`.
- The command answers only from an SSH session or the panel's Terminal, not from the website, its workers, cron, or `su`.

**Turn it off** on the card removes the guide and shell setup and stops the command at once; files the agent made stay; SSH access is a separate switch.

### 4. Turn SSH off or on for the whole server

**Server → Terminal** shows whether SSH is on and its port. **Turn SSH off** is offered only once the panel answers on its own domain with a certificate. Nobody can SSH in until it is on again; open sessions are not cut. While off, the panel's Terminal and the provider's console are the ways in, and websites' SSH users parts disappear.

**Turn SSH on** (asks to confirm) restores the previous state.

**Verify:** from the user's computer `ssh` is refused or times out while off, and the panel's **Terminal** still opens. After turning on, a new SSH login works.

### 5. FTP and SFTP users (PHP and WordPress websites only)

Not for static sites, Node.js apps, Create-with-AI sites (each deploy replaces files; use `scp`/`rsync`/SFTP over SSH with a key), or 6amMart projects (deploys refuse a changed checkout; use SSH and git).

1. Install the server: **Software** → **FTP server** → **Install** (ProFTPD from the distribution). FTP always requires TLS 1.2/1.3; no anonymous FTP.
2. Ask the user to open at the hosting provider: TCP 21, TCP 40000–40100 (passive), TCP 2222 (SFTP). SixPanel opens them on the server's own firewall itself.
3. Website → **SSH/FTP** → **Add FTP user**:
   - **Name**: lowercase letters, digits, dots, hyphens, underscores. Sign-in name is `name@website` (e.g. `anna@blog`).
   - **Folder**: empty for all of the website's files, or e.g. `wp-content/uploads`. **Make the folder if it does not exist yet** creates it.
   - **Password**: at least 10 characters, not the sign-in name. **Generate** writes one; the user copies it before **Add** (shown once).
   - Asks to confirm it is you.
4. The **How to connect** card shows server IP, ports and the certificate fingerprint (SHA-256). FileZilla: **Require explicit FTP over TLS**, passive mode; or **SFTP** on port 2222. Terminal:
   ```bash
   sftp -P 2222 anna@blog@203.0.113.10
   ```
   SFTP works only for users that have all of the website's files; a folder-locked user uses FTP with TLS only.

**Verify:** **Software → FTP server** says **Running**; the website's **SSH/FTP → Can FTP programs reach this server? → Check reachability** shows the ports open (the passive port reads **Open** when it answers "refused"); an uploaded test file shows on the website's **Files** page owned by the website. A plain-FTP attempt is refused before the password.

Row actions: **Change password** (ends the old session), **Change folder**, **Switch off** / **Switch on**, **Disconnect**, **Remove** (files stay). **State**: **On**, **Off**, **Cannot sign in** (with reason).

**Software → FTP server → Ports and limits** changes ports and the per-user connection limit; **Restart the FTP server**; **Remove** stops it and keeps the users switched off (unless data is deleted too).

## If it fails

- **"A terminal cannot open on this server yet: python3 is not installed"** → `sudo apt-get install -y python3-minimal`.
- **Terminal says connection lost right after opening** → a proxy or firewall blocks WebSockets → try another network.
- **"3 terminals are already open"** → **Server → Terminal → Open terminals → Close** one.
- **Card says "Closed for the move"** → the website is being moved; wait, or **Start it here again** on its **Overview** for a parked copy.
- **Agent card says the panel is not answering the `sixpanel` command** → `sudo sixpanel panel restart`, reopen the card; the helper also needs `python3`.
- **`sixpanel` says "sixpanel is not switched on for …"** → **Turn it on** on the agent card.
- **`sixpanel` says it answers "only from an SSH session or the panel's Terminal"** → run it in an SSH session as the account or in the Terminal.
- **`sixpanel` says SSH access is off** → turn SSH access on again or use the Terminal.
- **Card says "Not written yet"** → a symlink stands where a folder should be in the home (`~/.claude`); remove it and switch the card off and on.
- **Key refused** → server SSH on? card **On**? same fingerprint? A custom `Match` block for the account or `/etc/ssh/sshd_config.d/` not read makes the panel refuse to turn access on, and it says which.
- **"The SSH server refused the new settings"** → fix the hand edit in `/etc/ssh/` that `sshd -t` quotes.
- **Locked out with SSH off** → panel **Server → Terminal → Turn SSH on**, or provider console: `sudo systemctl enable --now ssh.socket` (Ubuntu) / `sudo systemctl enable --now ssh` (Debian).
- **FTP program waits then times out** → a port is closed at the provider (21, 40000–40100, 2222).
- **Signs in, folder list never comes** → passive range closed.
- **"SSL/TLS required"** → choose **Require explicit FTP over TLS**.
- **"425 Unable to build data connection: Operation not permitted"** → the client does not reuse the TLS session (Python `ftplib`, some `curl` builds) → use FileZilla/WinSCP or SFTP on 2222.
- **"Login incorrect"** → use the full `name@website`; check **State**; 5 wrong passwords in 10 minutes ban the address for an hour.
- **Certificate differs from the card** → do not connect.
- **FTP server down after an upgrade or failure** → **Restart the FTP server**; the panel restarts a failed one by itself up to 3 times a day.

## Ask the user first

- Opening a root terminal, adding SSH keys, turning SSH access on (each opens a way into the server).
- Turning on **Let an agent work on the server itself** (gives an agent shell access to that project's code, database, deploys and logs).
- Turning SSH off for the whole server.
- Installing or removing the FTP server; adding an FTP user, setting a password, switching one back on, removing one. Anyone who can write where PHP runs can run code as the website.

## Limits and facts

- Terminal idle close: 15 minutes; max 3 open terminals.
- SSH keys: up to 20 per account; RSA ≥ 2048 bits; DSA refused.
- Project accounts: `six-<name>` (6amMart), `site-<name>` (website). Their home and caches are under `/var/cache/sixpanel`.
- Agent guide files: `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/AGENTS.md`. Without SixPanel Pro the panel refuses the account's `sixpanel` commands, except `whoami` and `help`.
- FTP: TLS 1.2/1.3 required; ports 21, 40000–40100, 2222 by default; up to 20 FTP users per website; 5 connections per user (1–20 configurable), 40 total; 15-minute idle close; at most 256 MB memory; fail2ban 5 failures/10 min → 1 hour.
- FTP users and SSH access are never copied to another server by a move; add them again there.
- Deleting a website deletes its FTP users.
