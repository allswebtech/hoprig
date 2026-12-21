# Staging sites (test copies)

## When to use this

Use this file when the user asks you to:

- make a private copy of a project to try an update, plugin, theme or code change;
- work on a git branch on that copy, commit changes made on the server, bring production's
  new commits in, and promote to production;
- refresh a copy with production's newest data, import data into it, or delete it;
- work **inside** a staging site from its own account with `sixpanel changes`,
  `sixpanel commit` and `sixpanel sync`;
- code on their own computer in **Hoprig** and put the change live on SixPanel (section 10).

Older pages and versions call a staging site a *test copy*; the page was called *Staging*.

## Before you start

**Which projects can have one (from the panel):**

| Project | Staging site |
|---|---|
| 6amMart shop | Yes, fully automatic |
| WordPress website | Yes |
| Laravel app (PHP website with `artisan` and its packages) | Yes, when its database is on this panel |
| Static website | Yes |
| Another PHP app, a Node.js app | No staging site: a second website of the user's own, set up by hand. One made on an earlier version is kept, and the **user** starts it |
| Create with AI website | No (use its **Build with AI** preview) |

**What you need:**

- An address for the copy: a **temporary address** under `sixpanel.dev` (needs the panel
  connected to the AllsWeb account, **Settings → AllsWeb account**), or **the user's own
  domain** (for example `staging.example.com`).
- An email for certificates in **Settings**.
- Free disk for a second copy of the files and database (the panel checks and names the size).
- For **Promote**: production's code must come from git. For **Commit and push** and making a
  new branch, the deploy key or token needs **write** access.

**Access:**

- Making, refreshing, deleting, promoting a copy: the panel, **the project → Staging &
  Testing**, or from SixPanel 1.5.8 root's `sixpanel staging …` (see **From the command line**
  below).
- Working inside a copy as an agent: the copy's own account (`six-<name>` or `site-<name>`),
  after the user turns on **Let an agent work on the server itself** on the copy's **AI agent**
  page (the copy's card has **Connect your own AI agent to this copy**). These commands are
  part of **SixPanel Pro**.
- The copy's short name (the project's name with `-t1`, `-t2`, …) works with root's
  `sixpanel --project <short name> …` like any project's.

**Ask the user:** which project, temporary address or own domain (and the names), whether to
work on a branch (new or existing), and which switches to change from the safe defaults.

**The one rule:** a staging site never reaches production's database, files, queue or
customers. The panel starts a copy only after **the app itself** names the copy's own
database. Never point a copy at production by hand.

## Steps

### 1. Create a staging site

1. Open the project → **Staging & Testing** (or its **Overview**) → **Create staging site**.
2. Choose **where the copy answers**:
   - a temporary address (nothing to set up; deleted with the copy), or
   - the user's own domain. A website needs one name. A 6amMart shop needs a name for the admin
     (`dash-staging.example.com`) and one for the customer website when it has one
     (`staging.example.com`); the live-updates name (`ws-…`) is composed by the panel. With the
     user's Cloudflare account in the panel, the record is made proxied; otherwise the user
     points the record at this server **before** pressing the button.
3. Choose the switches (defaults are the safe ones; see Limits), an optional label.
4. For a git project: leave **Work on its own branch** ticked and pick **A new branch**
   (`staging`, or `staging-<short name>` if `staging` exists; made from the commit production
   runs now) or **A branch the repository already has**. Untick it for a copy that follows no
   branch.
5. Press **Create staging site**. Watch the job from the top bar.

The panel copies the database (one consistent snapshot; production is not locked) and files,
points the copy at its own database, switches outgoing email off (and, on 6amMart, payments,
SMS and push), asks the app which database it uses, and starts it.

**Verify:** the copy's card on **Staging & Testing** says **Started by the panel**; every page
of the copy shows **Staging site of … — changes here never touch production**. Press **Open**.
If the card says **Not started**, read its reason (see *If it fails*).

### 2. Test on the copy

Press **Open** and test: install the update or plugin, place a test order (cash on delivery
and wallet stay on in a 6amMart copy). To test a card payment, the user enters the gateway's
**test-mode** keys in the copy's admin — never production's live keys.

Scheduled events copied in a database arrive switched off; the user enables them in the copy's
database if needed. Cron jobs, queue worker and scheduler can be switched on from the copy's
**Cron jobs** and **Services** pages.

### 3. Bring production's newest data in

