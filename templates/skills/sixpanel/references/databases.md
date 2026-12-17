# Databases

## When to use this

Use this file when the user asks you to:

- give a website a database (MariaDB, PostgreSQL, MongoDB or SQL Server), or a second one;
- add a database user, make one read-only, or show how an app connects;
- export, import, dump or load a database, or move data in from Supabase;
- look inside a database (Database manager, phpMyAdmin, Adminer) or run SQL;
- fix a slow or refusing database server, change its settings or its time zone;
- remove a database, or install / remove a database engine.

For backups and restores of whole projects and websites, read `backups-and-restore.md`.
For staging sites, read `staging-and-test-copies.md`.

## Before you start

**Know the words.** A *project* is one 6amMart install (its database is fixed: one
database, made for the shop). A *website* is a static, Node.js, PHP, WordPress, Python,
Java or Create with AI site; it can have several databases.

**Which access you need:**

| Job | Where it is done |
|---|---|
| Add / delete a website's database, add users, export, import, tables upkeep | Panel: the website → **Database** |
| A database for something that is not a website here | Panel: **Server → Database** → engine tab → **Databases made here** |
| Install / remove PostgreSQL, MongoDB, SQL Server, Adminer | Panel: **Server → Software** |
| MariaDB settings, time zone, phpMyAdmin on/off, remove a stray database | Panel: **Server → Database** |
| A 6amMart project's database from a shell (info, dump, import, console, slow, migrate, SQL) | SSH as root: `sudo sixpanel db …`, `sudo sixpanel sql` |

The `db` and `sql` commands act on **a project's** database. With more than one project on
the server, add `--project SLUG` (`sudo sixpanel project list` shows each slug). For a
website's databases, use its **Database** page: `db` and `sql` take no `--site`.

**What only the owner can do.** Anything that changes a database needs the server owner's
login. A temporary login can look, the read-only demo shows pages only, and Tia never
shows a password, downloads an export or imports a file.

**Ask the user** for: which website or project, which engine, the database's short name,
and, for an import, where the file is and whether they have a copy of the current data.

**Never** put a database password on a command line or into chat: a command line is in
the process list every account on the server can read. To connect with `psql` or another
client, let it ask for the password and have the user paste it from **Show password**.

## Engines at a glance

