# Connectors

A connector lets your coding tool use something outside the project: your code host, a database, a browser, an
error tracker. The coding tools call it an MCP server; this page and the dashboard say connector. Each one adds its
tools to what the coding tool can call, so keep the ones you use.

## The page

**More → Connectors** (on a phone under **More**, after Skills). Pick a project under **Connectors for:**, or
**Every project**. The page has two parts:

- **Added**: every connector the coding tool can use here, in groups: **Needs you**, **New**, **For this project**,
  **For every project**, **Off here** and **Hoprig's own** (the last two folded). **New** holds one seen for the
  first time, with nothing to press yet. Each row says what it is ("A program on this computer" or the address's host), its tools and their cost, and where it came from when it is not Hoprig's own
  list: "Added in Claude Code", "From this project's file .mcp.json", "OpenCode's own", or "Claude Code brought this
  one itself (a plugin or your Claude account)". At its end its state: **Works**, **Needs a sign-in**, **Needs its
  key**, **Failed**, **Not tested yet**, **Off here**, **Waiting for your yes** or **New**. The number beside
  Connectors in the menu counts the rows under **Needs you**.
- **Suggested**: what fits the project, with why ("package.json has …"), what is useful in every project, **Yours**
  (your own list) and **Well known**. **Search the public registry** asks registry.modelcontextprotocol.io, and only
  when you press it.

A row opens the connector's sheet: what it **Runs** (the command, or the address with its query hidden), its
**Source**, **For**, what it **Brings**, what it **Can reach**, its **Key**, when it was **Added** and its **Last
error**. Its buttons: **Test**, **Sign in** or **Sign out**, **Add its key** or **Replace its key**, **Turn off for
this project** (or **Turn on for this project**), **Copy to another computer**, **Copy its config** (without its key), **Remove**, and for one the
coding tool holds itself **Move to Hoprig**. Opened from a chat's Connectors row, the sheet also offers **Turn off in
this chat**.

## Adding one: the review card

**Add connector** offers a search, up to five that fit the project, and three ways of your own: **From an
address**, **From a command** (started directly, not through a shell: no pipes, no &&) and **Paste a config** (the
part of another tool's config that names the connector; the pasted text is cleared at once and never kept).

Whatever the source, one card comes first: "Add <name>?". It says **What it does**, then **What will run** or **What
is called**:

- A program: "It runs as you, with what the coding tool can read. It starts with every chat that uses it and can do
  what you can: read files, use the network, start programs." A program from npm with an exact version is kept at that version; one
  without says "This command takes the newest version at every start, so what runs can change without you seeing
  it."
- An address: "Your coding tool sends this service what a task needs. It runs on someone else's computers and cannot
  read this computer by itself." An address that is plain http and not this computer says it is not encrypted.

Then **What it needs** (a key in a password field, a sign-in, or nothing), **For** (every project or only the
picked one) and **Name** (a-z, 0-9 and hyphens, 32 at most: it is part of every tool's name). Nothing runs before
**Add**, and nothing starts by itself after it: the sheet opens with **Test**.

A key is typed into a password field, sent once and cleared from the field; it is never in the page's address, in
what the page keeps, or in a copied config. A program connector runs with your coding tool's own environment, the
provider's key among it. The coding tool that uses a connector can read its key too: give a key only the rights it
needs.

## A hosting panel: put the project live

Three panels are in Hoprig's list, each for one project only and never one for every project:

- **SixPanel** (made by the authors of Hoprig; any other panel with a connector works too). It fits a project with a
  `sixpanel.json`. Its **Link with a code** asks for the line of your panel's **Connect Hoprig** card (SixPanel
  1.6.0 or newer): the panel's address and a one-time code that works once, for 10 minutes. The card shows the address it
  calls and "The code you pasted. At Add, Hoprig gives it to your panel once and gets the panel's key back, kept on
  this computer in a file only you can read. The key never reaches a chat." Hoprig gives the code to the panel at
  **Add** (a POST to `<panel>/mcp/pair`), never before; a wrong or old code adds nothing. A week before the key ends
  its row is under **Needs you** as **Needs a new code**: make a new code on the panel and press **Link again** on
  the connector's sheet (it takes only a line of the same panel).
- **Plesk**, through the WebPros Dashboard (`https://mcp.webpros.com/api/mcp`, with an MCP key made there; a key
  for one subscription reaches less than one for the whole server).
- **Hostinger** (`https://mcp.hostinger.com`, a sign-in through a browser).

An entry of your own list can name a panel on your own server the same way: `"host": "yours"` and a `"path"`
instead of a `"url"`; its **Review** then asks for the panel's address (https only).

With SixPanel on for a project, the project's page shows **Hosting**: the panel, the project's site there, whether
it is **Live**, a **Staging copy** or **Not live yet**, and its last deploy (Hoprig asks the panel once a minute at
most, while the page is open). A project without a panel shows nothing. A chat in that project gets the steps to put
it live: a new site is deployed; a live site is changed only on a staging copy, checked there, and moved to
production when you approve it on the panel (the panel pushes the copy's branch and the merge, so it needs write
access to the repository, which you give on the site's Deploys page there); a private repository on GitHub gets the
panel's deploy key with your own `gh`, read-only, after a question that names the repository.

## Posting to social networks

Three posting services are in Hoprig's list, each for one project only and found only by a search (type "post"):
no project's list shows them by itself.

- **AllsWeb Social** (`https://www.allsweb.com/api/social/mcp`, a sign-in that asks only for posting), made by the
  authors of Hoprig, and optional: Zernio or Buffer post the same way with your own account there.
- **Zernio** (`https://mcp.zernio.com/v2/mcp`, with an API key of your own Zernio account).
- **Buffer** (`https://mcp.buffer.com/mcp`, a sign-in through a browser; it reaches every organization and channel
  of the Buffer account).

You link Zernio and Buffer with your own account there; they have nothing to do with AllsWeb. More than one account
of a service can be added, each under its own name (one for each brand or client): a row added once keeps **Add
another**, and from the second account on the card proposes the next name (`zernio-2`) and says "Zernio's terms do
not allow using more accounts to get around a plan limit: link another one for a separate brand or client." Each
account keeps its own key or sign-in.

The `posts` skill ([SKILLS.md](SKILLS.md)) is the method: the coding tool's own model writes the draft from a file,
a feed or a release note, one card shows the text per network and the time before anything goes out, and the time is
given to the service, which publishes then: Hoprig runs no scheduler.

Nothing goes out without your card. Every call of one of these three services is held as your card, but the reads the
catalog names for each (`reads` in its entry: the accounts, the posts, their numbers and status, the documentation),
in every permission mode, with Hands-off on or off and in Allow everything too. So a post, a schedule, an edit, a
retry, a delete, a message, an upload, a feedback note to the vendor, and a tool the vendor adds later are all held.
The card shows the call's input whole: the text, the accounts and the time. **Yes** sends it once; **No** does not.
This holds for every account of the service, under whatever name you linked it: a tool with the name of one of the
services' other tools (`sends` in its entry) is held on any server, a project's own `.mcp.json` and Claude Code's own
config included. A session you start with your own `--settings` gets the hold in a copy of them; settings Hoprig cannot
read get none of its connectors. Allow everything never answers the skill's `Publish` question by itself.

## A project's own file waits for your yes

A project can bring connectors of its own in a file `.mcp.json`, for example in a repository you cloned. Such an
entry starts a program or calls an address, so it never runs before you said yes to exactly that entry. Until then
the page shows it as **Waiting for your yes**, with what it would run or call, and every chat and terminal session
Hoprig starts in that folder starts without it. A chat there says it once, quietly: "This folder brings 1 connector
that waits for your yes:" with a link to **Connectors**. After your yes, the next start of a chat in that folder has
it; a chat that is answering gets it when its reply ends. **Review** on its sheet shows its card with what it would
run or call, and **Allow** gives your yes for exactly that; **Take your yes back** undoes it. When the file changes that
entry, it waits for your yes again. A file in a parent folder counts too, as Claude Code reads those. A folder without
such a file starts as before. An entry you approved in your own Claude Code settings is not asked again; a yes written
in the project's own `.claude` files came with the repository and does not count.

## Sign in through a browser

**Sign in** shows the steps: open the sign-in page ("It opens <host>: check that this is the service you expect."),
sign in there and allow access; your browser then goes to an address that starts with `http://localhost`. On a phone
or away from the server that page does not load: that is expected. Copy the whole address from the browser's
address bar and paste it under **The address your browser ended on**, then **Finish**. A pasted address that does not
start with `http://localhost` and hold `code=` is refused on the page. Claude Code keeps the sign-in in its own store,
in the Claude Code folder of the provider the project's chats use, so every later chat on that folder is signed in
too, and the sheet then offers **Sign out**. A provider with a Claude Code folder of its own keeps its own sign-ins:
pick the project to sign in for its chats; a chat on another such provider is not signed in by it. Its **Test** asks Claude Code itself:
"Signed in through Claude Code: Hoprig asked Claude Code, so its tools are known by name and their size is not."

| Case | How it signs in |
|---|---|
| Claude Code, a connector of Hoprig's list | link and paste |
| a connector Claude Code holds itself | no button: "Claude Code holds this one itself: sign in with `claude mcp login <name> --no-browser` in a terminal session, or move it to Hoprig and sign in here." |
| OpenCode | not in this version: "Sign in for OpenCode in a terminal session: `opencode mcp auth <name>`." |

## What it costs

The line above the list says, for the picked project, how many connectors are on, their tools and about how many
tokens they take, for example: "In acme: 4 connectors, 31 tools, about 5,200 tokens when their tools are used; Claude Code loads
them when a task needs them." With the real Claude Code 2.1.333 the first request of a chat only names a connector's
tools; a tool's whole definition is loaded when a task needs it and stays in the requests after. "About" is an
estimate from the tool list; a chat's own context report adds "Measured in your last chat here: …".

The Playwright connector starts Chrome's headless shell only where it runs headless anyway (Linux without a display,
its own rule), Playwright MCP finds no Google Chrome of its own (`/opt/google/chrome/chrome`, the browser it starts by
default) and Hoprig's browser finder picks the shell. There a chat's run file adds `--executable-path
<the shell>`, a config file with full Chrome's first window (viewport 780x493, screen 800x600), an init page that lets
each empty tab draw one frame before the first look (it waits at most a second, never fails a tab and leaves a tab that
is already on a page, such as a popup, alone), and on a Linux that restricts user namespaces the variable for Chrome's
sandbox helper, so the sandbox stays on. Measured with Playwright MCP 0.0.86 on Linux against full Chrome: the shell
downloads a PDF that full Chrome opens in its viewer (and an `<embed>` of one stays empty); a popup opened with a size
gets an inner size of 500x600 and a screen of 500x600 where full Chrome gives 500x565 and 800x600; the first page's console
has no `/favicon.ico` 404; `window.outerHeight` of the first window is 493 instead of 580; `navigator.languages` is
`en-US` only. That is why a computer with Google Chrome installed keeps it. On a desktop (a Linux display, macOS,
Windows) it opens its Chrome window as before, and where Google Chrome is installed or no shell is found it starts
as before. A connector that names its browser, its window or its first page itself (`--browser`, `--executable-path`,
`--cdp-endpoint`, `--extension`, `--config`, `--headless`, `--viewport-size`, `--device`, `--mobile`, `--init-page`,
or Playwright's variable for one of them, in the connector's variables or in the dashboard's environment) is left as
it is.

## What does not work this way

- A `claude` started outside Hoprig does not get Hoprig's connectors.
- OpenCode does not get Hoprig's connectors in this version.
- A project's file `.mcp.json` belongs to the project: Hoprig never writes it. Remove an entry there; on the page
  you can take your yes back.
- An argument of a connector's command is one line. **Add** refuses one with a line break or a zero byte and says
  which argument it is by its position, never its value (it can hold a key). A variable the card shows ("With
  PATH=…") that Hoprig's list does not keep is refused the same way, by its name: one with a line break or a zero
  byte, one longer than 32767 characters (Windows' own limit for a variable), or a 17th.
- On Windows a `.cmd` or `.bat` file such as `npx` only runs through cmd.exe, which ends a command at a line break and
  has no escape that keeps one. Hoprig hands such a connector, one of Hoprig's list or a project's `.mcp.json` entry
  you allowed in Hoprig, to Claude Code as the Node Hoprig runs on, with Hoprig's launcher
  (`src/connectors/cmdlaunch.mjs` of the installed Hoprig) and then the command and its arguments as plain words. The
  launcher finds the file as Claude Code would (in the chat's folder first, then on PATH; a full path may be written
  with `/` or `\`) and starts it through cmd.exe with Hoprig's own escaping, whichever escaping the Claude Code
  version has for cmd.exe. Through npm's own `.cmd` files (`npx`, `npm`) and the ones npm makes for a package, which
  hand their arguments on with `%*`, double quotes, backslashes and characters such as `&`, `%` or `^` arrive exactly.
  A `.cmd` or `.bat` written by hand that reads its own parameters (`%1`, `%~1`) gets them escaped once, as Claude
  Code's own start does, so `"%~1"` is the word itself; what such a file does with a double quote in a parameter is
  its own. **Test** starts a `.cmd` with the same escaping. Such
  an entry of a project's file is not started when an argument holds a line break. The program's input, output and
  exit code are its own; when its input closes it has half a second to end by itself, then it and what it started are
  ended: the processes that started after it, never an older one that names the same process number as its parent. A
  connector that is an `.exe` is handed on as it is. A connector Claude Code starts from its own settings (one added
  in Claude Code itself, or a project's entry approved there) keeps Claude Code's own escaping.