**Refresh from production** (on the copy's card or banner) replaces the copy's database and
files with production's. Everything changed on the copy is lost. The address and switches stay.
On a branch, the branch's code is put back on top and its migrations run. Refresh is refused
while the copy holds uncommitted changes, unless **throw the copy's changes away** is ticked
(ask the user).

**Verify:** the card shows a new *last refreshed* time and **Started by the panel**.

### 4. Import a database into a copy

Use **Refresh from production** when possible. If the user has a file:

- Panel: the copy's **Database → Import** (runs as a job). On a 6amMart copy it stops the copy,
  keeps the current database, runs the file, switches payments/SMS/push and mail off again,
  asks the app, then starts it.
- Shell: `sudo sixpanel --project <copy short name> db import <file>` (the person at the
  terminal types the database name; take `db dump` first — see `databases.md`). It needs the
  panel running for a staging site, or it is refused before anything changes.
- A file from an older 6amMart may need `sudo sixpanel --project <copy short name> db migrate`,
  then **Look again**.
- Never import through phpMyAdmin on a copy: the panel does not see it, and none of the safety
  steps run.

### 5. Work inside the copy from its own account (Pro)

These run as the copy's own account (no root, no sudo; `--project` is refused). They act on
that copy only.

```
sixpanel whoami        # confirm you are the staging site's account, not production's
sixpanel status        # what this project is, whether it is live, recent errors
sixpanel changes       # what changed on the server, and how far the branch is from production
sixpanel commit -m "Describe the change"   # commit what changed, push to the copy's branch
sixpanel sync          # bring production's new commits in and deploy the copy
sixpanel deploy        # put the repository's code live: pull, build, migrations, caches
sixpanel jobs          # recent panel jobs for this project
sixpanel job <id>      # one job's steps, error and last lines
```

Rules for this loop:

1. Run `sixpanel whoami` first. If it names production, stop: do not commit or deploy from
   production's account with this workflow.
2. If the copy's card says **Not started**, run nothing of the app; tell the user what the card
   names.
3. `sixpanel changes` lists **changed**, **new**, **deleted** files against the commit the copy
   runs. Left out on purpose: every `.env`, `node_modules/`, `vendor/`, build folders, upload
   and cache folders, logs, the copy's own database-settings file, files that came from
   production, and an agent's own files (`.claude/`, `.codex/`, `.cursor/`, `.mcp.json`,
   `CLAUDE.md`, `AGENTS.md`) when the repository does not have them.
4. `sixpanel commit -m "…"` pushes one commit to **the copy's branch** only — never production's
   branch, never forced. If the git host refuses, read its answer.
5. After a commit, **deploy the copy once** so its build, deploy commands and migrations run for
   that commit (panel: **Deploy the copy**; from the copy's own account, `sixpanel deploy`, which
   deploys the project the account belongs to: the copy). Promote waits for that
   deploy.
6. `sixpanel sync` merges production's branch into the copy's, pushes and deploys the copy. If
   both changed the same lines, nothing is merged and the files are named: the user settles them
   on their own computer and pushes.
7. A change that cannot be taken back waits for the owner's approval in the panel's bell.

Exit codes: `0` worked, `1` a command this account does not have, `3` panel not answering, `4`
refused or failed (the sentence says which). `--json` prints the panel's answer as it is.

**Verify:** `sixpanel changes` shows no uncommitted changes and the branch **not behind**
production; the copy's git card does not say **committed on the server, not deployed on the
copy yet**.

### 6. Promote to production (ask first)

**Promote to production** on the copy's card appears when all five are true (the card names the
one that is not):

1. the branch is **ahead** of production's;
2. it is **not behind**;
3. nothing changed on the server is uncommitted;
4. the copy runs the branch's newest commit;
5. the copy has deployed it.

The **user** types production's short name. One job then: checks again, backs up production's
database (needs the database's size and a quarter free), merges the branch into production's
branch and pushes, deploys production (pull, build, migrations, caches), checks production
answers. If anything after the backup fails, production's code and (if a migration could have
touched it) database are put back — but **the merge stays at the git host**: fix it on the
copy's branch and promote again, or revert the merge there.

Hand edits on production that are not in git are listed first; the promote is refused until the
user ticks *throw these edits on production away* or makes the same change on the copy. An agent
may press Promote only when that list is empty; the tick is the user's alone.

Alternative: **Open a pull request** opens the git host's compare page; after merging there, the
button becomes **Deploy production**.

**Verify:** the job ends with production answering; production's site shows the change.

### 7. Without git

No **Promote**. Take the tested change to production the same way: 6amMart — production's
**Deploys → Update from a zip** with the **same** zip; static / Laravel — upload the same ZIP on
production's **Deploys** page (never a ZIP made from the staging folder: it holds the copy's
database settings and production refuses it); WordPress — the same theme/plugin ZIP, and repeat
in-WordPress settings by hand.

### 8. Database structure changes