| Engine | How it gets on the server | Reached at | Needs |
|---|---|---|---|
| MariaDB | Always there (the distribution's own packages) | socket (`localhost`) from PHP, `127.0.0.1` from Node.js | — |
| PostgreSQL | **Server → Software → PostgreSQL → Install** (18 on Ubuntu 26.04, 16 on Ubuntu 24.04, 17 on Debian 13) | `127.0.0.1`, port 5432 unless the server set another | at least 1 GB memory |
| MongoDB | **Server → Software → MongoDB → Install** (official image, MongoDB Community 9.0.4 at install; **Software** offers newer patch versions such as 9.0.5 as updates) | `127.0.0.1:27017` | Docker (**Software → Docker**); CPU with AVX, or ARMv8.2+; 512 MB free memory; 2 GB free disk |
| SQL Server | **Server → Software → SQL Server** (SQL Server 2025 image) | `127.0.0.1:1433` | Docker; **x86-64 only** (no ARM); 2 GB free memory; 2 cores; 6 GB free disk on ext4/XFS |

Every engine answers on **this server only**. No database port is ever opened to the
internet.

## Steps

### 1. Install an engine (only PostgreSQL, MongoDB or SQL Server)

1. PostgreSQL: **Server → Software**, press **Install** on the **PostgreSQL** card. It is a
   job; follow it from the top bar.
2. MongoDB: install Docker first (**Software → Docker**), then **Server → Software →
   MongoDB → Install** (downloads about 385 MB).
3. SQL Server: install Docker first. On the SQL Server page choose the edition —
   **Express** (free, licensed for production, databases up to 50 GB; the default) or
   **Developer** (not licensed for production). The user must read Microsoft's licence
   terms and tick **I have read and accept Microsoft's licence terms for SQL Server**
   themselves; then **Install SQL Server** (about 634 MB). **Do not tick this box for the
   user** — ask them to do it.

**Verify:** the engine's card on **Software** reads running. For PostgreSQL, **Health** has a
green **PostgreSQL** row, and on the server `sudo ss -ltnp | grep postgres` shows
`127.0.0.1:5432` and nothing on a public address.

### 2. Give a website a database

1. Open the website → **Database**. The **Databases** card lists what it has (the first one
   marked **first**).
2. Press **Add a database**. Pick the **Engine** and a **Name** (lowercase letters and
   digits). The database and its user are called `site_<short id>_<name>`, 32 characters at
   most. A website's first database needs no name: it is `site_<short id>`.
3. A website is *made* with MariaDB or with **No database**. For a first database on
   PostgreSQL, MongoDB or SQL Server, make the website with **No database**, then add it
   here.

Limits: Node.js, PHP, WordPress and Create with AI websites can have up to eleven
databases. A static website has none. A 6amMart project keeps its one database.

**Verify:** the new database is on the **Databases** card with its engine and a size.

### 3. Connect the app to it

- **The first database** gives the app `DATABASE_URL`, `DB_CONNECTION`, `DB_HOST`, `DB_PORT`,
  `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`. A Node.js app gets them by itself (restart it
  after a change). A PHP website: press **Write these into the app's .env**. For PostgreSQL,
  `DB_CONNECTION` is `pgsql`.
- **Every other database** has its own names (`site_shop_reports` → `REPORTS_DATABASE_URL`,
  `REPORTS_DB_HOST`, …) and is **never** put into the app by itself: open it with
  **Manage** → **Add to the app's environment** (Node.js) or **Write into the app's .env**
  (PHP).
- A PHP website given PostgreSQL also gets PHP's `pgsql` extension for its version.
- MongoDB from PHP needs the `mongodb` extension (**Software → PHP**). PHP's SQL Server driver
  is not installed by SixPanel.
- Connection strings for MongoDB and SQL Server (fill in from the **Connection** box, never
  paste a password into chat):
  - `mongodb://<user>:<password>@127.0.0.1:27017/<database>?authSource=<database>`
  - `sqlserver://127.0.0.1:1433;database=<database>;user=<user>;password=<password>;encrypt=true;trustServerCertificate=true`

**Verify:** for PostgreSQL, from the website's account,
`psql -h 127.0.0.1 -p 5432 -U <user> <database> -c 'select 1'` asks for the password and
answers `1` (the user pastes the password; you do not).

### 4. Reach a database from another computer (remote access)

There is no public database port. Use an SSH tunnel to the server's **IP address** (not a
Cloudflare-proxied domain; Cloudflare carries web traffic only):

```
ssh -N -L 27017:127.0.0.1:27017 <user>@<server IP>     # MongoDB
ssh -N -L 1433:127.0.0.1:1433 <user>@<server IP>       # SQL Server
```

The engine's page shows the same line under **Connect**. For a database made on **Server →
Database → Databases made here**, **Manage** shows the tunnel line for its engine. Then point
the client (Compass, SSMS, a remote app) at `127.0.0.1` on the user's side.
MariaDB listens on port 3306 on `127.0.0.1`.

### 5. Add a database user

On the database's **Manage** → **Users** → **Add user**:

- **Read-only** — MariaDB: `SELECT` and `SHOW VIEW` on that database; PostgreSQL: connect and
  read every table now and later.
- **All privileges** — what the database's own user may do there, nothing outside it.

**Make read-only** / **Give all privileges** changes one; **New password** makes a new one;
**Remove** deletes the user (the data stays). A new password for the database's own user
follows into the app's settings where the panel wrote them; anything else using the old one
must be updated.

**Verify:** the user is in the list with the access you chose.

### 6. Look inside a database

