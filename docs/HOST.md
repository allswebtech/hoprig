# Hosting panels

`hoprig host` links this computer to a hosting panel and shows what is on it. cPanel comes first: a cPanel account
(the panel a site owner signs in to, port 2083) or a WHM server (the panel of the server's owner or a reseller, port
2087). It looks, and it makes the changes below, each one only after your yes on a card.

## Link a panel

```
hoprig host link example.com
```

Hoprig finds out what answers at that address (cPanel, WHM or neither) without sending any key. Then it asks for the
user name and a token, on your own terminal:

- **Paste a token** you made in cPanel » Security » Manage API Tokens (WHM » Development » Manage API Tokens). A
  read-only one with an end date is enough to look, and the safest.
- **Or press Enter** (cPanel only) and type the account's password once. Hoprig uses it for one call that makes a
  read-only token ending in 90 days, and keeps no password. With two-factor sign-in on, a password alone is refused:
  paste a token instead.

The token is kept in Hoprig's key folder (`host/` in its settings folder, its file readable by your user only). It
is never shown again or written to a log, and Hoprig never puts it in what a session sees. Linking asks nothing in a
shell that a coding tool started: run it in your own terminal. A script can hand the token on the input (`--user` is
then needed).

**The certificate.** Hoprig talks to a panel over HTTPS only and checks its certificate before it sends anything. Many
panels use cPanel's own self-signed certificate, or one made for the server's name and not for the address you typed.
Then the link stops, sends nothing, and shows the certificate's SHA-256 fingerprint. When it is the one your browser
shows for that address, link again with `--pin <fingerprint>`: from then on only that certificate is accepted, and a
changed one stops every call until you link again.

## Look

```
hoprig host list
hoprig host look example-com
hoprig host look example-com shop.example.com
```

`look` shows a cPanel account's domains, disk, bandwidth this month, databases, e-mail accounts, SSL certificates and
AutoSSL problems, PHP versions, cron jobs, backups in the home folder and web apps. A row that cannot be read says
why, and the rest is still shown. For a WHM link it shows the server and its accounts; name one account (its user
name or main domain) to look inside it. `--json` gives the same as data.

`hoprig host probe <address>` says what answers there and whether its certificate is trusted, without a key.
`hoprig host unlink <name>` removes the link and its token from this computer; the token itself stays valid on the
panel until it ends or you revoke it there.

## Changes

Every change is asked for in words, by Tia or by a coding session that has Hoprig's tools (`hoprig mcp`), and shows
ONE card on your signed-in page: what will change, on which panel and account. A change that cannot be taken back
says so in red words: removing a cron job, a new password for a database user, removing a test account, and a deploy
without a backup first. Nothing is sent to the panel before you press Confirm, and the card runs once, for exactly
the values it shows. Changing needs a token that may change (`hoprig host link <address> --can-change` makes one from the
password); with a read-only token every change is refused before anything is sent.

| Act | What it does |
|---|---|
| `host.subdomain`, `host.addon` | a new subdomain, or another domain on the account, with its folder |
| `host.docroot`, `host.php` | the folder a domain is served from, its PHP version (only an installed one) |
| `host.autossl` | AutoSSL now, for every domain of the account |
| `host.database`, `host.db-reset` | a MySQL database and its user with every right on it; a new password for a user |
| `host.cron-add`, `host.cron-remove` | a cron job added; one removed (only a line the crontab has) |
| `host.backup` | a full backup of the account into its home folder |
| `host.git-repo`, `host.deploy` | a repository of cPanel's Git Version Control; a deploy: a full backup first, then pull and deploy by the repository's `.cpanel.yml` |
| `host.test-account`, `host.test-account-remove` | WHM: a test account, and its removal (only an account Hoprig made) |

A password Hoprig makes (a database user's, a test account's) is sent once to the panel, in the body of the request,
never in an address, and kept in the key folder beside the link's token (`<link>.db-<user>.env`). It is never shown,
logged or given to a session: the change's done line names that file, and you open it in your own terminal to put the
password into the site's settings. `hoprig host unlink` leaves these files, because the passwords stay valid on the panel.

**The journal.** Every change has an entry, written before each part begins: the parts (a deploy: the backup, then
the deploy), the outcome, and one line that says how to go back (the backup's file and the commit deployed before; the
cron line to add again; the folder or PHP version before). A deploy waits for its backup to show in the account's
list of backups and deploys nothing when it does not come. A change cut off by a restart of the dashboard shows as
cut: look at the panel before you run it again.

## Where the operations come from

The calls are made from cPanel's own OpenAPI files (UAPI and WHM API 1, version 11.140), by `tools/host-ops.mjs`.
Only the operations named there are kept, in `src/host/ops/`; a look uses only the ones the files mark as read-only,
and a change only the ones they mark as a change. Cron jobs are the one exception: UAPI has no cron functions, so they
are read and changed through cPanel API 2, whose parameters are taken from its usual ones and not from a spec.