Code changes travel; the copy's **database** never goes to production. Schema changes go as
migration files in the repository (6amMart runs `artisan migrate --force` on update; a Laravel
app via its deploy commands). For a change made by hand: copy's **Database → Compare with
production**, write the SQL yourself, run it on production's **Database → Import** (it keeps a
copy first). Never import a staging database over production.

### 9. Delete a staging site (ask first)

**Delete staging site** removes the copy's database, files, account, services, PHP pool, nginx
configuration and certificate. Production is not touched. A temporary address is deleted at
AllsWeb; for the user's own domain, its Cloudflare record is removed only if it still points at
this server. **also delete the branch** is offered only when the panel made the branch.

**Verify:** the copy is gone from **Staging & Testing** and from the project's card.

### 10. Code locally in Hoprig, live on SixPanel (SixPanel 1.6.0 and later)

The code is written on the user's own computer in **Hoprig**; it runs on SixPanel. Since
SixPanel 1.6.0 this needs no SixPanel Pro (a server on 1.5.8 needs Pro for MCP).

**Connect once.** On the project's **AI agent** page in the panel the user picks **Hoprig** (a
link ending `/agent?client=hoprig` opens it with Hoprig picked) and presses **Make a link code**,
confirming it is them: one line the user pastes into Hoprig's **Link with a code** (it works
once, within 10 minutes). Or, folded below it, **Connect Hoprig** makes the connection at once and
shows a block to paste in Hoprig: **Connectors → Add a connector → Paste a config**, paste,
**Review**, add. The connection reaches **that one project**, may make changes the server can take
back, may ask for one that cannot be taken back (a promote to production), which waits each time
for the owner's approval in the panel, lists the compact tools (find the rest with `find_tools`),
and lasts 90 days. The code and the token are the user's to paste, never yours in
a chat.

**Read whether the project is live first.** `list_projects` and `project_details` give every
project and website `live`:

| `live` | What it means | How a change goes |
|---|---|---|
| `true` | visitors are served by it now | **staging first**: the steps below |
| `false`, not a copy | not live yet (no release, or a shop not installed) | deploy to it directly |
| `false`, with `testCopy` | it is a staging site | deploy to it; its move to production is step 6 below |

**A live project, step by step (git):**

