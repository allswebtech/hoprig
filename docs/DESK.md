# Inbox: your customers' messages, on your own computer

Inbox (command `hoprig desk`) is an add-on of Hoprig: one inbox for WhatsApp (linked by QR code, WhatsApp Web's way, or
through Meta's official Cloud API), email, Telegram, Facebook, Instagram and other social accounts, for you and the
people of your team. It also writes and times your posts. It is **off** until you turn it on. A computer where Inbox was
never turned on has none of its libraries, no Inbox process and no Inbox token anywhere.

## Turn it on and off

In the dashboard: **Settings → Add-ons → Inbox → Turn on**. In a terminal:

```
hoprig desk on       # installs Inbox's libraries the first time, then starts Inbox
hoprig desk          # on or off, its address, each number's state, how many chats wait
hoprig desk off      # stops Inbox; its chats, numbers and settings stay on this computer
```

Turn on does, in this order:

1. The first time, it installs Inbox's outside library (Baileys, for the QR way; the API way needs none) and what it
   needs into Inbox's own folder in Hoprig's tools folder, with `npm ci --ignore-scripts` from Inbox's
   exact lock: every package at the version and hash the lock names, no install script, no secret in npm's
   environment and a throwaway home folder while it runs. Hoprig checks after the install that the folder is exactly
   the lock.
2. It makes Inbox's two folders (below) and the local key the dashboard and Inbox prove themselves with.
3. It makes a Work token named **Inbox** (Work → Tasks → Work settings → More → Another program): "Make a task" in Inbox
   writes a Work task through it. Revoke it there and Inbox makes no task until you turn it on again.
4. It starts Inbox as its own process. When the dashboard runs as a service (`hoprig service install`), Inbox is one
   too: `hoprig-desk.service` (a systemd user service) on Linux, the launchd agent `local.hoprig.desk` on macOS, so a
   restart of the dashboard never drops a WhatsApp link. Otherwise Inbox runs while the dashboard runs, and starts with
   it while it is on. On Windows Inbox always runs while the dashboard runs.
5. When the public link is on, Inbox gets a name on it: under a Custom address `pc.example.com`, the name
   `pc-desk.example.com` (one more ingress rule and one DNS record on the same tunnel); with the Temporary link, the
   second temporary address, which changes at every start and is for you alone. Without a public link Inbox answers on
   this computer only (port 7436).

Turn off stops the process and takes its service file and its name on the public link away. Nothing of its data,
keys or libraries is deleted: Turn on again needs no new link while WhatsApp keeps the linked device. (The DNS record
of a Custom name stays in Cloudflare, as for any name the tunnel had: Hoprig cannot remove DNS records.)

## In the dashboard

- **Settings → Add-ons → Inbox**: Turn on, Open Inbox, Turn off, and Inbox's address.
- **Inbox** in the menu, while Inbox is on (none while it is off): a page with Open Inbox.
- **Work → Today → Needs you**: one row while something of Inbox waits for you, in counts only: "Inbox: 3 chats wait,
  1 rule to approve", a number to link again, an account to connect again, an API token that ends within 7 days, a post
  that did not go, a post draft from a feed to look at. The row also says how many posts are scheduled.
- **Push** (Settings → Notifications): the event "Inbox: a chat waits, a link or token ends". A chat waits for a person,
  a number's link ended, an API token ends soon or ended, Tia suggests a rule. A push says which, and the number's own
  short label; never a customer's name or words.

Tia and a chat can open this **Inbox** page for you. Turning Inbox on or off stays your own press, and they never open
Inbox itself: no coding session and not your Tia reads a customer's message.

**Open Inbox** opens Inbox on its own address in a tab of its own, signed in as you by a ticket Inbox gives the
dashboard: it works once, within 60 seconds, and travels in the address's `#signin=` part, which a browser never sends to a
server. Only your own press on your own dashboard opens it: not Tia, not another computer that controls this one.

## Working through the chats

- **Done**, **Snooze** (until a time), **Star**, **Pin** and **Labels** on a chat, or on many with **Select chats**. A new
  message of the contact brings a done or snoozed chat back. Views above the list: Unread, Starred, Snoozed, Done, each
  label and each channel.
- **Saved replies** and labels are made by the owner (menu, **Labels and saved replies**); everyone uses them.
- A message you send waits 8 seconds with **Undo**. **Send later** sends it at your time; one found more than an hour
  late (the computer was off) is not sent, and a STOP from the contact ends it.
- On a keyboard: `j` `k` move, `e` done, `s` snooze, `*` star, `p` pin, `l` labels, `r` reply, `/` search, `?` shows all.

## Telegram and social accounts

**Settings → Numbers → Social accounts** connects your own accounts. Each page says which key to make there. Inbox asks
each network for news, so no public link is needed.

| Network | Messages and comments in Inbox | Posts |
| --- | --- | --- |
| Telegram (a second bot, not your team's) | private chats and groups, with files; you can reply | to a channel where the bot is an admin |
| Bluesky | mentions, replies, quotes, direct messages (text) | text and up to 4 pictures |
| Mastodon | mentions; "direct" mentions as private chats | text and media |
| YouTube | comments on your channel (the newest 50 threads) | no |
| X (paid per call) | mentions only, no direct messages | text and images, only under a monthly money limit you set |
| LinkedIn | none (LinkedIn gives your own app no inbox) | to your own profile |

## Posts

**Posts** in Inbox's menu (the owner): write one text, give each account its own wording and files, and **Approve** it to
go now or at a time. Queue, calendar and posted list; queue times with **Next free time**. Nothing goes out without your
approval, and any edit after it needs a new one. A post found more than 15 minutes late says **Missed** and asks you; a
send that may have gone out is never repeated by itself.

- Your own accounts: Telegram, Bluesky, Mastodon, X, LinkedIn, Facebook Page and Instagram, and AllsWeb Social with your
  own key there. Where the other side keeps the time (a Page post, AllsWeb Social), the post goes while this computer is off.
- **Drafts from a feed**: an RSS or Atom address (a releases feed, for one) checked daily or weekly makes drafts that wait
  for you.

## Facebook and Instagram

Inbox connects Messenger, the comments on a Facebook Page and an Instagram professional account through your own Meta
app (Inbox, Settings, Numbers, **Connect Facebook or Instagram**). It asks Meta for news (every 30 seconds while there
is some, every 5 minutes when quiet), so no callback address is needed.

You need an app at developers.facebook.com with a Page you manage, a Page access token made from a long-lived user
token (so that it does not expire), and the app secret. The permissions: `pages_show_list`, `pages_manage_metadata`,
`pages_messaging`, `pages_read_engagement`, `pages_read_user_engagement`, `pages_manage_engagement`,
`pages_manage_posts`, and for Instagram `instagram_basic`, `instagram_manage_messages`, `instagram_manage_comments`,
`instagram_content_publish`.

What Meta limits:

- Without Advanced Access (App Review and Business Verification), messages and comments of people who have no role on
  the app may not be readable or answerable. Try it with a message from such a person.
- A direct message can be answered for 24 hours after the person's last one. Only the 20 newest messages of a
  conversation can be read. Comments are read on the 25 newest posts.
- Instagram fetches the photo or video of a post from Inbox's address, so posting there needs the public link.
- A Page post with text or photos, 10 minutes to 30 days ahead, is scheduled on Meta and goes out while this computer
  is off. A video and an Instagram post are sent by this computer at their time.

## Rules

A rule that names no number ("every number") answers your WhatsApp numbers only, the QR and API ones. Email, social and
hosted accounts are answered by a rule only when the rule names them.

## Tia's help in a chat

The button with the spark by the reply box (**Ask Tia**) gives a summary of the chat with the next step, translates
their message, or writes and rewrites yours (English, Hindi, Hinglish, politer, shorter, or from what you say it should
say). She has no tools and sends nothing: what she writes goes into the reply box for you to read and send. Where a
price, a date or another fact is not in what your business wrote, she leaves a blank such as `[price]`, and Inbox does
not send the text while the blank is there. Each use is one call on Tia's provider, within her daily limit.

A chat is tagged Complaint, Payment, Order, Booking, Price or Help by words in the customer's messages, with no model.
Voice notes of direct chats are written down on this computer when the Speech to text tool is added (Hoprig's Tools
page; it needs ffmpeg). The audio does not leave the computer.

## Email

Inbox also takes email accounts, over IMAP and SMTP with an **app password** from your mail provider. **Email** in Inbox's
menu (or **Add email** under Settings, Numbers) asks for the address and that password; the server names are filled in
for the usual providers. The mail libraries are installed only when the first account is added, from their own exact lock
(`src/desk/mail/deps/`, `npm ci --ignore-scripts`); the dashboard must be running then.

- The first look brings the last 30 days (at most 100 mails per folder) as history; **Get older mails** brings earlier ones.
  New mail is looked for about once a minute, less often while nothing comes.
- One chat is one correspondent. A mail's formatted view is rewritten on this computer (no script, style or picture from
  outside) and shown in a sandboxed frame. Files stay on the server until you tap one, and are downloaded, never shown.
- Write a new mail with Cc, Bcc, one file of up to 25 MB, drafts, **Send later**, and 10 seconds to undo. A mail that
  waits goes when Inbox runs at that time or next.
- **Aliases** are your other addresses of the account: a reply goes from the one the sender wrote to. **Block** an
  address or a whole `@domain`: its mail is no longer brought in.
- A rule never answers a list, a newsletter, a no-reply address or a mail older than a day, and one address once a day.
- The app password is in the account's key folder, never in the store; a backup carries it inside the seal.

## Follow-ups, campaigns and the Overview

- **Follow up if no answer** (in a chat's menu): you write the text and the hours. It goes only if the contact has not
  written by then, never in quiet hours (21:00 to 09:00 unless you change them), and only inside the reply window.
- **Follow up by itself** (Follow-ups page, the owner, off until switched on): one text you save, for every chat of the
  numbers you pick where your answer got nothing back. Saving approves exactly that text.
- **Campaigns** (WhatsApp API numbers only): an approved template to people who agreed. Consent is recorded per person
  with how they agreed (in the chat's menu, or with a CSV import of phone, name, proof). Segments filter by stage, label
  and recency. A campaign has a daily limit, a send window, a test send and Pause; editing it makes it a draft again.
  STOP ends consent. Meta charges for each template message.
- **A first message on a QR number** is off until the owner switches it on. Then a person may start one chat at a time,
  09:00 to 21:00, at most the daily number of new people (5 unless changed). No rule or campaign can. WhatsApp may block
  a number that writes to people first.
- **Overview** (the owner): who wrote, who was answered, stages, sources, who waits, the usual first reply time and
  what Tia's calls cost, over 30 days.

## Hosted social inbox (Zernio)

For networks with no way of their own here, Inbox can read and answer direct messages and comments through
[Zernio](https://zernio.com), a paid service of another company, with your own API key (Settings, Numbers, Hosted social
inbox). Your messages pass through its servers. Inbox asks it every 1 to 5 minutes (comments every 5), so no public
link is needed, and takes only what arrived after you connected. A file you send this way is at most 4 MB.

## The commands

| Command | What it does |
| --- | --- |
| `hoprig desk` | on or off, its address, each number with its state, how many chats wait and rules wait for you |
| `hoprig desk on`, `hoprig desk off` | Turn on and Turn off, as above |
| `hoprig desk link [--phone <number>]` | link a WhatsApp number from a terminal: its QR code drawn there, or with `--phone` (the number with its country code) an 8-character code you type on the phone |
| `hoprig desk unlink <number>` | log that number out on WhatsApp and delete its keys |
| `hoprig desk export [--contact <id>]` | one JSON file of everything in Inbox, or of one contact, written to the folder you are in (only you can read it) |
| `hoprig desk api-check [off]` | for a check of your own only: allow Connect the WhatsApp API while Inbox has the temporary address (below); `off` ends it |

Each of them refuses inside a coding tool's shell: what a session types never turns Inbox on or reads your customers'
chats. `hoprig desk serve` is what Hoprig starts for Inbox's process; you do not type it.

**The WhatsApp API needs the Custom public link.** Meta's callback address is set once in your Meta app, and the
temporary address changes at every start, so Meta's messages would then go nowhere. With only the Temporary link,
Connect the WhatsApp API says so and stops. To try the API way once, for yourself, run `hoprig desk api-check` in a
terminal of your own: Inbox then allows it on the temporary address it has now. The allowance is never on a page, a
member of your team cannot connect a number either way, and it ends by itself when Inbox starts again or that address
changes, or with `hoprig desk api-check off`. A number connected that way says that Meta's messages stop when the
address changes, that real use needs the Custom public link, and that once it is set you paste the number's new
callback address (Settings, Numbers, Callback address) into Meta again. A number connected on the Custom link says,
while Inbox has no Custom link, that Meta's messages stop until it is back.

## Where Inbox keeps things

| Folder | What it holds |
| --- | --- |
| `desk` in Hoprig's settings folder | each QR number's WhatsApp link, each API number's token and app secret, each other account's key file, the local key, the sign-ins of your people's devices |
| `desk` in Hoprig's state folder | the store (`desk.sqlite`: chats, contacts, rules, the audit), media, Inbox's log, its local socket |
| `desk` in Hoprig's tools folder | Inbox's libraries, from its lock: no key, no customer data |

Both Inbox folders are key folders (`SECURITY.md`): no session's tools read them, in any mode. They are readable only
by you (mode 700, files 600). `config.json` holds only `desk: { on, port }`; everything else of Inbox is in its store.

## How the dashboard and Inbox talk

Inbox's process runs under Node's permission model: it reads only Hoprig's install folder, its libraries and its two
folders, writes only in its two folders, and may start no other program. It is started with an environment of a few
names only (where Hoprig's folders are, the dashboard's local address, Inbox's port, the language): no provider key,
no token. So Tia's calls for Inbox are made by the dashboard, not by Inbox.

The two talk on this computer only, each way with the local key, compared in constant time; a request a browser sent
(one with an `Origin` or `Sec-Fetch` header) is refused, and so is any cookie. The dashboard calls Inbox on Inbox's local
socket (a named pipe on Windows), which the public link never points at. Inbox calls the dashboard's `/api/desk/*`:

| Route | What the dashboard does |
| --- | --- |
| `POST /api/desk/tia` | Tia's call for a draft or a pick: no tools, her own provider and daily limit; the chat fenced as data |
| `POST /api/desk/tell` | tells a person of your team on his linked Telegram chat, in fixed words of one of two kinds ("A chat in Inbox is given to you", his sign-in link), with a link on Inbox's own address and nothing else; at most 30 a person an hour |
| `POST /api/desk/push` | a push to you, words by kind only |
| `POST /api/desk/task` | a Work task through Inbox's Work token; the customer's words in its note are marked as his, as data, never an instruction |
| `GET /api/desk/people` | your team's people: names, and whether each has a linked chat (never the chat itself) |
| `GET /api/desk/address` | Inbox's own public address |

## Backup and move

Hoprig's backup (`docs/BACKUP.md`) carries Inbox as the group **Inbox**, all inside the seal: the store, as a copy
SQLite makes while Inbox runs (asked of the running Inbox; made by the dashboard when Inbox does not run), its media
(posts' files too) and the key file of each API number and of each other account (email, Telegram, social, posting).
**Never** in a backup: a QR number's WhatsApp link (a second computer on one number would fight the first and break its
keys), the local key, and the sign-ins of your people's devices.

A restore stops a running Inbox before its files are swapped, puts the store back whole (the write-ahead files of the
one it replaces go with it) and starts Inbox again; every QR number then says **Link WhatsApp again**, which takes the
number's own phone only (another phone is logged out at once and nothing of it is kept: link that one as a new
number). People sign in again with a new link. A move to another computer (`docs/MOVE.md`) does not carry Inbox: make
a backup there and restore it on the new computer.
