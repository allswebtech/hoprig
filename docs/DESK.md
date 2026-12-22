# Desk: a WhatsApp inbox on your own computer

Desk is an add-on of Hoprig: one inbox for WhatsApp, linked by QR code (WhatsApp Web's way) or through Meta's official
WhatsApp Cloud API, for you and the people of your team. It is **off** until you turn it on. A computer where Desk was
never turned on has none of its libraries, no Desk process and no Desk token anywhere.

## Turn it on and off

In the dashboard: **Settings → Add-ons → Desk → Turn on**. In a terminal:

```
hoprig desk on       # installs Desk's libraries the first time, then starts Desk
hoprig desk          # on or off, its address, each number's state, how many chats wait
hoprig desk off      # stops Desk; its chats, numbers and settings stay on this computer
```

Turn on does, in this order:

1. The first time, it installs Desk's outside library (Baileys, for the QR way; the API way needs none) and what it
   needs into Desk's own folder in Hoprig's tools folder, with `npm ci --ignore-scripts` from Desk's
   exact lock: every package at the version and hash the lock names, no install script, no secret in npm's
   environment and a throwaway home folder while it runs. Hoprig checks after the install that the folder is exactly
   the lock.
2. It makes Desk's two folders (below) and the local key the dashboard and Desk prove themselves with.
3. It makes a Work token named **Desk** (Work → Tasks → Work settings → More → Another program): "Make a task" in Desk
   writes a Work task through it. Revoke it there and Desk makes no task until you turn it on again.
4. It starts Desk as its own process. When the dashboard runs as a service (`hoprig service install`), Desk is one
   too: `hoprig-desk.service` (a systemd user service) on Linux, the launchd agent `local.hoprig.desk` on macOS, so a
   restart of the dashboard never drops a WhatsApp link. Otherwise Desk runs while the dashboard runs, and starts with
   it while it is on. On Windows Desk always runs while the dashboard runs.
5. When the public link is on, Desk gets a name on it: under a Custom address `pc.example.com`, the name
   `pc-desk.example.com` (one more ingress rule and one DNS record on the same tunnel); with the Temporary link, the
   second temporary address, which changes at every start and is for you alone. Without a public link Desk answers on
   this computer only (port 7436).

Turn off stops the process and takes its service file and its name on the public link away. Nothing of its data,
keys or libraries is deleted: Turn on again needs no new link while WhatsApp keeps the linked device. (The DNS record
of a Custom name stays in Cloudflare, as for any name the tunnel had: Hoprig cannot remove DNS records.)

## In the dashboard

- **Settings → Add-ons → Desk**: Turn on, Open Desk, Turn off, and Desk's address.
- **Desk** in the menu, while Desk is on (none while it is off): a page with Open Desk.
- **Work → Today → Needs you**: one row while something of Desk waits for you, in counts only: "Desk: 3 chats wait,
  1 rule to approve", a number to link again, an API token that ends within 7 days.
- **Push** (Settings → Notifications): the event "Desk: a chat waits, a link or token ends". A chat waits for a person,
  a number's link ended, an API token ends soon or ended, Tia suggests a rule. A push says which, and the number's own
  short label; never a customer's name or words.

**Open Desk** opens Desk on its own address in a tab of its own, signed in as you by a ticket Desk gives the
dashboard: it works once, within 60 seconds, and travels in the address's `#signin=` part, which a browser never sends to a
server. Only your own press on your own dashboard opens it: not Tia, not another computer that controls this one.

## The commands

| Command | What it does |
| --- | --- |
| `hoprig desk` | on or off, its address, each number with its state, how many chats wait and rules wait for you |
| `hoprig desk on`, `hoprig desk off` | Turn on and Turn off, as above |
| `hoprig desk link [--phone <number>]` | link a WhatsApp number from a terminal: its QR code drawn there, or with `--phone` (the number with its country code) an 8-character code you type on the phone |
| `hoprig desk unlink <number>` | log that number out on WhatsApp and delete its keys |
| `hoprig desk export [--contact <id>]` | one JSON file of everything in Desk, or of one contact, written to the folder you are in (only you can read it) |
| `hoprig desk api-check [off]` | for a check of your own only: allow Connect the WhatsApp API while Desk has the temporary address (below); `off` ends it |

Each of them refuses inside a coding tool's shell: what a session types never turns Desk on or reads your customers'
chats. `hoprig desk serve` is what Hoprig starts for Desk's process; you do not type it.

**The WhatsApp API needs the Custom public link.** Meta's callback address is set once in your Meta app, and the
temporary address changes at every start, so Meta's messages would then go nowhere. With only the Temporary link,
Connect the WhatsApp API says so and stops. To try the API way once, for yourself, run `hoprig desk api-check` in a
terminal of your own: Desk then allows it on the temporary address it has now. The allowance is never on a page, a
member of your team cannot connect a number either way, and it ends by itself when Desk starts again or that address
changes, or with `hoprig desk api-check off`. A number connected that way says that Meta's messages stop when the
address changes, that real use needs the Custom public link, and that once it is set you paste the number's new
callback address (Settings, Numbers, Callback address) into Meta again. A number connected on the Custom link says,
while Desk has no Custom link, that Meta's messages stop until it is back.

## Where Desk keeps things

| Folder | What it holds |
| --- | --- |
| `desk` in Hoprig's settings folder | each QR number's WhatsApp link, each API number's token and app secret, the local key, the sign-ins of your people's devices |
| `desk` in Hoprig's state folder | the store (`desk.sqlite`: chats, contacts, rules, the audit), media, Desk's log, its local socket |
| `desk` in Hoprig's tools folder | Desk's libraries, from its lock: no key, no customer data |

Both Desk folders are key folders (`SECURITY.md`): no session's tools read them, in any mode. They are readable only
by you (mode 700, files 600). `config.json` holds only `desk: { on, port }`; everything else of Desk is in its store.

## How the dashboard and Desk talk

Desk's process runs under Node's permission model: it reads only Hoprig's install folder, its libraries and its two
folders, writes only in its two folders, and may start no other program. It is started with an environment of a few
names only (where Hoprig's folders are, the dashboard's local address, Desk's port, the language): no provider key,
no token. So Tia's calls for Desk are made by the dashboard, not by Desk.

The two talk on this computer only, each way with the local key, compared in constant time; a request a browser sent
(one with an `Origin` or `Sec-Fetch` header) is refused, and so is any cookie. The dashboard calls Desk on Desk's local
socket (a named pipe on Windows), which the public link never points at. Desk calls the dashboard's `/api/desk/*`:

| Route | What the dashboard does |
| --- | --- |
| `POST /api/desk/tia` | Tia's call for a draft or a pick: no tools, her own provider and daily limit; the chat fenced as data |
| `POST /api/desk/tell` | tells a person of your team on his linked Telegram chat, in fixed words of one of two kinds ("A chat in Desk is given to you", his sign-in link), with a link on Desk's own address and nothing else; at most 30 a person an hour |
| `POST /api/desk/push` | a push to you, words by kind only |
| `POST /api/desk/task` | a Work task through Desk's Work token; the customer's words in its note are marked as his, as data, never an instruction |
| `GET /api/desk/people` | your team's people: names, and whether each has a linked chat (never the chat itself) |
| `GET /api/desk/address` | Desk's own public address |

## Backup and move

Hoprig's backup (`docs/BACKUP.md`) carries Desk as the group **Desk**, all inside the seal: the store, as a copy
SQLite makes while Desk runs (asked of the running Desk; made by the dashboard when Desk does not run), its media and
each API number's key file. **Never** in a backup: a QR number's WhatsApp link (a second computer on one number
would fight the first and break its keys), the local key, and the sign-ins of your people's devices.

A restore stops a running Desk before its files are swapped, puts the store back whole (the write-ahead files of the
one it replaces go with it) and starts Desk again; every QR number then says **Link WhatsApp again**, which takes the
number's own phone only (another phone is logged out at once and nothing of it is kept: link that one as a new
number). People sign in again with a new link. A move to another computer (`docs/MOVE.md`) does not carry Desk: make
a backup there and restore it on the new computer.