1. Code and test in Hoprig; commit and push to a branch of the repository (never straight to
   production's branch).
2. Find its staging site: `test_copy` `list` for the project. None yet: ask the user, then
   `test_copy` `create` with `git {branch}` set to that branch. A kind with no staging site here
   (another PHP app, a Node.js app, a Create with AI website): stop and ask the user how the
   change may go live; never deploy it to the live site on your own.
3. Put the branch on the copy: `test_copy_flow` `pull` (the copy's build, deploy commands and
   migrations run, as in step 5 above).
4. Check the copy: its address answers, `health_check`, `read_logs` with no new errors, and the
   project's own checks in Hoprig. Show the user the copy's address.
5. `test_copy_flow` `status` until it says the copy can be promoted; do first what it names
   (commit, pull, sync).
6. `test_copy_flow` `promote`. It **waits for the owner's approval in the panel** (the bell at
   the top of every page, and the project's AI agent page): tell the user what is waiting and
   where. Never approve it yourself and never ask for the password. A decline is the answer:
   stop.
7. **Verify:** the promote job ends with production answering, and the live site shows the
   change.

A project with no git source has no promote (section 7): the same change goes to production
by the user's own upload.

## From the command line (SixPanel 1.5.8 and later)

The panel's **Staging & Testing** page works on any version and stays the main way. From SixPanel
1.5.8 the server's owner can do the same over SSH as root (case (a) in SKILL.md); check that the
server has them with `sudo sixpanel help staging`. A project's own account does not get these.

```bash
sudo sixpanel staging list [<project>]          # COPY OF KIND STATE ADDRESS BRANCH
sudo sixpanel staging preview <project>         # offered or not and why, what it copies, the planned short name
sudo sixpanel staging create <project> [--label T] [--domain H | --admin H --react H] [--branch B [--new-branch]] [--mail log|keep] [--workers] [--cron] [--backups] [--gateways-on]
sudo sixpanel staging refresh <copy> [--discard] # the copy's own changes are replaced (asks)
sudo sixpanel staging look <copy>
sudo sixpanel staging delete <copy> [--delete-branch]   # type the copy's short name
sudo sixpanel staging flow <copy>               # where the copy's branch stands (read)
sudo sixpanel staging commit <copy> --message T
sudo sixpanel staging pull <copy>
sudo sixpanel staging sync <copy>
sudo sixpanel staging promote <copy> [--message T]      # backup, then production deploy; type the PRODUCTION short name
```

- `create` without `--domain` (or `--admin`/`--react` for a 6amMart shop) asks AllsWeb for a
  temporary address, so it needs the panel connected to an AllsWeb account. On a server with
  no AllsWeb account, give the user's own domain with `--domain H` from the start; otherwise
  the create is refused with "Connect your AllsWeb account … to get a temporary address".
- `create`, `refresh`, `commit`, `pull`, `sync` ask first (`--yes` answers that, only after the
  user's yes). `create` follows its job to `Ready in …` or `Failed after …` like `site deploy`.
- `delete` and `promote` are typed confirmations: `--yes` alone does not skip them, and an agent
  never works around them. Run without a terminal (an agent's non-interactive SSH), they refuse
  with "this deletes data — run it from an interactive terminal …" and exit `1`; nothing is
  deleted. Hand the command to the user to run in their own terminal and type the name.
- `promote` prints the flow's blockers and refuses when the copy cannot be promoted.
- A name that already points at another site here is refused with the panel's sentence; moving it
  over is done in the panel's dialog. Starting a hand-set-up copy, a copy's settings and
  releasing a temporary name are panel-only.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| Card says **Not started** with a reason | App could not be asked, names another database, a queue/disk outside the server, or a file holds production's password | Fix what it names, press **Look again**, or **Refresh from production** |
| Own domain does not reach the server | DNS not pointing here | Point the record here, then **Refresh from production** finishes it |
| Branch creation refused | Key/token read-only | Give write access, or make the branch at the git host and pick it as existing |
| *production is running on this staging site's database* | Production holds the copy's password | Fix production's file/variable; nothing was dropped |
| Deploy refused: "config.php holds production's database password…" | Copy's version holds production's password | Keep the file on the server (**Kept between deploys**) or remove the password |
| **Deploy the copy** refused | Uncommitted changes on the copy | `sixpanel commit -m "…"` (or **Commit and push**) first |
| Card: **its last deploy there did not finish** | A migration or command failed | Fix it, **Deploy the copy** until it finishes |
| "…was changed by another job… Press it again." | Look again waited behind a refresh/deploy | Press **Look again** again |
| Customer website of the copy not started | Storefront built with production's address | Update the copy's storefront, or **Refresh** |
| Import refused | A job is changing the copy, or panel not running for `db import` | Wait; start the panel |
| `db migrate` refused on a not-started copy | Only allowed when the app could not be asked | Fix the named reason first |
| Refresh refused | uncommitted changes on the copy | commit, or tick throw away (user decides) |
| Account command: "the panel is not answering" (exit 3) | Panel restarting | Try again in a moment |
| Account command: "is for the server's administrator" (exit 1) | Not an account verb | Use the panel or ask the user |

## Ask the user first

- Creating a copy on the user's own domain (DNS change), and turning off **Payments, SMS and push
  notifications off** or **Send email from the copy**.
- **Refresh from production** (discards copy changes), especially with **throw the copy's
  changes away**.
- Any import into a copy; `db migrate` on it.
- `sixpanel commit` (pushes to the git host) and `sixpanel sync` (merges, pushes, deploys).
- **Promote to production**, **Deploy production**, and the *throw these edits on production
  away* tick (the user's alone).
- **Delete staging site** and **also delete the branch**.
- Starting a custom app's staging site: **only the user** presses **Start the staging site**,
  after ticking **This app uses this staging site's database and no other**. Never press it for
  them, and never claim it is safe without the card's search being clean.

## Limits and facts

- Safe defaults: **Send email from the copy** off (mail goes to the copy's log), **Run the queue
  worker and the scheduler** off (6amMart), **Run the scheduled tasks** off. A 6amMart copy also
  has payment gateways, SMS gateways and the Firebase push key switched off in its own database,
  uploads switched to local storage (S3 keys replaced), and reCAPTCHA off.
- Email is **not** switched off for a custom app's copy (Node.js, other PHP, Create with AI):
  change its mail settings before testing.
- Every copy: `X-Robots-Tag: noindex, nofollow`, no caching.
- A 6amMart copy is never activated (activation would move the CodeCanyon licence from
  production).
- Scheduled backups leave staging sites out unless **Include in scheduled backups** is on.
- A copy cannot be copied, and **Move project** refuses it. Deleting the shop leaves its copies
  as projects of their own (no more refresh).
- A temporary address is DNS-only, gets a Let's Encrypt certificate over HTTP (port 80 must be
  reachable), and each AllsWeb account holds a limited number at once.
- One git webhook serves production and its copies: a push to the copy's branch deploys the copy
  when production has automatic deploys on.
- A staging site is made with the website's **first** database only.
- Project-account commands (`status`, `logs`, `deploy`, `restart`, `jobs`, `job`, `changes`,
  `commit`, `sync`, `docs`, `appfile`, `mcp`, `whoami`, `help`) need no Pro since SixPanel 1.6.0 (a server on 1.5.8
  still needs Pro for them).
