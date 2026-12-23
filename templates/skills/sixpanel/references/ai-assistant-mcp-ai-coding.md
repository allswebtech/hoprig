# Tia and MCP connections

## When to use this

- The user wants their own agent (you: Claude Code, Codex, Cursor, VS Code, Windsurf, Claude Desktop, Hermes Agent, another MCP client) to operate a SixPanel server through SixPanel's tools.
- The user asks about Tia (the panel's built-in assistant), her approvals, Telegram/WhatsApp, or AI providers and local models.
- The user wants an agent working inside one project on the server, or asks where AI Coding went (section 10: removed in SixPanel 1.6.0).

## Which connection should an outside agent use?

| Way in | Reaches | Approvals | Needs | Use it for |
|---|---|---|---|---|
| **SSH + `sixpanel` CLI** (root) | the whole server | the CLI's own confirmations (`--yes` skips most; deletes still need the typed name) | root SSH (or `sudo`) | rescue when the panel is down, logins/locks, services, logs, backups, db, scripted ops |
| **SSH + `sixpanel mcp`** (MCP over stdio) | the whole server, as root | changes run without the panel asking; a root command still needs **Root commands** on and the owner's password in the panel | SSH as root or `sudo -n`; `python3` and the panel running on the server | an agent on the user's computer when the panel has no domain yet, or no token is wanted |
| **HTTP MCP with a token** (**AI agent**; **AI → Connect** on 1.6.1 or older) | whole server, or chosen projects | per connection: **Look only**, **Changes that can be undone**, **Change, with your OK** (what cannot be undone waits for a yes), or **Full access** | a **panel domain** with a real certificate; no Pro since SixPanel 1.6.0 (a server on 1.5.8 still needs Pro for it) | day-to-day agent work with the panel's approval cards, project-scoped access |
| **HTTP MCP from a project's AI agent page** | that one project | as above | panel domain (no Pro since 1.6.0) | an agent that must never touch other projects |
| **Project account on the server** (`sixpanel` as `six-<name>` / `site-<name>`) | one project | irreversible actions wait for owner approval | **Let an agent work on the server itself** switched on (no plan needed); its `sixpanel` commands need no Pro since SixPanel 1.6.0 (a server on 1.5.8 still needs Pro for it) | an agent running in a shell on the server, editing files in place |
| **API key** (`/api/v1`) | accounts, packages, websites, jobs, webhooks, usage | scope-limited; no approval cards (`confirm_required` when a person must act) | Pro+ for accounts/packages; free for own websites | billing systems, CI deploys, scripts. See `api-reference.md` |

Rule of thumb: prefer **HTTP MCP with the narrowest permission and project list** for agent work; use **SSH** when the panel is down or there is no panel domain; use the **API** for programs, not for interactive agent work.

## Before you start

- **AI features need SixPanel Pro** (bought on allsweb.com): Tia, Automations, AI analysis, AI providers. Monitoring itself and its alert emails stay free.
- **MCP needs no Pro since SixPanel 1.6.0**: MCP connections (a token, `sixpanel mcp` over SSH, a project's AI agent page), their approvals and the project-account `sixpanel` command work on every panel, because the agent runs on the user's own AI. A server still on **1.5.8** needs Pro for them: read the version on the panel (or `sudo sixpanel version`). A tool that reaches a Pro feature (Create with AI, an automation) answers that this one part needs Pro; tell the user, do not retry, carry on with the rest. Without Pro each AI tab shows an upgrade card and no AI request is made.
- AI belongs to the **owner's login**. A temporary login and the demo do not see **AI**.
- Everything is under **AI** in the main menu: **Tia**, **AI Coding** (only the notice that it was removed, and its archive), **Automations**, **Monitoring**, **Chat apps**, **Providers**, **Settings**, **Skills**. Your own agent connects on **AI agent**, the menu page right under **AI** (on a server on 1.6.1 or older it is AI's **Connect** tab; `#/ai?tab=connect` opens the new page). The **Ask Tia** button sits at the bottom corner of every other page.
- Tokens and keys: never ask the user to paste a token, provider key or bot token into this chat. They paste it into the panel, or into their own shell/config.

## Steps

### 1. Add an AI provider (needed before Tia, monitoring or Create with AI work)

1. **AI → Providers → Add a provider.** Choose the way:
   - A Claude or ChatGPT **subscription** can no longer be added since SixPanel 1.6.0 (a plan works only inside the vendor's own coding program); the update removed a saved one with its sign-in.
   - **API key** (Anthropic, OpenAI, OpenRouter, Google Gemini, DeepSeek, Groq, Mistral, xAI, Nous Portal): works everywhere.
   - **Your own endpoint** (OmniRoute, LiteLLM, or Ollama/LM Studio on another machine behind HTTPS, address ending in `/v1`): works everywhere.
2. Pick the provider card, the user pastes the key in the panel, press **Connect**. It checks the key (lists models), chooses the newest strong model, and sends one short test question.
3. **Verify:** the row shows **Works everywhere** (or **Subscription — coding only**) and the first working provider becomes **Default**.
- Subscription sign-in: **Add a provider → Subscription → Claude (Pro / Max / Team)** or **ChatGPT (Codex)** → **Sign in** (open the printed address; Claude shows a code to paste back and **Continue**; ChatGPT shows a device code). Or paste existing credentials: Claude **I already have a token** (from `claude setup-token`, starts `sk-ant-oat01-`); ChatGPT **Codex is signed in on my computer** (the content of `~/.codex/auth.json`). A sign-in not finished in 15 minutes is ended. A Claude token lasts one year; **Sign in again** before it ends.
- Tia and monitoring can each use a different provider: **AI → Settings → Use a different provider for Tia**, **AI → Monitoring → The AI for monitoring → Use a different provider for monitoring**.
- With Pro, **AllsWeb AI** is a built-in provider paid from AI credit.

### 2. Local AI on the server (optional, Tia and monitoring only)

1. **Software → Local AI → Install Local AI.** Needs amd64/arm64, at least 2 CPU cores, Ubuntu 26.04 / 24.04 or Debian 13, enough free memory (the page computes it). Installing and downloading are free; asking a model needs Pro.
2. If another Ollama answers on `127.0.0.1:11434`, the install stops: the user must stop it first (`systemctl disable --now ollama`). Ask before running that.
3. Pick a model with the **Tia** badge and press **Download** (only listed models; only ones that fit).
4. Set **Context** to at least **16,384** for Tia (**32,768** for monitoring), **Save**.
5. **Use for Tia**, or **AI → Settings → Use a different provider for Tia** → **This server**.
6. **Verify:** **Test** on the model answers with timings; **This server** on **AI → Providers** is no longer greyed out. **Server → Health** has a **Local AI** row.
- Never used for Create with AI; never the default.

### 3. Connect your agent over HTTP MCP (needs a panel domain; Pro only on a server before 1.6.0)

1. Ask the user where the agent should reach: **AI agent** (the whole server, one project, or only the websites it makes — chosen under **Which projects**) or a project's **AI agent** page (that project only; also present for staging sites).
2. **Pick your agent**: **Claude Code**, **Claude Desktop**, **Cursor**, **VS Code**, **Windsurf**, **Codex**, **Hermes Agent**, **Hoprig** (since 1.6.0) or **Other**.
3. Choose **What it may do**: **Look only** (no password), the agent's own level (chosen by default, 90 days) or **Full access** (30 days; see below). The agent's own level is **Change, with your OK** for Hoprig (changes run, and what cannot be undone waits for the owner's yes in the bell) and **Changes that can be undone** for every other agent (only what the server can take back; the rest is refused). On 1.6.1 or older the choices are that same level (*look + changes that can be undone* for the other agents) or **Full access**. For other limits use **AI agent → Custom connection**.
4. Press **Connect <agent>** (e.g. **Connect Claude Code**). The user confirms it is them (6-digit code or admin password).
5. The page shows numbered steps with the exact thing to paste: for Claude Code a `claude mcp add --transport http …` command; for Codex lines for `~/.codex/config.toml`; JSON for Claude Desktop, Cursor, VS Code, Windsurf; YAML for Hermes Agent; address and token for others. **The token is shown once.** Have the user run/paste it themselves, in the folder where they work on that project (Claude Code keeps a connection per folder; add `--scope user` for every folder).
6. **Verify:** step 3 on the page turns green by itself: "Connected — first call at <date and time> from <address>". In your client, the server appears as `sixpanel-<project>` or `sixpanel-<server>`.
- Copy the command **exactly as the panel prints it**; do not reconstruct the URL or header yourself. (The CLI help names the endpoint as `https://<panel domain>/mcp`.)
- "MCP server … already exists": run `claude mcp remove sixpanel-<name>` (the page prints the line), then paste the command again.

**Custom connection** (**AI agent → Custom connection**): **Name**; **Permission** = **Look only** (default), **Changes that can be undone**, **Change, with your OK**, or **Full access**; **Dangerous actions** (for **Change, with your OK**: wait for approval in the panel, or let the agent's own confirmation count); **Tools it lists** = **compact** (default: Tia's starting tools plus `find_tools`, and `run_read`, `run_change`, `run_danger` that run the others: `find_tools` names which one for each tool) or **every tool** (about 150, for a client that handles a long list well); **Projects**; **Expires after** 30 days, **90 days** (default), 1 year, never. A look-only one is made at once; anything that can change asks the user to confirm it is them.

**Edit** on **AI agent → Connections** changes name, permission, approver, projects and expiry in place; the token stays the same. Lowering applies at once; raising asks for confirmation. **Remove** stops an agent at once. **Details** on a connection's row has **Test** (what the panel answers that connection: the version and how many tools; not counted as the agent's call), **Rename** (no password), **Renew** for the lifetime it was made with (asks for confirmation; shown in the row when it ends within 14 days) and the changes it made lately, from the Activity page.

### 4. Connect your agent over SSH (stdio MCP, no token)

Use when the panel has no domain yet, or the client can start a command. `<server-ip>` is the server's own IP, never the panel domain (Cloudflare carries no SSH).

```bash
ssh root@<server-ip> sixpanel mcp

# Claude Code
claude mcp add sixpanel-myserver -- ssh root@<server-ip> sixpanel mcp
# Codex
codex mcp add sixpanel-myserver -- ssh root@<server-ip> sixpanel mcp

# servers where root cannot log in (stock AWS and Google Cloud Ubuntu images)
claude mcp add sixpanel-myserver -- ssh ubuntu@<server-ip> sudo -n sixpanel mcp
```

Hermes Agent (`~/.hermes/config.yaml`), from `sixpanel help mcp`:

```yaml
mcp_servers:
  sixpanel:
    command: ssh
    args: ["root@<server-ip>", "sixpanel", "mcp"]
```

- The word after `add` is any name you choose.
- `sudo -n` never prompts: the SSH user must have passwordless sudo, or the call fails.
- Over SSH you are root: the agent reaches the **whole server** and changes run **without the panel asking**. A root command still needs **Root commands** on (**AI → Settings**) and the owner's password in the panel. Tool calls are recorded on **Activity** as `ai:mcp:ssh`.
- **Verify:** your client lists the SixPanel tools. While the panel has no domain, **AI agent** step 2 shows the SSH line for this server and step 3 waits for a call over SSH.
- A project's AI agent page offers **no** SSH way: over SSH an agent is root.

### 5. Full access (only when the user asks for it explicitly)

- **No approval card** for anything, including irreversible changes, database reads, external address checks and commands that run later. **No second confirmation.**
- For a whole-server connection: **root commands** with nobody asked, whatever the **Root commands** switch says. Equivalent to handing over root.
- **Every tool**, including Tia's notes, automations and AllsWeb public info.
- Still true: secrets stay masked; no tool changes who gets in (admin password, 2FA, allowlist, temporary logins, entry code, SSH access) or makes/widens/approves a connection; ticked projects stay the limit (a project-limited Full access connection never runs root commands); composer, artisan and npm never run as root; everything is on **Activity** marked *was not asked* and *full access*; rate and size limits apply.
- Lasts 30 days by default. Making, raising or widening it asks for confirmation every time.
- On a Full access connection, **tell the user what you are about to do before doing it**. Nothing on the panel side will stop you.

### 6. Working through MCP tools

- Tools refused for lack of permission still appear; calling one returns which permission it needs and where to raise it ("press Edit on this connection under AI agent → Connections"; a server on 1.6.1 or older says AI → Connect → Connections). Relay that to the user; do not look for another route.
- Long jobs (deploy, build, backup) answer within about 15 seconds: a quick job with its result, a longer one with a job id. Follow it with `job_status` (each call waits at most 90 s). Finished jobs report duration and each step's time.
- Useful tools the manual names: `launch_website` (make a website from files: up to 200 files, 5 MB per call; adds domain, Cloudflare-proxied DNS, HTTPS, waits for the page), `put_files` (new release of a static or PHP site; on PHP, files not sent that the last deploy brought are removed), `launch_6ammart`, `update_6ammart` (backup, deploy, health compare; offers rollback, never does it on its own), `setup_status`, `database_action upload_piece` / `import` (`.sql`/`.sql.gz` in pieces of at most 3 MB, up to 1 GB, owner connections only; import keeps a copy first and needs approval), `domain_action redirect` / `canonical`, `web_rules`, `cancel_deploy`, `deploy_investigate`, `build_report`, `website_settings`, `check_sixpanel_json`, `find_tools` / `use_tool` (compact lists).
- More than 5 MB of files: the user uploads a zip on the website's **Deploys** page.
- Environment values reach you masked (`****`) unless they look like a setting. Do not ask the user to reveal them in chat.
- Over the SSH bridge, a single message is limited to 60 KB; for bigger calls use the HTTPS endpoint.

### 7. Approvals (cards)

- A card appears in the conversation that asked, in the **bell** at the top of every page, and for a connected agent also on **AI agent** and the project's **AI agent** page. Alerts can go to monitoring channels too.
- The card shows the action in plain words, whether it can be taken back, and **What exactly will run** (commands and file contents shown whole). Some cards also ask the owner to confirm it is them (6-digit code or admin password; every time for a root command).
- **Approve** or **Decline**. A decline is final: do not try to reach the same result another way.
- **Timeouts:** a card expires after **30 minutes** without an answer (**10 minutes for MCP clients**). If it expired, ask again.
- After you read text written by others (a log, a file, a DB row, a commit message, a job log), every further change in that same answer asks first, even in Auto mode.

### 8. Tia (the built-in assistant)

- Ask in plain words, any language. She runs health checks, reads logs and metrics, creates sites (domain via Cloudflare, HTTPS, WordPress install), deploys and rolls back, backs up and restores (asking first), reads login attempts and blocks addresses, searches logs, reads a project's code (as the project's account) and DB structure; reading DB **rows** always asks (one read-only `SELECT`/`SHOW`/`EXPLAIN`/`DESCRIBE`, at most 50 rows, secret-named columns masked).
- **Ask mode** (default): every change waits for approval. **Auto mode**: reversible changes run on their own. Set at **AI → Settings → What Tia may do on her own**. Always asked in any mode: irreversible changes (delete projects/files, restore over live data, write a file, search-and-replace in DB, stop DB or web server, update panel/OS, restart the server), commands that run later (cron, install/build/start/deploy commands; card headed *Runs a command — read it before you approve*), debug pages on, DB row reads, reads using a secret the user typed, checks against addresses that are not the server's own, staging promote and staging delete.
- Secrets: she asks in a **secure field**; she only ever gets a placeholder.
- She **never**: changes who gets into the panel, reads secrets back, opens `.env` / `wp-config.php` / `.git/config` / key files, reads SixPanel's own folders, approves her own request, turns on her own root commands or makes herself a token, makes API keys. She can list and revoke API keys on an approved card.
- **Root commands**: off by default; **AI → Settings → Root commands** (asks for confirmation), then every command asks again.
- She does not change an app's code: she reads it to explain it and can write a brief for the coding tool on the user's own computer; she never claims a change is live.
- **Fast / Balanced / Deep** buttons set thinking depth. Slash commands: `/checkup`, `/backup`, `/logs`, `/deploy`, `/automate`, `/new`.
- **Automations** (**AI → Automations**): scheduled instructions; runs only read unless **May make safe changes** is ticked (and Tia is in Auto mode); irreversible actions never run unattended; root commands never available to a run; two runs at a time.
- **Notes** (**AI → Settings → What Tia remembers**) and **Skills** (**AI → Settings → Skills**: up to 40 own skills, 8,000 characters each) cannot hold a password, key or token.
- Daily token budget on **AI → Settings** (monitoring's under **AI → Monitoring → The AI for monitoring**); resets at midnight server time.

### 9. Tia on Telegram and WhatsApp (Pro, API-key provider)

Everything is on **AI → Chat apps**.

- **Telegram:** in @BotFather send `/newbot`, get the token; the user pastes it at **AI → Chat apps → Telegram → Connect the bot**. Use a **new bot per server** (a bot with a webhook, or shared by two servers, is refused).
- **WhatsApp:** needs the **panel domain** and Meta's Business Cloud API. Meta app (type **Business**, product **WhatsApp**), a system user with a **non-expiring** token holding `whatsapp_business_messaging` and `whatsapp_business_management`. Paste **Phone number ID**, **permanent access token**, **App secret**, **Save**. **Show the webhook address**; in Meta **WhatsApp → Configuration → Webhook** paste **Callback URL** and **Verify token**, **Verify and save**, subscribe to **messages**. For alerts after 24 h of quiet, make a **Utility** template with one variable (e.g. `SixPanel alert: {{1}}`) and enter its name and language under **Alerts outside the 24-hour window**.
- **Link a chat:** **Link my Telegram** / **Link my WhatsApp** shows a one-time code (10 minutes). Send `/link ABCD-2345` to the bot, or `link ABCD-2345` on WhatsApp. **Verify:** the card says *Linked* and Tia greets the chat. Up to 5 chats per app; private Telegram chats only; 5 wrong codes burn the code.
- Commands: `/status`, `/sites`, `/alerts`, `/new`, `/stop`, `/help`, `/unlink` (WhatsApp: same words without `/`). The first three cost no AI budget.
- Approvals arrive with **Approve** / **Decline** in the chat and in the bell; they wait 30 minutes. Panel-only approvals: anything needing a 2FA code or admin password (root commands), a typed confirmation word, or too long to show. **Changes that cannot be taken back may be approved here** (on by default) can be switched off.
- No secrets in chats; messages arriving more than 10 minutes late are not acted on; 20 messages per 10 minutes per chat.

### 10. AI Coding (removed in SixPanel 1.6.0)

- AI Coding (coding sessions on the server) was removed in SixPanel 1.6.0. Write code on your own computer, best with Hoprig (www.hoprig.com), and deploy it from git.
- The **AI Coding** page now shows only that line and, for the owner, a download of what the old feature kept (sessions, notes, settings), made once by the update.
- **Create with AI** websites keep their **Build with AI** page.

### 11. An agent working on the server inside one project (Pro only before 1.6.0)

1. Project's **AI agent** page → card **Let an agent work on the server itself** → **Turn it on** (the user confirms it is them).
2. Sign in as the project account: the project's **Terminal**, or SSH with the line the card shows once **SSH access** is on with the user's key (key only, server IP not panel domain, e.g. `ssh six-myshop@203.0.113.10 -p 22`).
3. Start the agent there: `claude` (install with `npm install -g @anthropic-ai/claude-code` if missing). It reads its guide (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/AGENTS.md`) by itself. No `claude mcp add` is needed on the server.
4. **Verify:** `sixpanel whoami` prints the account and its project; `sixpanel status` prints the project; `cat ~/AGENTS.md` prints the guide.

Commands available to the project account (no root, no `sudo`; `--project` is refused; add `--json` for raw answers):

```
sixpanel status                  what this project is, whether it is live, recent errors
sixpanel logs [what] [-n N]      recent log lines (sixpanel logs help names them)
sixpanel deploy                  pull, build, migrations (6amMart storefront: sixpanel deploy storefront)
sixpanel restart [what]          6amMart: php (default), queue, scheduler, reverb, storefront; Node.js: its process
sixpanel jobs                    the panel's recent jobs for this project
sixpanel job <id>                one job: its steps, its error, its last lines
sixpanel changes                 staging on a branch: what changed on the server
sixpanel commit -m "<message>"   staging on a branch: commit and push to the copy's branch
sixpanel sync                    staging on a branch: bring production's commits in and deploy the copy
sixpanel docs <words>            search the manual of this server's release; sixpanel docs read <page> [<section>]
sixpanel appfile check [<file>]  check sixpanel.json as the next deploy would read it (--committed for the committed one)
sixpanel mcp                     the same tools as an MCP server on stdin/stdout
sixpanel whoami                  this account and its project or website
sixpanel help                    this list
```

- Exit codes: `0` worked, `1` command the account does not have, `3` panel not answering, `4` refused or failed.
- Irreversible actions (promote, delete, restore) wait for the owner's approval card under **AI** and in the bell.
- Reading commands (`status`, `logs`, `jobs`, `changes`, `whoami`) leave no Activity line; changes are recorded with the account's name.
- 6amMart rules in the guide: never `artisan config:cache` or `optimize` by hand; `sixpanel restart php` after a PHP file changes; no destructive DB command on production. Uncommitted changes in a 6amMart checkout stop the next deploy: commit them (`sixpanel commit` on staging).
- **Before changing how a project builds or deploys, read the manual on the server** with `sixpanel docs <words>`, not from memory.

## If it fails

| Symptom | Fix |
|---|---|
| "Set up Tia first" | Add a provider with an **API key** (a subscription alone cannot answer Tia). |
| **Connect** says key, address or model is wrong | Nothing was saved; follow the message (paste the key again, choose another model). |
| "the key works, the model did not answer" | Provider out of credit, rate-limiting or down; top up or wait, then **Check**. |
| "today's AI budget … is used up" | Resets at midnight, or raise it on **AI → Settings** / **AI → Monitoring → The AI for monitoring**. |
| Approval card expired | Nobody answered in 30 min (10 for MCP clients). Ask again. |
| "not run — … is not an address of this server" | A look-only connection, automation or monitoring tried an external address. Ask Tia in chat and approve, or add the domain to its project. |
| "root commands are switched off" | Owner turns on **AI → Settings → Root commands** if wanted. |
| "not run — composer is never run as root on this server" | Run it as the project account, using the line the message gives. |
| MCP client gets "not found" | Token wrong or expired, connection removed, or the address is not the panel's domain. Ask the user to reconnect from **AI agent** (or test it there: **Details → Test** says whether it expired). |
| MCP client says the certificate is not trusted | Panel has no domain: set one (**Security → Access**) or use SSH. |
| "MCP server … already exists" | `claude mcp remove sixpanel-<name>`, then paste the command again. |
| `sixpanel mcp`: "needs python3" | `sudo apt-get install -y python3` on the server (ask first). |
| `sixpanel mcp`: "the panel is not running" | `sudo sixpanel service start panel`. |
| `sudo -n` fails over SSH | The SSH user lacks passwordless sudo; use root SSH or fix sudo (ask the user). |
| `sixpanel` (project account): "not switched on for …" | **Turn it on** on the card **Let an agent work on the server itself**. |
| "only from an SSH session or the panel's Terminal" | Run it in an SSH session as the account or in the Terminal, not from cron, the website or `su`. |
| Card says the panel is not answering the `sixpanel` command | Wait half a minute; then `sudo sixpanel panel restart`. Needs `python3`. |
| Turn "Stopped with an error" | Read the sentence; **Try again**, then **Send**. |
| Notes "Not saved: this looks like a secret" | Remove the named line; secrets belong in the website's settings. |
| Telegram "this bot already sends its messages to another address" | Make a new bot with `/newbot`, or remove that bot's webhook. |
| WhatsApp "Meta refused the access token" | Use a permanent system-user token. |
| Local AI greyed out for Tia | Download a model with the **Tia** badge; context at least 16,384. |
| Local AI install stops: another Ollama on 127.0.0.1:11434 | Stop it (`systemctl disable --now ollama`), then install. |

## Ask the user first

- Which way in (see the table) and how far it should reach; never pick **Full access** yourself.
- Before any irreversible action, even on Full access or over SSH where nothing will stop you: deletes, restores, DB import, server restart, panel/OS update, promote to production.
- Before switching Tia to Auto mode, turning on Root commands, raising a connection, or linking a chat app.
- Before installing packages on the server (`python3`, `bubblewrap`) or stopping a service (`ollama`).
- For every secret: the user types it into the panel's secure field, the panel form, or their own shell. Never into this chat.

## Limits and facts

- Approval timeouts: 30 min; 10 min for MCP clients; chat apps 30 min.
- Connection lifetimes: one-button default 90 days; Full access 30 days; custom 30 / 90 / 365 days / never.
- MCP connection names: `sixpanel-<project>`, `sixpanel-<server>`.
- HTTP MCP needs the panel's own domain; tokens are shown once and only a fingerprint is kept.
- SSH MCP: needs `python3` and the running panel; 60 KB per message; recorded as `ai:mcp:ssh`.
- `launch_website`: 200 files, 5 MB per call. DB dump upload: 3 MB pieces, 1 GB total. `job_status` waits up to 45 s per call.
- Tia: at most 25 tools handed up front; newest 50 conversations kept.
- Telegram/WhatsApp: link code 10 min; 5 chats per app; 20 messages per 10 min; messages >10 min late ignored.
- Local AI: Tia context 16,384, monitoring 32,768; listens on 127.0.0.1:11434 for the panel only; one question at a time.
- Every AI change is on **Activity**, marked **AI** with who asked (Tia, monitoring, or the MCP token's name).