- **Database manager** (every engine): the website's (or project's) Database page →
  **Database manager** card → **Manage data**. Tabs: **Tables** (MongoDB: **Collections**),
  **Rows** (**Documents**), **Structure**, **Query**, **Import & export**. It signs in as the
  database's own user. Query results show at most 1,000 rows; queries stop after 30 seconds,
  2 or 5 minutes; **Read only** runs one reading statement in a transaction that is thrown
  away. Table import/export: at most 64 MB and 50,000 rows per import, 500,000 rows per
  export.
- **phpMyAdmin** (MariaDB): **Open in phpMyAdmin** beside the database. It opens a new tab
  signed in as that database's own user, sees that one database, and has no create/drop
  database, no change password, no `root`.
- **Adminer** (MariaDB, PostgreSQL, SQL Server; not MongoDB): install it on **Software**
  (**Databases** group) → **Install** on **Adminer**, then **Open in Adminer** beside a
  database. Never signs in as `root`, `postgres` or `sa`. Imports up to 64 MB; a request up
  to five minutes.

These tabs are the owner's. A sign-in link works once, within one minute. A phpMyAdmin tab's
address is its key while open: do not share it or screenshot it.

### 7. Table upkeep and character set

On **Manage** → **Tables**, tick tables (or none, for all) and choose:

| | MariaDB | PostgreSQL |
|---|---|---|
| **Check** | reads each table, changes nothing | — |
| **Repair** | MyISAM / Aria only; InnoDB is skipped | — |
| **Optimize** | rebuilds tables; the app waits on a large one — pick a quiet moment | — |
| **Analyze** | refreshes statistics | same |
| **Vacuum** | — | makes dead rows' space reusable; tables stay in use |
| **Reindex** | — | rebuilds indexes without locking |

A 6amMart shop's **Database** page has a **Tables** section with **Check**, **Analyze**,
**Optimize** and **Repair**; **Database care** above it already cleans up by itself.

**Character set** (MariaDB only): **Change** affects new tables; **Also convert every table**
rewrites each one. Export the database first.

### 8. Export a database

- Panel: **Manage** → **Export now**. MariaDB writes `.sql.gz`, PostgreSQL a `.dump`
  (`pg_dump -Fc` format). The newest five are kept, each with **Download**.
- Shell, a 6amMart project:

  ```
  sudo sixpanel db dump -o /root/before.sql.gz
  sudo sixpanel --project SLUG db dump -o /root/SLUG-before.sql.gz
  ```

  Without `-o` it writes `./<database>-<date-time>.sql.gz` in the current folder. The file
  is readable by root only. It includes stored routines and scheduled events when there are
  any. A failed dump removes its file, so there is never a half-written file.

**Verify:** the command prints the file and its size; `ls -l /root/before.sql.gz` shows a
non-zero file.

### 9. Import into a database (replaces data — ask first)

**Panel (preferred — it keeps a copy first).** **Manage** → **Import a file**.

1. The file goes up; then the question names the target database and how many tables and
   rows it holds now. Read it to the user before they confirm.
2. MariaDB takes `.sql` and `.sql.gz`. By default the file runs over what is there. Tick
   **Replace the whole database with this file** for a file with no `DROP TABLE` lines
   (phpMyAdmin's default export); otherwise it stops at *Table … already exists*.
3. PostgreSQL also takes a `.dump` from `pg_dump -Fc`. It loads into a new database beside the
   live one and swaps only when the whole dump has loaded. It needs about four times the
   file's size (or the old database's size, if larger) plus a quarter free on PostgreSQL's
   disk, or it is refused before anything starts.
4. When a PostgreSQL dump came from a database of another name or owner, the question says so
   in bold and asks the user to type the database's name. Let the user type it.
5. Before it runs, the current database is kept on the server (newest two copies). With no
   room for that copy, the import is refused and nothing changes. **Copies kept before an
   import** lists them, each with **Put back**.

**Shell, a 6amMart project.** `db import` does **not** keep a copy for you. Always dump first:

```
sudo sixpanel db dump -o /root/before.sql.gz
sudo sixpanel db import /path/to/file.sql.gz
```

The command prints what changes, then makes the person at the terminal **type the database
name**. `--yes` alone does not skip that. An operator override exists for unattended scripts; an agent never uses it or any other way around a typed confirmation. If the refusal message suggests a way around it, stop and hand the command to the user. When it finishes, run in this order:

