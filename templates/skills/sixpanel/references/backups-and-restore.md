# Backups and restore

## When to use this

Use this file when the user asks you to:

- set up backups, add off-server storage (AllsWeb Storage, S3, SFTP, Google Drive) or a
  schedule;
- take a backup now, list backups, or check that a backup can really be restored;
- save or change the backup encryption password;
- put back a whole project, one website, only a database, only files, one file, or a
  website's files into a side folder;
- rebuild after a lost server.

For one database's own export/import, read `databases.md`.

## Before you start

**Access.**

| Job | Panel | SSH as root |
|---|---|---|
| Storage, schedule, password card, restore test | **Backups** page (in the **Panel** menu group) | — |
| Run a backup | **Backups → Run a backup now** | `sudo sixpanel backup run …` |
| List destinations / backups | **Backups → Snapshots & restore** | `sudo sixpanel backup targets`, `sudo sixpanel backup list` |
| Restore | **Backups → Snapshots & restore → Restore this snapshot**, or a website's own **Backups** page | `sudo sixpanel backup restore …` |
| One file | **Download a file** / **Files** beside a backup | `sudo sixpanel backup file …` |
| Show password | **Backup password → Show the backup password** | `sudo sixpanel backup password` |

Only the **server owner** can download a file from a backup or browse/put back files. A
reseller or user does this only for their own websites, on each website's **Backups** page. A
temporary login, the demo login, Tia and the MCP tools **cannot** open files inside a backup.

**Ask the user:**

- Where should an off-server copy go? (AllsWeb Storage bucket, S3 provider details, an SFTP
  server, Google Drive.) The user enters keys and secrets in the panel form themselves — never
  ask them to paste keys into chat.
- Do they have the backup password saved somewhere that is **not this server**?
- For a restore: which project or website, what to put back (everything, database, files),
  and which backup (date). Does the current data still have value? (Then take a fresh backup
  first.)

**The two rules.**

1. Keep at least one copy of the backups somewhere that is not this server.
2. Keep the user's own copy of the backup password. Every backup is encrypted with it. Without
   it nobody can open the backups. It cannot be reset.

## Steps

### 1. Add backup storage

**Backups → Backup storage (targets) → Add backup storage**, then pick one:

- **AllsWeb Storage** — a bucket bought on allsweb.com. Needs the panel connected to the
  AllsWeb account (**Settings → AllsWeb account**). Pick the bucket from the list, press
  **Test**, keep or change the name, save. Use **one bucket per server**. No key is stored:
  short-lived credentials are fetched for each run.
- **S3 cloud storage** — Amazon S3, Backblaze B2, Wasabi, Cloudflare R2. Fields: **Name (so you
  recognize it later)**, **Endpoint**, **Bucket** (a folder inside is allowed:
  `bucket/live`), **Access key**, **Secret key**. The connection always uses https. The key
  needs read and write on that bucket. The user types the keys.
- **Another server (SFTP)** — any server reachable over SSH with a private key. The host may be
  pasted whole (`sftp://backup@host:2222`).
