# Providers: how a stop is named

When a provider stops the coding tool's work, Hoprig names how, from what Claude Code itself wrote, and shows it on
the Operator page with the one step that recovers (see `docs/OPERATOR.md`). The names come from one closed table in
`src/providers/table.mjs`. Only Claude Code's records are read; OpenCode's are not.

## Where the providers are in the dashboard

**Providers** (in the menu) answers who can work now: a line that counts the accounts that can work, are at a limit or
need a sign-in, **Refresh** (where there is a subscription) to read the limits again (it asks each subscription one small question through Claude Code itself, a very small part of its limit; Hoprig sends no request of its own with a subscription sign-in), then the rows in those groups (each with its state, its two limits and,
where it applies, one button: **Sign in** or **Sign in with another account**), **Add provider** at the top, a row for
**TRouteAI** and, under the rows, **When a provider reaches its limit**: the two choices, **Stop and ask me** and
**Carry on with the next provider** and, once that is chosen, how it works, **Hoprig chooses** or **My order** (each says in one line what it does), the order of the providers and, under **Advanced**, the rest.
A second provider of the same kind gets its number in the name it shows (Claude API 2), as its short name does (claude-api2), so two rows never read alike. A press on a row opens it; its page has **Remove** under **Advanced**. The toast after **Remove** has **Undo** for a few seconds: it puts the provider back as it was, with its key, its name and its place in Auto mode's order. A provider of another computer's shared gateway has no Undo: its key there is given up at once. **TRouteAI** opens its own page
(`#/providers/trouteai`): is it running, open it, its accounts and combos, its public address, and everything to manage it.
Adding an account from a list, Open TRouteAI signed in and the public address need TRouteAI 1.0.13 or newer: with an older copy the page says so, with **Update** beside it.

![Providers, when a provider reaches its limit: Stop and ask me or Carry on with the next provider, and the order of providers](screenshots/auto-mode-desktop-light.webp)