```
sudo sixpanel db migrate
sudo sixpanel cache clear
sudo sixpanel doctor
```

`db import` on a staging site needs the panel running (see `staging-and-test-copies.md`).

**Verify:** `sudo sixpanel db info` shows the expected table count and size; the site loads;
`sudo sixpanel doctor` is clean.

**Moving from Supabase:** make the dump with
`pg_dump -Fc --no-owner -d "<connection string>" -f project.dump` (the user runs it; the
connection string holds a password), add a PostgreSQL database to the website, then
**Import a file** with `project.dump`. Supabase's own extensions and schemas are left out and
named in the log.

### 10. Run SQL, see slow queries, run migrations (6amMart project, shell)

```
sudo sixpanel db info                 # size, table count, biggest tables, engine version
sudo sixpanel db console              # interactive MariaDB prompt as the project's user
sudo sixpanel db console --root       # as the database root user — only when needed
sudo sixpanel sql -e "SELECT COUNT(*) FROM users"
sudo sixpanel db slow -n 20           # slowest recorded queries
sudo sixpanel db migrate --pretend    # show pending Laravel migrations, change nothing
sudo sixpanel db migrate              # run them (asks first)
```

There is no undo for SQL. Take `sudo sixpanel db dump -o …` before any statement that
writes. If `db slow` is empty, the slow-query log is off (it names where to turn it on).

### 11. Tune the database server (Server → Database)

- **Settings**: one `name = value` per line (for example `max_connections = 300`,
  `long_query_time = 1`). Each save is checked: the name must exist, MariaDB must accept the
  whole configuration, a live-changeable value applies at once, and a start-only value
  restarts MariaDB after asking. If it will not start, the previous settings are put back.
  Lines are stored in `/etc/mysql/mariadb.conf.d/97-sixpanel-owner.cnf` — change them on the
  page, never by hand (**Health** reports a hand edit).
- Your line wins over auto-tune; remove it to hand the value back. Auto-tune lives in
  **Settings → Performance** (**Apply tuning**).
- Optional: `innodb_adaptive_hash_index = ON` can speed up report-heavy shops; it applies at
  once. Ask the user first, since writes can get slower.
- **Restart** on the banner: every project loses its database for a few seconds (queue and
  scheduler are paused and restarted).

**Time zone** (default UTC, recommended): **Run the database on** → **Change time zone**.
Writes to every database pause while it runs. It is refused during a move or the maintenance
window. After a change, run a fresh backup (see `backups-and-restore.md`).

**Verify:** the banner says *The database server is running*; after a save the toast says
*in effect now*, or the restart job ends *the database is running with the new settings*.

### 12. Delete or remove a database (ask first)

- A website's database: **Manage** → **Delete this database**, type its name. Database, users
  and exports are deleted; the panel cannot bring it back. Export first. WordPress's own
  database is only deleted with the website.
- A database no website or project uses: **Server → Database** → **Remove**, type its name,
  keep **Keep a copy on this server first** ticked. The copy (`.sql.gz` in
  `/opt/sixpanel/data/removed-databases/`) is kept for the server's retention window (7 days); the job log prints the command to
  put it back.
- MongoDB / SQL Server database no website owns: its engine page → **Remove**; a copy is kept
  7 days under `/var/lib/sixpanel/<engine>/kept/` unless unticked.

## If it fails