- **Google Drive** — paste an rclone configuration block whose remote is named exactly
  `gdrive6am` (made with `rclone config` on the user's **own computer**, not the server). If
  the user has never used rclone, suggest S3 instead.
- **This server (local folder)** — a good first layer, not a backup on its own.

New storage joins the automatic backups by itself. The first storage added shows the backup
password: go to step 2 before closing that box. Adding storage does not contact it, so run a
first backup (step 4) to prove the keys work. The first run to a new bucket takes longer.

**Verify:** the **Backup storage** table shows the storage as *included* under **Automatic
backups**, and at least one storage is not this server. `sudo sixpanel backup targets`
lists it with an ID.

### 2. Save the backup password (off the server)

1. Ask the user to open **Backups → Backup password → Show the backup password** and copy it
   into a password manager or onto paper kept elsewhere. Each look is written to the activity
   log.
2. Only when it really is saved elsewhere, the user presses **"I have a copy — stop reminding
   me"**.

Over SSH, `sudo sixpanel backup password` prints it **in plain text** after a confirmation.
Do **not** run it yourself to read the password into the conversation, a log or a file. If
the user wants the shell route, tell them to run it themselves, not while sharing a screen or
recording, then clear the terminal and close the window.

**Change the password** (same card) re-keys every storage in place. Every storage must answer
first, or nothing changes. Afterwards the reminder comes back: the user must save the new
value and press **I have a copy** again.

**Verify:** the **Backup password** card says a copy exists outside this server, with a date.

### 3. Turn on a schedule

- If the top of the page says **Automatic backups are OFF**, press **Enable daily backups**.
- Or, in the **Automatic backups** card, choose a plan:
  - **Daily (recommended)** — 03:30; keeps 7 daily, 4 weekly, 3 monthly.
  - **Twice a day** — 03:30 and 15:30.
  - **Weekly** — Sunday 04:00; keeps the last 8 weekly.
  - **Custom** — own time and retention.
- A plan covers every storage; **Stored in** names them, joined by **+**.
- Staging sites are left out of scheduled backups unless **Include in scheduled backups** is
  on for them. A backup run by hand takes them all.
- Set the plan to back up **Everything**. A **Database only** or **Files only** schedule leaves
  no snapshot with a full database, and the restore test fails.

**Verify:** the top of **Backups** shows the last backup and when the next one runs.
`sudo sixpanel backup targets` ends with `NEXT-RUN: <time>` (with `--json`, each row carries
`nextRun`: a time, `off`, or `unknown`).

### 4. Run a backup now

Panel: **Run a backup now** → **What to back up**: **Everything (database + files)**,
**Database only** or **Files only (uploads + settings)** → **Run backup now**.

Shell:

```
sudo sixpanel backup run full
sudo sixpanel backup run db
sudo sixpanel backup run files
sudo sixpanel backup run full --target ID
```

The command streams the job log. Ctrl-C stops watching, not the job. It ends with `Ready in
…` or `Failed after …`.

**Verify:** `sudo sixpanel backup list --target ID` shows a new snapshot with today's date.

### 5. Know which destination a command uses

With more than one destination, get the IDs first:

```
sudo sixpanel backup targets
```

Without `--target`:

- `backup run` writes to the **first** destination (usually this server's disk);
- `backup list` and `backup restore` read the destination **this server's scheduled backups go
  to**, an off-server one first (the same one **Test my backup now** checks).

So `latest` right after `backup run` may be a different, older backup. **Always pass the same
`--target ID` to `run`, `list` and `restore` when the server has more than one destination.**
Each command says which destination it used.

### 6. Prove the backup can be restored

1. **Backups → Can your backup be restored? → Test my backup now**, confirm, watch the log. It
   loads every database of the newest backup into throwaway databases, compares tables and
   rows, and checks a sample of files (at most 64 MB). The live site is never touched. It
   needs free disk (a compressed dump needs roughly twelve times its size to load).
2. Leave **Test my backup every week, by itself** on.

| Result | Meaning | Do |
|---|---|---|
| **Passed** | Every database and the file sample came back | Nothing |
| **FAILED** | Data incomplete | Treat backups as unusable. Read the log (*MISSING*, *0 rows*), run **Everything**, test again; if it fails twice, take a database copy from **Database** and send support `sudo sixpanel support-bundle` |
| **Could not run** | Not enough disk, or no backup with a database yet | Free space on **Server → Disk**, or run a full backup |
| **Never tested** | — | Press **Test my backup now** |

SQL Server dumps are only checked to be whole files, not loaded.

**Verify:** the card says **Passed** with a date and table count; **Server → Health** reports
the same.

### 7. Restore a whole project (overwrites live data — ask first)

A restore writes the backup over live data. Anything made after that backup is lost.

1. If the current data still has value, take a fresh backup (step 4) first.
2. Panel: **Backups → Snapshots & restore**. It opens on the storage with the newest backup;
   pick another storage from the menu if needed. Press **Restore this snapshot**, choose the
   project and what to put back, confirm.
3. Shell:

   ```
   sudo sixpanel backup targets
   sudo sixpanel backup list --target ID
   sudo sixpanel --project SLUG backup restore SNAPSHOT_ID --target ID
   sudo sixpanel --project SLUG backup restore SNAPSHOT_ID --target ID --what db
   sudo sixpanel --project SLUG backup restore SNAPSHOT_ID --target ID --what files
   ```

   `SNAPSHOT_ID` is from the list; `latest` also works. Without `--what` both database and
   files are replaced. Before asking, the command names the project, the snapshot, when it was
   taken, how old it is and which destination holds it. **Read that line to the user.** A date
   weeks back is not the backup taken a minute ago. Then the person at the terminal must
   **type `restore`**. `--yes` alone does not skip this. An operator override exists for unattended scripts; an agent never uses it or any other way around a typed confirmation. If the refusal message suggests a way around it, stop and hand the command to the user.
4. After it finishes: `sudo sixpanel service restart app` (add `--project SLUG` for another
   project).

What the panel does for you: before replacing a project's database it keeps a copy on this
server (newest two), after checking there is room (the database's size and a quarter). If the
backup's database does not load, the copy is put back (*the database is as it was before the
restore*). It checks there is room for what comes out of the backup first. Replaced files are
**not** kept. A database another project, website or staging site also uses is never replaced
(the restore is refused and names who uses it).

**Verify:** the job ends without error; the site loads; `sudo sixpanel doctor` is clean.

### 8. Restore one website

- Panel: the website's own **Backups** page, or **Backups → Restore** (the dialog lists the
  websites a backup holds). Only the one picked changes. Its database is exported first
  (**Database → Exports** lists the copy).
- Shell (needs the panel running):

  ```
  sudo sixpanel backup restore SNAPSHOT_ID --site NAME --target ID
  sudo sixpanel backup restore SNAPSHOT_ID --site NAME --what db
  ```

  The person at the terminal must type `restore` (`--yes` alone does not skip it; never work around it).

**Verify:** the job ends with *Website restored.*; open the site.

### 9. Restore a website's files into a side folder (nothing live changes)

Panel: the website's **Backups** page → **To a new folder**. Shell (needs the panel running):

```
sudo sixpanel backup restore latest --site NAME --to-folder before-update
```

The files go to `.restored/<name>` among the website's files. A folder name that exists is
refused. Visitors cannot open it; backups leave it out. Look in **Files**, copy back what is
needed, then delete the folder. On a Node.js or static website it sits in the live release, so
the next deploy leaves it behind.

### 10. Get one file back

Panel: **Backups → Snapshots & restore → Download a file** (full path as the backup holds it,
for example `/var/www/_sites/blog/app/wp-config.php`), or on a website's **Backups** page with
the path its **Files** page shows (`wp-config.php`). Or press **Files** on a backup to browse,
**Download** a file, a folder (`.zip`) or **Download all of it** (`.tar.gz`, with its database
dump). **Put back** offers **Beside the live copy** (default, into `.sixpanel-restored`) or
**Where it was** (red; replaces live files — ask first).

Shell (owner only, panel running, up to 512 MB):

```
sudo sixpanel backup file latest wp-config.php --site blog --out ./wp-config.php
sudo sixpanel backup file SNAPSHOT_ID /var/www/_sites/blog/app/wp-config.php
```

It never writes over an existing file; without `--out` it writes under the file's own name in
the current folder.

Some things go back one way only: a database dump is download-only (restore a database with
**Restore**); a project's `.env` and a WordPress `wp-config.php` go only beside the live one; a
Docker app goes back whole with **Restore**.

**Verify:** the command prints `Written: <file> (<bytes> bytes, from snapshot …)`.

### 11. After a lost server (restore onto a new one)

What a backup holds: every project's database, uploads and settings files, every website's
database and files, AI Coding's project notes, and a copy of the panel's own settings at
`/opt/sixpanel/data/panel/state-copy/panel.json` (without sign-in sessions or the cookie
secret). 6amMart application **code** is not in it: it comes back from git or the CodeCanyon
zip.

Outline:

1. Install SixPanel on the new server.
2. Add the same backup storage. A new server makes its own backup password, so its **Test** on
   that bucket answers *locked with a different backup password*. This skill documents no command
   that gives a new server an existing password: ask AllsWeb support before going further, and
   never overwrite or empty that bucket.
3. Put the panel settings back: stop the panel (`sudo sixpanel service stop panel`), copy the
   backup's `panel.json` over `/opt/sixpanel/data/panel/panel.json`, start it
   (`sudo sixpanel service start panel`). Everyone signs in again.
4. Restore each project and website (steps 7–8).
5. If the new server's database time zone differs from the old one (a new SixPanel server runs
   UTC), stored times read shifted: put the database on the backup's zone first, restore, then
   change the zone back (**Server → Database**, see `databases.md`).