![TRouteAI's own page on a computer where it is not set up yet: one button, Set up TRouteAI](screenshots/gateway-desktop-light.webp)

## What Claude Code writes

Read from Claude Code 2.1.328 against a gateway stand-in:

- The **StopFailure** hook event: `error` (one word, such as `rate_limit` or `unknown`) and `last_assistant_message`
  (the line the tool shows). When an agent inside a session stops this way, the same event carries `agent_id` and
  `agent_type`; the session itself goes on.
- The **transcript** line of the error: `isApiErrorMessage`, `apiErrorStatus` (the HTTP status), `apiErrorType`, the
  message's `stop_reason` and its text. An agent's lines are in the session's `subagents` folder.

## The table

Only the tool's own fields name a stop: the error word, the status, the type, a `refusal` stop reason. The words of
the line only tell apart stops those fields leave alike (a 400 that is an unknown model name, a picture, or the
provider's own refusal). A line with none of those fields is no stop at all: a failed test, a command that exits
with an error or the model writing "timed out" makes no item.

| Name | What the tool wrote (samples) | The step |
|---|---|---|
| a usage limit | `rate_limit`, 429 `rate_limit_error`: "Request rejected (429) · This request would exceed your account's rate limit."; `billing_error` | Continue on the next provider, or wait for the reset |
| the sign-in is gone | `authentication_failed`, 401 `authentication_error`: "Invalid API key · Fix external API key"; a 403 | Sign in on the Providers page. In front of TRouteAI, a chat or terminal session writes only "Not logged in · Please run /login", which does not say whose key was refused: the item then says TRouteAI refused it and opens its page, where **Test** on each account tells which |
| the gateway's account for the provider was refused | `authentication_failed`, 401 from a gateway whose own account for the provider was refused: "The Anthropic API key account connected in this gateway was refused by the provider (401: …). Connect that account again in the gateway's dashboard; the key you use for the gateway is fine." (TRouteAI 1.1.5), or "All 1 connection(s) authentication expired — please reconnect in the dashboard" (1.1.4) | Connect that account again in the gateway: **Open TRouteAI** for the one Hoprig sets up, else its own dashboard; Hoprig's key for the gateway is fine |
| the endpoint refuses this model name | `model_not_found`, 404 `not_found_error`: "There's an issue with the selected model (relay-small)…"; `unknown`, 400: "Ambiguous model 'relay-large': it matches more than one model of this gateway"; 404 from TRouteAI: "Model not found: no combo or account serves 'relay-small'…", or for a name with no provider in it "Unable to determine provider for model 'relay-small'…" (also as a 400); an upstream's "Invalid model" | Open the session; the mend is a combo of that name at the gateway, or a model the endpoint lists |
| the model does not take this kind of input | `unknown`, 400: "Image input is not supported for model relay-large"; 400 from TRouteAI: "No model in combo relay-large accepts images, and this request has images (…)" | Open the session |
| the provider refused the request | `invalid_request` with stop reason `refusal`: "… can't help with this. Start a new session to continue." or "…'s safeguards flagged this message" | Open the session; nothing is sent again or elsewhere |
| the endpoint did not answer | `server_error` with no status: "Request timed out…" or "Connection refused … (ECONNREFUSED)" | Restart the gateway, when the provider runs through a gateway on this computer; else open the session and continue it when the endpoint answers again |
| the provider failed past its retries | `server_error`, 500 `api_error` or 529 `overloaded_error` | Open the session |
| a provider error | anything else the tool marks as an API error | Open the session and read its words |

The hook keeps no HTTP status of its own, so the status at the start of the tool's line ("API Error: 500 …") counts as
the status: a 500 whose words say "timed out" or "can't help with this" is a server error, not no answer or a
refusal.

An agent is named by what it was doing: its description, from the small file Claude Code keeps beside the agent's
record (`subagents/agent-<id>.meta.json`), else its type. An agent's stop, a usage limit too, stays on the list for a
day. The retry automation never sends again a stop named a refused model name, an input the model does not take, or
the provider's refusal (Claude Code says `unknown` for the first two); a dropped connection is still tried again.

A chat of the App gets the same stop events on its own run record (the chat follows everything else through its own
channel, so those events write only the stop, its agents' stops and what clears them). A session that was already
running when this version came: its earlier hook wrote an agent's stop as the session's own failure, so such a failure
is said as "the session, or an agent in it"; anything that hook did not write makes no item.

Rows taken from the tool's code but not yet seen in its records: `connection_failed`, `oauth_org_not_allowed` and
`overloaded`.

The tool's line is kept cut to 160 characters and cleaned first: a gateway often adds the key, the account and the
Authorization header to its error, and no key, token or e-mail address is ever kept or shown. Only the first 600
characters of a line are read at all, so a very long error body costs nothing.

## Check this provider

On a provider's page, "Check this provider: N small requests" asks the provider's own endpoint, with its own key, for
each model name Claude Code can send through it: what each alias means today and every name the tool falls back to
when the endpoint refuses a model, each as a session really sends it: after the provider's model map where its switch
is on, as Claude Code names it where it is off (`src/providers/names.mjs` keeps them, with the tool version they were
read from). One more request carries a tiny picture for the model a picture would go to. Each
request asks for one word (max_tokens 1).

The answer lists each name as served, not served (with the endpoint's words, cleaned of keys, tokens and e-mail
addresses) or not told (a limit, an error or no answer says nothing about the name). A name refused with words that say nothing about the model is looked up in the endpoint's own model list (`GET /v1/models` with the same key, read once and only then): a name the list does not hold is not served, with its mend, and a list with no model at all is said as that. TRouteAI sends a bare name it has no account for, such as `claude-opus-4-1`, on to an outside provider, which answers "Model is unavailable.": the list tells that the gateway does not serve it. Each name not served gets the line
that mends it, ready to copy: a combo of that name at the gateway, or a `MODELS` entry of this provider that names a
model the same round found served. For a provider that runs through TRouteAI the line has a **Make the combo** press: it opens
the options of the gateway's own combo builder, those that carry the model's name ticked, and makes the combo there
(your own press; see below). "Use this" beside a `MODELS` line puts it into that provider's `MODELS` (from the
dashboard's own page only, and only while the provider's `MODELS` are still the ones the line was made from). While the
provider's map is off for sessions, the line mends nothing for a session: the line says so, and "Use this" asks in the
same sheet whether to turn the map on too ("Put it in and turn it on", or "Only put the line in"); it is never turned on
without that press. The Operator's model-name item says the same. The last result is kept in the state folder
(`providers/checks.json`) without any key.

It runs once by itself when a gateway provider is made through the product (on Providers, or from another computer's
gateway), in the background. After that only your press sends anything: a look of the Operator, the dashboard's tick, a
page view or a change to the provider never does. A sign-in has no endpoint of its own and is never checked.

When a new Claude Code changes its aliases or fallbacks, read what it sends for `--model opus`, `sonnet`, `haiku`
and `fable` from a stand-in endpoint that refuses every request (it then walks its first fallbacks), and the rest of
each chain from its model data (`aliases` and each model's `fallback_3p`) where the program still holds that as text.
Update `names.mjs` with the version.

## TRouteAI, the gateway that comes with Hoprig

Hoprig sets it up with one press on its page, Providers → TRouteAI (Add provider → Other providers and Settings →
Add-ons lead there), or with `hoprig addons setup trouteai`: it
installs it into Hoprig's own folder, starts it with its data folder named (`--data-dir`), waits until it answers, makes
the key "Hoprig sessions (<computer>)" with the gateway's own `key create` command and saves it as the provider `api`.
A provider whose key the gateway accepts is left as it is; a copy of the gateway that npm already put on the computer
stays in use until Install is pressed. Hoprig keeps no management key: the gateway's command token (a file in its data
folder) goes only from this computer, only to a program that runs as your own user, and a key for a sign-in step is made
for that step and removed right after. If another user's program answers on its port, Set up and Start refuse and send it nothing.
The provider it makes uses the gateway's model names for every session (see the model map below), so a name Claude Code
falls back to is not refused as ambiguous; a provider you already had keeps its own settings.

**Running means it works.** Hoprig asks the gateway for its health route, its model list (with the key it made) and its
first page. A copy that listens but fails is shown as "TRouteAI runs but does not work." with one line why and one
button: **Update** when its copy is older than the version Hoprig was tested with or a part of its install is missing,
else **Restart**. Update installs the tested version, never the newest, and leaves a copy at that version or newer as it
is. Nothing restarts or updates by itself.

**Which version, and what Update does.** Its page and Computer → Health → Gateways say in one line which version is
there and which one this Hoprig sets up ("TRouteAI 1.1.2 runs. This Hoprig sets up 1.1.6: Update brings it."). When npm
has a newer TRouteAI than that, the line says it comes with a newer Hoprig, with **Update Hoprig** beside it when a newer
Hoprig is out (it opens Settings → Updates). Update stops a gateway that runs, so while a session works through it its
question says the same as Restart's. After a press on **Update**, **Install** or **Remove** the button shows
what runs ("Updating to 1.1.6…") and takes no second press; the steps show right under it (Stopping, Downloading and
installing, Starting), npm's lines are folded under **What it runs**, and the end is one sentence ("TRouteAI 1.1.6
runs.", or why it failed and what to do, with npm's last lines under **Details**). A page opened while it runs shows it
running, and one opened within ten minutes after shows how it ended.

On a computer where it is not set up, its page says what it is and has one button, **Set up TRouteAI**, with no second
question. While it runs, the page shows the step it is at (Installing, Starting, Waiting until it is ready, Making the
key), and what it runs is folded under **What it runs**. It goes on when the page is left, and a page opened later (a
reload, another browser) shows it where it is, or how it ended. A failed install says its cause first, once ("This
computer could not reach npm to download TRouteAI (…). Check its internet connection or proxy, then press Set up
again."), with npm's last lines, without its stack, under **Details**. On its page, **Start** goes at once, and
**Restart** too while no session or chat is working through TRouteAI; both say what they do in a toast ("Restarting
TRouteAI…", then what it did). A restart cuts the current step of every session working through it, so while one is,
Restart asks first and says how many ("2 sessions are working through it: their current step is lost."). **Stop**,
**Update** and **Remove** ask first. A set-up that failed after its install worked (the start, the ready wait, the
key) is shown the same way on its page in every state, until your sessions use it or a new set-up runs.

A provider that goes through it but cannot get an answer is not counted as one that can work: Providers lists it under
**Cannot be used**, as "Needs an account in TRouteAI" while TRouteAI holds no account that is turned on, or "TRouteAI is
not installed" after Remove, and a new session does not start on it while another provider works, nor does Auto mode
use it while another provider of its order works. A stopped TRouteAI
that holds accounts is not such a case: the first session on its provider starts it.

**Add account** on its page lists the common choices for a coding session first (OpenAI, Gemini, OpenRouter, DeepSeek,
Kimi, Kimi Code CLI, GLM, MiniMax, Qwen Cloud, xAI, GitHub Copilot and Ollama, those of them its version lists), then
**All N providers** by name; a search looks through all of them. It offers no Claude sign-in: a subscription is used only by Claude Code itself.

On Providers its panel lists the accounts it holds (state, last test, limit windows), and you can test, turn off and on,
remove and add accounts, make and remove combos and remove the keys Hoprig made. Health → Gateways has Restart, Log,
Update, Remove (only its copy in Hoprig's folder; the data and the provider stay) and its own dashboard password. Until
its next version lists its providers for Hoprig, adding a provider that its catalog should offer opens its own page.

**Test** on a provider whose gateway on this computer is stopped starts that gateway first, as the provider's first session
does, and says so when it does not start. How many accounts a gateway held when it last answered is kept in
`<state>/gateway-accounts.json`, so a restarted dashboard says the same of a stopped gateway; a provider whose gateway is
not installed or holds no account turned on is marked in `<state>/gateway-needs.json`, and Auto mode passes over it while
another provider of its order works.

### Free models: TRouteAI's Free combo

From TRouteAI 1.3.0 the gateway has a built-in Free combo: the official free tiers you connected in it, tried one after
the other, each until its own reset. When this computer's TRouteAI runs and has it, **Add provider** offers **Free
models** ("Free, slower, for trying"), and the first-run card on Home links there under its first step ("No plan and no
key? Free models"). The sheet shows TRouteAI's own free-token sentence with the day it was counted for, as the gateway
says it (`GET /api/free-tier/summary`); Hoprig adds no figure of its own. Hoprig never asks for a provider key for it:
the free keys are added in TRouteAI's own page (**Open TRouteAI**), and the combo is made there under Combos, **Free**.

A step of the combo whose free tier may use your prompts to improve its company's products (TRouteAI's catalog marks
them; today Gemini's) is named in the sheet, and **Use free models** waits until you tick "I agree that these free tiers
may use my prompts". The tick is kept in `config.json` (`freeModels.promptsOk`, the time you ticked it, and
`freeModels.promptsFor`, the free tiers it was given for); such a free tier that is not among them asks for it again.
A combo without such a step (Gemini not connected in TRouteAI, or its step removed there) needs no tick.

**Use free models** makes the key "Hoprig free models (<computer>)" in the gateway (an old key of that name is removed
first) and the provider `free` ("Free models"), which sends every model name Claude Code asks for to the combo. A
press again writes that same provider anew, also after the gateway's address changed. It is free of charge, so a new
session may start on it when it is the provider that can work; Auto mode uses it only when you add it to Auto's order.
Where TRouteAI is not installed on this computer, the same card and **Add provider** still offer **Free models**, and
its step is **Set up TRouteAI**, which opens TRouteAI's own page in Providers: set it up there, add the free tiers, press
**Free** under Combos, then come back. A TRouteAI older than 1.3.0, one that is stopped, or one that does not answer
shows none of this, and no error.

## The model map for sessions (off until you turn it on)

A provider's `MODELS` rules rename models for Auto mode's router, as they always did. They reach a plain session or chat
on that provider only where you turned that on: **Use these names for every session on this provider** on the
provider's page (Model map), or `hoprig profiles map <name> on` (it asks first; `--yes` says yes). The switch is kept in
the provider's own profile (`MAPSESSIONS=on`); it is off when absent, so a provider that had `MODELS` before this
version keeps sending the names Claude Code chooses until you turn it on. Only you turn it on or off, from your own page
or your own command: not Tia, not a rule, not another computer.

With it off, the page shows what a session would be renamed to, rule by rule, and says that only Auto mode uses the
map. Three or more names sent to the same model are one line ("Every model name (15)" and the model), with every name
in its fold. With it on, new sessions on the provider (terminal and App alike), and the agents inside them, get the renames through
Claude Code's own `modelOverrides`, in the settings file Hoprig already writes for a session (with its hook and a project's
extra folders), or as the settings argument of a chat that has no such file. Sessions already open keep what they have.
Lead model's line on such a provider names the model each part is sent as after the renames.
The small model is not renamed that way by the tool; its name goes into `ANTHROPIC_DEFAULT_HAIKU_MODEL` of that session
only, under the same switch. Claude Code replaces your own `modelOverrides` with the file's, so your entries are copied
in, and for a name both map yours wins. Your Claude Code settings file is only read.

A map renames a model on the same provider's endpoint and key: it never changes the address, the key or the provider.
A session moved to another provider gets that provider's map, if its switch is on. Auto mode's router maps by itself,
with the switch on or off, so an Auto session gets no map here.

## A chat in the App at a usage limit

With **Carry on with the next provider** on, a chat in the App that reaches its provider's usage limit goes on by itself
under the next provider of the order, also when you chose its provider by hand, with the continue prompt as Hoprig's own
message (it names the agents and workflows the limit stopped, by id only), and says it in one line in the conversation
("Moved to Kimi at the end of this reply: Max reached its limit."; the line names the provider that really took the work
and says "(billed by use)" where it is). A provider that is out (at its limit, its sign-in refused, signed out, or taken
out of the order) is left at once, also outside a turn and while background work runs: that work dies there anyway, so
the move ends it and the continue prompt names the agents, workflows and shells it ended; a message you queued goes
along. The line names why the provider was left: "reached its limit", "refused its sign-in", "is not signed in" or "is
no longer in your order". A limit of one model ("You've hit your Fable limit") holds the provider only for work on that
model: a chat there on Opus stays, and an Opus chat or session on Auto starts there too; a chat on Fable (or on the plan's default model, which may be Fable) moves on as at
any limit, and the Providers page says "Fable at its limit · back Thu 04:30 · other models free". Only a good turn on
that model ends it before its time, or **It is free again**. A chat at rest gets no message: its process ends and one line says "The next reply goes to
Kimi: Max reached its limit.". When the reply that met the limit already went to Kimi and its line said so, the process
ends without a second line: one move, one line. A move that could not continue says so in one line ("Could not continue under Kimi: …
Hoprig tries again.") and is tried again by itself, three times at most while no provider's state changes. A provider whose
sign-in was refused is skipped like one at its limit, until its token is renewed, and never takes one billed by use while
**Also use pay-per-use providers** is off. A refusal counts only for the sign-in that was refused: a chat that still runs
with the sign-in from before you signed the provider in again does not make it look signed out, and no other provider is
asked in its place; one good answer from the provider ends the pause a refusal started. Such a chat, or a session in a
terminal, starts again with the new sign-in by itself at its next safe moment, on the same provider ("Max was signed in
again: this chat starts again with the new sign-in."). A subscription is used only by Claude Code itself, started again as that
account. A chat that runs as a later provider of your order, started there or moved there, goes back to the first one by
itself within about half a minute once that one is free again ("Back on Max: it is free again."; with **My order**,
not with **Hoprig chooses**), never in the middle of a turn. With background work running, **Back to the first
provider** (under **My order**) decides: **At once** ends background agents and workflows and starts them again there by
the continue prompt ("The move back ended 2 agents"), **When background work has ended** waits for them. An install that
had **Go back to the first provider** on starts with **At once**, every other one with **When background work has
ended**. A running shell is waited for either way: the line says what the move waits for (an agent's question that is
open too: "when you have answered and its background work has ended"), and **Go back now** (on that line and in the
provider menu) names what it would end and asks first; the button is there only while that way back waits. When every provider of the order is at
its limit or refused, nothing moves, the card says when the first one is free again ("Hoprig carries on by itself at 14:20."), and the chat looks again by itself a
second after it, once; it does not move in a loop. With the switch off nothing
moves: the card asks, as before. A chat of another coding tool is not moved.

Auto mode also moves a chat before its provider's limit, at the end of a reply, so the limit does not fall in the
middle of work: when the provider in use has less of its 5-hour or weekly window left than a reserve, the next reply
starts under the next provider of the order that can take the work ("The next reply goes to Kimi: Max had 4% of its
5-hour limit left."; with background work running, "Moved to Kimi at the end of this reply: …" and the continue
prompt). The reserve is 5% of the window, or twice what one reply of this conversation takes there once three replies
are measured. It never happens in the middle of a turn, after you pressed Stop, or while a message of yours is queued,
and the provider it left takes no conversation back until its window resets. When the conversation is more than half of
what the next provider can hold, Claude Code's own compact runs on the old provider first, once per limit ahead; it is
Hoprig's own, never shown as your message, and the move's one line says it ("…; compacted on Max before the move, so
Kimi starts from the shorter conversation."). One that has not ended within 3 minutes is
stopped and the move goes on without it. The way back to the first provider (with **My order**) waits while that
provider has less than 5% of its window left ("Max has 3% of its window left: this chat stays on Kimi until 15:00.");
after a new sign-in its usage is read first ("Max is signed in again but has …"). A way back whose first reply fails at
once holds the chat for ten minutes ("Max was not usable after all: this chat stays on Kimi until 14:40 at least."),
also across a restart of the dashboard.
`hoprig auto status` and **What the last moves cost** on the Providers page list what the last moves cost: the tokens
the first answer read without the cache, how soon it came, how much came from the cache next and what it cost of the
new provider's window; a provider that says nothing about its cache reads "cache not reported".
`hoprig profiles usage` prints the same lines as `hoprig auto status`: each provider's usage and limits, under the
providers, where a person looks for them.

After a restart of the dashboard, a chat that was working (a turn or background work ran) carries on by itself while
**Carry on after a restart** is on (on the Providers page, beside the choice at a limit; on where Auto mode is on and on
a new install): it says "The dashboard restarted at 14:05. Carrying on." (or "Carrying on under Max 2: Max reached its limit." when its provider cannot answer any more) and Hoprig sends a continue message that says a
step that was running may already have been done, to check before repeating it, and names the agents and workflows to
resume and the shells to run again. A chat at rest gets nothing. A chat you stopped, one with a question open for you
and Tia's own chats are not carried on: at most the chat says "The dashboard restarted at 14:05 during this turn." and
you decide; a chat of another coding tool gets nothing. A second restart within a minute of a carry sends nothing again.
The restart that brings 0.4.5 still shows only that line, once: the version before did not write down what was running.

## Auto mode and providers billed by use

Auto mode (on Providers, **When a provider reaches its limit**, **Carry on with the next provider**) uses a
provider billed by use only while **Also use pay-per-use providers** is on. Billed by use are an API key that is billed
for every use and a Claude sign-in on a Console account: such a sign-in says "Pay per use", with "Console account" beside its kind, never "Plan". While the switch is off, such a provider can stay in the order, but Auto mode leaves
it out and its row says so. When that leaves Auto mode nothing it may use, no session starts under Auto mode and
nothing is spent; the same holds when the providers of the order are gone or do not serve Claude Code. A start from a
terminal (`hoprig auto`), a request of a session that runs under it, a chat of the App and a run of Work then say why:
each provider that is left out, with its reason, and the way out. With a provider billed by use that is turning that
switch on, or putting a subscription into the order; else putting a provider that serves Claude Code into the order. A
chat says that Claude Code could not start, and a run of Work that it did not start. Tia does not choose Auto mode
then: she starts or moves the session on the next provider she may use, and with none she says why in the same words.
A session that already runs under Auto mode on a provider billed by use gets nothing more while the switch is off: its
message says to turn that switch on, or to start the session again under Auto mode.

Auto mode gives each provider only the work it can serve: it reads which model the provider really sends, by its model
map and its last **Check this provider**, and a model of another company counts as below every Claude model for now.
With **Hoprig chooses**, such a provider takes work only when no Claude provider can, the sentence on the Providers page
says so, and a running conversation is never moved down to it. With **My order** the order decides, and when its first
provider has no model as strong as writing code asks for, the sentence says that work runs on a weaker model there and
that moving another provider to the top changes it. Where no provider of the order has such a model, **Hoprig chooses**
picks as it does for any start (most limit left first where the limits are known, else the order), and the sentence
names the provider that takes the work. A move before a limit never goes to a
provider below the work. A short "too many requests" (no reset, or a wait of 15 seconds or less) pauses a provider for
30 seconds without marking it at its limit; at a limit whose exact reset is within 3 minutes, a request waits for it
rather than starting cold on a provider billed by use.

## When a provider refuses what only another provider understands

When Auto mode moves a request to another provider and that provider answers 400 for a part another provider made, the
router takes away exactly that part and sends the request once more, at most twice. What it can take away: the
signatures and the redacted notes of thinking blocks (then the thinking blocks and the thinking setting), a beta header
value the provider names (or every value Claude Code does not need to run), and the time of a cache mark (then the marks).
It only removes, only after a refusal, and a request the provider accepts is sent as Claude Code made it. What worked is
kept in memory for an hour for that provider (toward Anthropic also for that session; there only the messages made by
another provider lose their thinking, never the latest one Anthropic made), so the next requests are the same and the
provider's own cache warms again. A refusal that no step knows, or one left after two steps, reaches Claude Code as it
is. A conversation too long for a provider that is not Anthropic goes to the next provider of the order; when none is
left, Claude Code gets Anthropic's own words ("prompt is too long") and shortens the conversation by itself. The router
keeps no text of a request or a refusal; its log names only the steps, for example `kimi:200~signature:1,beta`. The
steps are listed in `src/router/mends.json`.

## Ready providers: Kimi, GLM, DeepSeek, MiniMax and OpenAI

**Add provider** shows one chip each under **Other AI companies**: Kimi, GLM, DeepSeek, MiniMax and OpenAI. The OpenAI
chip is there before any gateway is installed: Claude Code speaks Claude's API, OpenAI's needs a gateway to translate,
and **Add** sets TRouteAI up first when it is not there yet. (It is left out only where Hoprig knows no gateway at all.)
Three presses: **Add provider**, the chip, **Add** (paste the key in the same small sheet). The same four are rows 7 to
10 of `hoprig add`; row 11, OpenAI, tells you to add it from the page. The rows are data in `src/providers/presets.json`:
the address, how the key is sent, the model names by preference and how the key is billed. Hoprig never fixes a model
name in code: it asks the company for its model list and takes the first that the preference list names.

**Not proven live.** The addresses and the model names were taken from a public table of another project and were
never tried with a real key by Hoprig. Every row says so in the file (`provenLive: false`). **Add** sends one tiny
request and says plainly when the key is refused ("Kimi refused the key. Check it at kimi.com and paste it again.") or
the address does not answer ("Kimi does not answer from here."), with **Save anyway** as for any key. **Test** on the
provider's own page is how you prove it again later.

**How a key is billed** is written in its provider file as a line `BILLING=plan` or `BILLING=metered`. Kimi is a plan,
DeepSeek and OpenAI are billed for every use, and for GLM and MiniMax the sheet asks you (**Coding plan** or **Billed
per use**, none chosen). The line decides first whether Auto mode counts the key as billed by use; a provider file
without it keeps the older rule (a key on Anthropic's own address is billed by use, any other address is not). A plan
key joins the order of **When a provider reaches its limit** at once, after the Claude sign-ins and before the
gateways; a key billed for every use joins it only while **Also use pay-per-use providers** is on. Otherwise the toast
says "Auto mode uses it once you allow pay-per-use providers" with **Allow**; adding a provider never turns that
switch on by itself.

**OpenAI goes through TRouteAI.** On a computer where Hoprig sets TRouteAI up itself, the OpenAI chip's sheet has the
line, the key and **Add**. Add says "Setting up TRouteAI on this computer (about a minute)." and runs the one-press set-up
(a TRouteAI that is set up already is kept as it is), then "Giving the key to TRouteAI…": the key goes to TRouteAI once,
over this computer only, as an account named "Hoprig openai (<computer>)", and TRouteAI tests it. Hoprig keeps one combo
of its own there, named `hoprig`: one model for each account it added by key, never an account that signs in (a Claude
subscription is used only by Claude Code itself). The new provider, **OpenAI**, is billed for every use (`BILLING=metered`)
and sends every model name Claude Code asks for to that combo, and its small model to OpenAI's small one, in every session.
The toast says "OpenAI works through TRouteAI. Auto mode uses it once you allow pay-per-use providers." (or "It takes
over when Claude is at its limit." when that switch is on) with **Undo**, which takes the account, its key, the combo row
and the provider away again ("OpenAI is taken away again."). A refused key: "OpenAI refused the key. Check it at
platform.openai.com and paste it again." The models come from TRouteAI's own list by the preference list of the row; no
real OpenAI key has answered Hoprig yet. Where Hoprig does not set TRouteAI up itself, the chip opens the gateway steps
of Add provider instead.

## How soon a provider answers

Auto mode's router keeps, for each provider it passes requests to, how soon each streamed answer starts (a session's
own turns; a title or another answer that is not streamed is not timed) and how often the provider refused ("too many
requests" or "overloaded"), from the last 5 minutes. It sends no request of its own for
this. A provider's row on the Providers page then says "Answers in about 2 seconds", "Slow now: about 9 seconds to
start an answer" (more than 5 seconds, as the middle of its answers), or "Refusing now (too many requests)" (3 refusals
in 5 minutes); with fewer than 3 answers in 5 minutes it says nothing. While Auto mode's provider is slow or refusing, a new session
that names no provider (New session, `hoprig` with Enter, a chat of the App) starts on another provider that is free
of charge, signed in (a sign-in only once checked), not at its limit and not slow itself, the fastest measured first.
It may be one that is not in Auto mode's order, a team plan kept out of it too. Never one billed by use, also while
**Also use pay-per-use providers** is on (that switch is for limits). New session says so in one line. With no such
provider it stays on Auto mode. Auto mode's order and what it does at a limit do not change.

## Helpers on another provider

With Lead model on, **Helpers run on** can name one API key or gateway provider for a chat's helpers (README, Lead
model). At each start of the chat's process Hoprig writes a route file, `routes/<id>.json` in its state folder (mode
600, a new random id at every start, removed when the process ends, and at the dashboard's start for an earlier run).
It holds names only, never a key or an address: the chat, its lead's provider (pinned for a named provider, `auto` for
Auto), the helpers' provider with the model names its helpers send, and the providers a helper may go on under at a
limit with their model for each name (empty while Carry on with the next provider is off). Helpers never fall to a Claude plan, this session's own sign-in neither: a Claude plan's limit is spent only by your choice, so with no API key or
gateway left to fall to, the helper gets its provider's own answer and the lead goes on. The process's
`ANTHROPIC_BASE_URL` is the router's address with `/via/<id>` in front of `/as/<provider>`. A helper's request
goes to the helpers' provider under the name it asks for, not renamed by that provider's model map, so the helpers are
offered that provider's own list.

The rule per request: a model request that carries a helper's id (`x-claude-code-agent-id`) and asks for one of the
route's model names goes to the helpers' provider, with that provider's own key; everything else goes where it goes
without the route (to the chat's own provider for a named one, by Auto's rules for Auto). The trust rule: only an API
key or a gateway can take helpers. A subscription, or a key that is a subscription token, gets nothing from Hoprig:
"Helpers cannot run on <provider> inside this chat: a Claude sign-in is used only by Claude Code signed in as it."

A chat with no route on the gateway that orders its queue by a header (TRouteAI's priority header) talks to the router
under `/lead/<provider>` instead: every request goes on to that provider as it came and is never moved, and only a
helper's request (its agent id) loses the header, so the gateway serves the lead first. Hoprig uses `/lead/` only when
the router that answers names version 0.4.16 or newer; with an older router still running (one left from before an
update, holding the port while a request streams through it) or no router, the chat goes straight to its provider as
before.

## What is left

The provider's page says only what was measured (the usage bars above it show each limit, how much of it is used and
when it resets); how often it stopped the work in the last day (counted from the stops the Operator's look reads, since the
dashboard started, kept in memory only); "at the pace of the last hour this window is used up in about N hours" only
from two readings of the same window at least 30 minutes apart within the last hour, with its basis ("from 12% to
30% used in 48 minutes"); and one line when more than half of the day's stops were limits ("another account would have
avoided N stops"). Without such readings or stops there is no line.

## The main computer's providers on your other computers

The providers of your main computer are offered on every linked computer that you marked as your own, with nothing added
there. In the one list of providers each of them carries a small muted tag, after the computer's own, in the main computer's
order; a chat's provider menu says "from your main computer" on its line, so two providers of the same name read apart (the
same name, label, kind and account as one of the computer's own is listed once, as the computer's own; a key of TRouteAI names
the gateway that made it, so the same TRouteAI reached at another address or with another of its keys is the same account). A session or chat that starts on one needs no key of its own: the coding tool talks to its own dashboard
(`/hub/p/<name>`, on 127.0.0.1, or on the one address a dashboard started with `hoprig serve --host <address>` listens on) with a key made for that one session (`hop_hl_`), and the dashboard carries the request over the link it
already has to the main computer, which adds the key and answers byte for byte. No token is spent on the way and the body is
passed on unchanged, so the prompt cache works as before.

- **Where the key is.** Only on the main computer. A linked computer holds no key, profile file or environment value of it;
  its session key works only from that computer itself (its loopback or its own addresses, never through a proxy), only for
  that provider, and ends after 12 hours.
- **What passes.** For a Claude key or a gateway: `/v1/messages`, `/v1/messages/count_tokens` and `/v1/models`. For an OpenAI
  key: `/v1/responses`, `/v1/chat/completions` and `/v1/models`. Nothing else, and no path with an encoded slash or dot segment.
- **What the main computer decides.** One switch under **Providers → More** ("My other computers may use this computer's
  providers", on by default), **Keep to this computer** on a provider's own page, and the mark that a computer is not your own
  (such a computer gets nothing). Only your own page changes them. A computer may make at most 300 requests a minute.
- **Subscriptions.** A sign-in is never relayed or copied: on the other computer the subscription of the main computer is one
  row, **Sign in here**, which opens the sign-in that computer already has.
- **At a limit, or when the main computer is off.** It keeps the limit marks of its providers, also from requests it relayed,
  and tells the other computers when they change. Auto mode skips such a row at its limit. A request that cannot reach the main
  computer counts like a refused connection, so Auto mode goes on to the next provider; without Auto mode the start says that
  the main computer is offline.
- **The price of it.** Anyone who is a linked computer of yours can use the main computer's providers, but never read a key.
  That is why only computers you marked as your own get them.