| Symptom | Cause | Fix |
|---|---|---|
| "PostgreSQL is not installed on this server" | Engine missing | **Software** → install it |
| A name is refused as already used | Another website, shop or the engine has it | Choose another; **Server → Database** lists what exists |
| PHP app "cannot find a driver" | Its PHP version lacks `pdo_pgsql` | **Software → PHP**: install `pgsql` for that version, or add the database again |
| "Install Docker first" | MongoDB / SQL Server need Docker | **Software → Docker** |
| "needs 2 GB of free memory" (SQL Server) | Server busy | Free memory or a larger server |
| "port … is already taken by another program" | A hand-installed MongoDB / SQL Server | Stop it, then install |
| Engine not running | — | Its page → **Logs**, then **Repair** (data is not touched) |
| "the root password SixPanel keeps for it is missing or does not match" | `root.json` gone | Put the file back, or remove the engine with **Also delete its data** and reinstall |
| MariaDB import stops at *Table … already exists* | File has no `DROP TABLE` | Import again with **Replace the whole database with this file** |
| Import refused for space | No room for the safety copy | Free space on **Server → Disk** |
| `db import` "failed … before creating anything" | Bad dump, database was empty | Fix the dump; nothing to restore |
| `db import` "a mix of the old data and the new" | Dump failed part-way | Import the dump you took first |
| `db migrate` stops on "already exists" after an import | A leftover table | Drop it in `sudo sixpanel db console`, run migrate again |
| "cannot query the database" / dump failed | DB stopped or disk full | `sudo sixpanel service status db`, then `sudo sixpanel logs db -n 50` |
| **Health → Database connections** red, *Too many connections* | All connections used | Raise `max_connections` in **Settings**, or remove a lower line of your own |
| "MariaDB refused these settings, so nothing was changed" | Bad line | Correct or remove the named line |
| "MariaDB would not start with …, previous settings put back" | Value too large | Use a smaller value |
| "The database cannot be moved yet" (time zone) | A table blocks it | The message names the table and what to do |
| "the user SixPanel holds for … no longer opens it" | Password changed outside SixPanel | **New password** on the Database page |
| PostgreSQL Health: access rules changed | `pg_hba.conf` edited | **Restart** on its Software view |
| phpMyAdmin/Adminer "tab is closed", "already used", "expired" | One-time sign-in | Open it again from the panel |

## Ask the user first

- Any import (panel or `db import`), **Replace the whole database**, **Put back**.
- Deleting or removing a database, a user, or an engine (and especially **Also delete its
  data**).
- `db migrate`, `db console --root`, any SQL that writes.
- Restarting MariaDB, PostgreSQL, MongoDB or SQL Server, changing their memory, saving
  settings that need a restart, changing the time zone.
- Accepting Microsoft's licence terms (the user must tick it).
- Showing a password (**Show password**): the user reads it in the panel; do not copy it into
  chat or files.

## Limits and facts

- One MariaDB serves every project and website; a restart or setting there affects all.
- Auto-tune: MariaDB memory = twice its data, at least 512 MB, at most its share of memory
  (30%, 40% above 4.4 GB, 45% above 12 GB); PostgreSQL gets twice its own data (at least
  128 MB) from the same share.
- Auto `max_connections` never above 1,000; `max_user_connections` = `max_connections` − 30, but never below half of it.
  Refused in Settings: a buffer pool over three quarters of memory, more than 10,000
  connections, and panel-owned settings (data directory, socket, port, address, time zone,
  `read_only`, general log, a few others).
- Database names made on **Server → Database**: 2–32 lowercase letters, digits, `_`, starting
  with a letter; `site_` and `sixam` prefixes refused.
- MongoDB memory ceiling: an eighth of server memory (768 MB–4 GB, never more than half).
  SQL Server: 2 GB plus 512 MB for its container; Express uses at most 1.4 GB for data.
- Root password files (root only, never shown by the panel):
  `/var/lib/sixpanel/mongodb/root.json`, `/var/lib/sixpanel/mssql/root.json`.
- Backup formats: `.sql.gz` (MariaDB), `.dump` (PostgreSQL), `.archive.gz` (MongoDB),
  `.bak.gz` (SQL Server).
- Moving a website to another server carries MariaDB and PostgreSQL databases, not MongoDB or
  SQL Server (the move is refused; export, remove, move, re-add and import).
- The `db` commands, `sql`, `backup targets` and `backup password` work with the panel
  stopped.
- Exit codes: `0` fine, `1` wrong usage (or no terminal for a confirmation), `2` SixPanel not installed, `3` panel unreachable, `4` check or action failed, `5` cancelled (a wrong or empty answer at a confirmation: nothing was done).