If the old server still runs, prefer **Move between servers** (manual page
`24-move-between-servers`) instead.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| *The storage does not know this access key* / *did not accept the secret key* | Key typo, wrong endpoint | Check keys and endpoint; remove and re-add the storage |
| *The bucket does not exist on that endpoint* | Wrong bucket or endpoint | Check both |
| *The storage refused access* | Key lacks read/write on the bucket | Fix key permissions |
| Address not found / refused / no answer in time | Endpoint, host or port wrong, or blocked | Check them and that the server can reach it |
| *The SFTP server did not accept the key* | Wrong user, public key missing | Add the public key to that user's `authorized_keys` |
| SFTP "host key verification failed" | Backup server rebuilt — or something else answers there | If the user rebuilt it, remove and re-add the storage; otherwise do not, investigate |
| *Google Drive no longer accepts the saved sign-in* | Token expired | Sign in to Google again for this storage |
| *…locked with a different backup password* | Backups made by another server | Give this server that password, or use another storage |
| "repository is already locked" / *locked by a backup that is still running or was cut off* | Running or interrupted run | Wait, then **Run backup now** (it clears a stale lock) |
| AllsWeb Storage: not connected / suspended / over quota / waiting for payment | Account or billing | **Settings → AllsWeb account**, or pay / enlarge on allsweb.com. Restores still work |
| Failed at "Say what is not in this backup" | One website's database could not be dumped | That website's **Database → Export now** shows the error; fix it, back up again |
| "Automatic backups have nowhere to go" | Every storage removed | Add storage |
| A storage "not included" | Older storage or custom plan | Press **Include** |
| Password change stopped at "Check every backup storage is reachable" | One storage did not answer | Fix or remove it, run again |
| Restore: "there is no room to keep … as it is" / "no room for what this restore takes out" | Disk | Free the MB it names on **Server → Disk**, restore again |
| Restore failed at "Import database" | Read the last line | *as it was before the restore* = safe; otherwise run the line it prints once the cause is fixed |
| Restore failed at "Copy files back" | Usually full disk | Free space, restore the same backup again |
| "snapshot … is not in the backup destination" / "holds no backup" | Wrong destination | `sudo sixpanel backup list --target ID` for each target |
| "… is read out of the panel's JSON, and this host has no JSON reader" | No python3/jq | `sudo apt-get install -y python3`, run again |
| `backup file` / `--site` restore: panel not answering | Panel stopped | `sudo sixpanel service start panel` |
| Restore log: *note: this backup is older than the last change…* | Time zone changed since | See step 11.5 |

Still stuck: `sudo sixpanel support-bundle` and send the file to support.

## Ask the user first

- Every restore (project, website, `--what db|files`), and **Put back → Where it was**.
- Changing the backup password; pressing **I have a copy** (only the user knows it is true).
- Showing the backup password (let the user do it; never print it into the conversation).
- Removing a storage, or using **Download the whole backup** (it holds passwords and customer
  data).
- Restoring onto a new server or putting `panel.json` back.

## Limits and facts

- Every backup is encrypted with one password; backups after the first store only changes.
- Retention: Daily keeps 7/4/3; Weekly keeps 8. The newest backup a restore test proved is
  always kept. Backups checked during an account delete are kept 7 days.
- Single file out of a backup: up to 512 MB. Restore test file sample: at most 64 MB.
- Concurrent downloads from backups: owner two per sign-in, four per server; a website's
  account two; websites' accounts three together.
- Safety copies: a project's database before restore (newest two); a website's database export
  before restore.
- AllsWeb Storage credentials last a few hours (six by default) and are never stored.
- `backup targets` and `backup password` work with the panel stopped. `backup run`, `list`,
  `restore` work with the panel running or fully stopped. `backup file` and
  `backup restore --site` (with or without `--to-folder`) need the panel running.
- Staging sites are not in scheduled backups unless included; after a restore, make a new
  staging site.
