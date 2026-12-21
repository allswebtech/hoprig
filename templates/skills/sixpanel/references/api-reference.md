# SixPanel API reference

## When to use this

- A program (a billing system such as WHMCS or Blesta, a deploy script, your own tool) must make or manage accounts, packages or websites on a SixPanel server without a panel password.
- You need to deploy or restart a website from CI, follow a job, read the month's usage, or receive events by webhook.
- You must make, list, test or revoke API keys and webhooks from the server's command line.

Do not use the API for server operations it does not cover (backups, firewall, SSL, services, logs). For those use the `sixpanel` CLI over SSH or an MCP connection (see `ai-assistant-mcp-ai-coding.md`, section "Which connection should an outside agent use?").

## Before you start

- **Base URL:** `https://<your panel domain>/api/v1/…`. The panel's secret entry code is **not** part of the address; the key is the credential.
- A server with no panel domain yet: `https://<server address>:<panel port>/api/v1/…`. Its certificate is self-signed, so `curl` needs `-k` there. WHMCS will not accept this; it needs a panel domain.
- **Auth header:** `Authorization: Bearer <key>`. Keys look like `spa_<id>_…`.
- **Bodies and answers are JSON** (`Content-Type: application/json`).
- A request sent from another website's page is refused, so a key cannot be used from browser JavaScript on some other site.
- **Licence:** a key needs **SixPanel Pro+** when it reaches accounts: any `accounts:*` or `packages:*` scope, `websites:transfer`, reach `created` or `all`, or any key a reseller makes. Only an owner's key with reach `own` and no such scope (for example read and deploy your own websites) is free.
- **Secrets:** a key is shown **once**. Never paste it into chat and never write it into a repository file. Have the user put it in an environment variable, then use it from there:

```bash
# the user runs this in their own shell; the agent never sees or echoes the value
read -rs SIXPANEL_API_KEY && export SIXPANEL_API_KEY
export SIXPANEL_API="https://panel.example.com/api/v1"
```

All examples below use `$SIXPANEL_API` and `$SIXPANEL_API_KEY`.

## Steps

### 1. Make a key (panel)

1. Open **Settings → API keys → New key**. A reseller opens its **Accounts** page, card **API keys**.
2. **Name**: the program that will hold it (`WHMCS`, `deploy-bot`). Activity names the key by it.
3. **Start from**: **A billing system (WHMCS, Blesta)**, **AllsWeb**, **Deploy my websites**, **Read only**, or **My own choice** (tick each scope). Scopes marked **powerful** read secrets or sign people in.
4. **Whose things it reaches**: **its own**, **only the accounts and websites this key makes** (right for a billing system), or **everything you reach**.
5. **Addresses it may be used from**: one address or range per line; empty means any.
6. **Expires**: 30 or 90 days, a year (the default), two years, or never.
7. **Make the key**, then confirm it is you (password or two-factor code). The key is shown once, with **Copy the key** and a ready `curl` line.
8. **Verify:** `curl "$SIXPANEL_API/me" -H "Authorization: Bearer $SIXPANEL_API_KEY"` answers JSON with the key's scopes, reach, expiry and limits.

The list shows each key's name, prefix (`spa_<id>_…`), scopes, reach, expiry, and when and from which address it was last used. **Revoke** stops a key at once.

### 2. Make a key (server command line)

As root, or with `sudo`, over SSH:

```bash
sudo sixpanel api-key create --name WHMCS --preset billing --ip 203.0.113.10
sudo sixpanel api-key list            # add --json for a script
sudo sixpanel api-key revoke <id>     # the 12-character id, or the whole key
sudo sixpanel webhook list
sudo sixpanel webhook test <id>
```

- `create` makes one of **the owner's** keys (a reseller makes its own in the panel) and prints it **once**, alone on the first line of output. Have the user run it, or redirect it straight into the destination file; do not print it into a chat transcript.
- `--preset billing|allsweb|deploy|readonly`, or one `--scope <scope>` per scope (repeat it). `--reach own|created|all`. `--ip <address|range>` (repeat it). `--expires-days <1-3650>` or `never`; one year when omitted.
- `create` and `webhook test` need the panel running. `revoke` works even while the panel is stopped (the command stops and starts it once, and says so first).
- A key that reaches accounts needs SixPanel Pro+, as in the panel.
- `sixpanel help api-key` lists every option.
- **Verify:** `sudo sixpanel api-key list` shows the new key's name, reach, expiry and scopes.

### 3. Call the API

```bash
curl "$SIXPANEL_API/me" -H "Authorization: Bearer $SIXPANEL_API_KEY"
```

- Send an `Idempotency-Key` header (a UUID) with **every change** (see "Safe retries").
- Long work answers `202` with `{ "job": { "id", "status", "url" } }`. Follow it with `GET /jobs/{id}` until `status` is `ok` or `failed`; read `GET /jobs/{id}/log?tail=100` for the end of its log.
- **Verify:** every answer carries the header `Sixpanel-Api-Version: 1`.

### 4. Deploy a website from CI (free, own websites)

```bash
# find the website's id
curl "$SIXPANEL_API/websites" -H "Authorization: Bearer $SIXPANEL_API_KEY"

# deploy from its git repository; the answer carries a job
curl -X POST "$SIXPANEL_API/websites/<website id>/deploy" \
  -H "Authorization: Bearer $SIXPANEL_API_KEY" \
  -H "Content-Type: application/json" -H "Idempotency-Key: $(uuidgen)" -d '{}'

# follow the job, then read the end of its log
curl "$SIXPANEL_API/jobs/<job id>" -H "Authorization: Bearer $SIXPANEL_API_KEY"
curl "$SIXPANEL_API/jobs/<job id>/log?tail=50" -H "Authorization: Bearer $SIXPANEL_API_KEY"

# restart its app (Node.js, Python, Java)
curl -X POST "$SIXPANEL_API/websites/<website id>/restart" -H "Authorization: Bearer $SIXPANEL_API_KEY"
```

Scopes needed: `websites:read`, `websites:deploy`, `jobs:read`. **Verify:** the job's `status` becomes `ok`.

### 5. Make a website for an account

```bash
curl -X POST "$SIXPANEL_API/websites" -H "Authorization: Bearer $SIXPANEL_API_KEY" \
  -H "Content-Type: application/json" -H "Idempotency-Key: $(uuidgen)" \
  -d '{"kind":"node","name":"Acme shop","account":"<account id>","domain":"shop.acme.example","repo":"https://github.com/acme/shop.git","branch":"main","externalId":"whmcs-1042-web"}'
```

Scope: `websites:write`. It answers a job. **Verify:** follow the job to `ok`, then `GET /websites/{id}`.

## Limits a key can carry

| Limit | Meaning |
|---|---|
| **Scopes** | What it may do. Every endpoint needs exactly one scope. |
| **Reach** | `own` (your own websites; a reseller's own account), `created` (only the accounts and websites this key made; right for billing), `all` (everything its maker reaches). |
| **Addresses** | Single addresses, ranges such as `203.0.113.0/24`, IPv6. Empty means any. |
| **Expiry** | One year unless another date, or none. |

| Scope | Allows |
|---|---|
| `accounts:read` | list and read accounts, their package and what they use |
| `accounts:write` | make accounts, change them, suspend and unsuspend them, change their package |
| `accounts:password` | set an account's password |
| `accounts:sso` | make a one-time sign-in link for an account |
| `accounts:delete` | delete accounts (their websites moved, or backed up and deleted after seven days) and undo a delete inside those seven days (**powerful**; in no preset) |
| `accounts:move` | move user accounts to another reseller or to you, and make an account a reseller or a user again (**powerful**; owner keys only; in no preset) |
| `packages:read` / `packages:write` | read packages / make, change and delete them |
| `websites:read` | list and read websites, and the **names** of their environment variables |
| `websites:write` | make websites |
| `websites:deploy` | deploy and restart websites |
| `websites:env` | read the **values** of a website's environment variables (its secrets) |
| `websites:transfer` | transfer websites between the accounts this key reaches, closing the previous owner's access (**powerful**) |
| `jobs:read` | follow jobs and read their log |
| `webhooks:read` / `webhooks:write` | list webhooks and read their deliveries / make, change, test and remove them |
| `usage:read` | the month's bandwidth, requests, CPU, memory and AI tokens of websites and accounts |
| `server:read` | the server summary (owner keys only, never a reseller's) |

- A key never does more than the person who made it. A reseller's key works as that reseller: it sees itself and its own users only, and the users it makes are its own.
- A key stops working when it expires, is revoked, its reseller is deleted, or while its reseller is suspended.
- **Replacing a key:** make the new key with `replaces` set to the old key's id (in the manual: `POST /api/apikeys`, or **Replace the key** on the Accounts card for WHMCS). It reaches everything the old key made, keeps the old name when none is given, and takes over the old key's webhooks. The old key keeps working for 24 hours, then expires. A key with reach **created** must always be replaced this way: a key simply made again reaches nothing the old one made.
- Setting an account's `externalId` with a key makes that account the key's too.

## Answers and errors

A refused or failed call answers one shape with a stable `code`:

```json
{ "error": { "code": "scope_missing", "message": "the API key \"WHMCS\" does not have the scope accounts:password …", "details": { "scope": "accounts:password" } }, "requestId": "…" }
```

| Code | When | What to do |
|---|---|---|
| `unauthorized`, `key_expired` | no key, unknown or revoked key, expired key | Ask the user for a new key (panel or `sixpanel api-key create`). |
| `ip_not_allowed`, `account_suspended` | used from an address not on its list; its reseller is suspended | Ask the user to add the caller's address to the key, or lift the suspension. |
| `scope_missing`, `forbidden` | the key may not do this | `details.scope` names the scope. Ask the user for a key with it. |
| `not_found` | it does not exist, or this key does not reach it (same answer) | Check the id and the key's reach. |
| `validation`, `conflict`, `limit` | a field is wrong; it clashes; the package has no room | Fix the field; pick another name; upgrade the package. |
| `rate_limited` | too many calls this minute | Wait `Retry-After` seconds. |
| `idempotency_key_reused`, `idempotency_in_progress` | see "Safe retries" | |
| `promax_required` | making accounts needs SixPanel Pro+ | Tell the user; do not retry. |
| `confirm_required` | needs a person's confirmation in the panel | Ask the user to do it in the panel. |

Without a valid key, every API address (including `openapi.json`) answers a bare "not found" (404), exactly like a wrong address. A 404 with a key you believe is right usually means a wrong or revoked key, or the wrong host.

Versioning: inside version 1 changes only add. Removals come as version 2, announced at least six months before.

## Safe retries (idempotency)

Send `Idempotency-Key: <uuid>` with any change. The first answer is kept for **24 hours**:

- the same request again gets the **same answer**, marked `Idempotent-Replayed: true` (no second account is made);
- the same key with a different body is refused (`422`), and nothing runs;
- the same key while the first request still runs answers `409`.

A password the panel generated is in the **first** answer only; a replay says `passwordInFirstAnswer: true`. If it was lost, set a new one.

`externalId`: give accounts and websites your own id. Making one again with an `externalId` already used answers the existing one (`existing: true`); `?externalId=` finds it. An `externalId` belongs to whoever's key set it, so the owner's and a reseller's billing systems never collide.

## Rate limits

Per key, per minute: **120 reads**, **30 changes**, and of the changes **10 that make something**. Every answer carries `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`. A refusal is `429` with `Retry-After` in seconds. Back off by `Retry-After`; do not hammer.

## Webhooks

Added under **Settings → Webhooks** (a reseller: on its Accounts page, when its package has **Webhooks** ticked), or with `POST /webhooks`. Up to **10** each.

- **https only, public addresses only.** The address is resolved when added and before every delivery; one that leads to this server, a private network or a cloud metadata address is refused. Redirects are never followed.
- **The secret is shown once** (on add, and on `roll`). After a roll, old and new secret both sign for 24 hours.
- Every delivery is a `POST` with body `{ "id": "evt_…", "type": "account.suspended", "createdAt": "…", "data": { … } }` and headers `Sixpanel-Event`, `Sixpanel-Event-Id`, `Sixpanel-Delivery`, `Sixpanel-Signature: t=<unix seconds>,v1=<hex>` (two `v1=` while a secret rolls).
- Check the signature: HMAC-SHA256 with the secret over `` `${t}.${rawBody}` ``, hex, compared to each `v1=`; refuse a `t` older than 5 minutes. Use the raw body exactly as received:

```js
const crypto = require('node:crypto');
function fromSixPanel(rawBody, header, secret) {
  const t = Number((/(?:^|,)t=(\d+)/.exec(header) || [])[1]);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false; // older than 5 minutes: refuse
  const want = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return [...header.matchAll(/v1=([0-9a-f]{64})/g)].some(([, got]) =>
    crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(want, 'hex')));
}
```

- Answer `2xx` within **10 seconds** and do the work afterwards. Anything else is retried after 1 and 5 minutes, 30 minutes, 2, 4, 8 and 12 hours, then a day twice: ten tries over three days. The `id` is the same in every try and in **Send again**: store handled ids and ignore repeats.
- Deliveries are kept 30 days on the webhook's **Deliveries**.
- A webhook made by an API key is never wider than that key and stops when the key is revoked or expires. The owner's webhooks hear every event on the server; a reseller's only its own and its users'.

| Event | When |
|---|---|
| `account.created` · `account.updated` | an account was made; its name, email, package or kind changed (`data.changes`) |
| `account.suspended` · `account.unsuspended` | suspended (each reseller user gets its own) or lifted |
| `account.moved` | a user moved to another reseller or to the owner |
| `account.deleting` · `account.restored` · `account.deleted` | a delete with grace days began, was undone, or ended |
| `website.created` · `website.transferred` · `website.deleted` | a website was made, moved to another account, or deleted |
| `deploy.started` · `deploy.finished` | a deploy, build or rollback began or ended (`data.job.status`: `ok` or `failed`) |
| `job.finished` | any job about a website or an account ended |
| `usage.over_limit` | an account went over its package's monthly bandwidth (`usedBytes`, `limitBytes`, `suspended`), once a month |
| `ping` | **Send a test** |

```bash
# add a webhook; its secret is in this answer only — have the user store it, do not echo it
curl -X POST "$SIXPANEL_API/webhooks" -H "Authorization: Bearer $SIXPANEL_API_KEY" -H "Content-Type: application/json" \
  -d '{"url":"https://billing.example.com/sixpanel-hook","events":["account.suspended","account.unsuspended","usage.over_limit","job.finished"]}'
```

**Verify:** `POST /webhooks/{id}/test` (or `sudo sixpanel webhook test <id>`) and the receiver logs a `ping`; `GET /webhooks/{id}/deliveries` shows it delivered.

## Usage

`GET /usage?month=YYYY-MM` (default this month) for every account the key reaches; `&format=csv` answers a CSV file. Bandwidth and requests come from each website's visit log (read every 10 minutes); CPU seconds and memory from the account's slice (`null` for an account without process limits); AI is tokens AI Coding counted before it was removed in 1.6.0, by model (not priced).

```bash
curl "$SIXPANEL_API/usage?month=2026-11&format=csv" -H "Authorization: Bearer $SIXPANEL_API_KEY" -o usage-2026-11.csv
```

## Provision from a billing system (in brief) — SixPanel Pro+

1. **Make the key:** start from **A billing system**, reach **only the accounts and websites this key makes**, the billing server's address in the address list.
2. **Make the packages** on the **Accounts** page (or `POST /packages`); note each `id` (`GET /packages`).
3. **Map each billing action to one call**, always with `Idempotency-Key` and your own service id as `externalId`:

| Billing action | Call |
|---|---|
| Create (paid order) | `POST /accounts` with `package` and `externalId` |
| Suspend (unpaid) | `POST /accounts/{id}/suspend` with a `reason` |
| Unsuspend (paid) | `POST /accounts/{id}/unsuspend` |
| Change package | `POST /accounts/{id}/package` |
| Change password | `POST /accounts/{id}/password` (omit `password` to have one made) |
| Log in to hosting | `POST /accounts/{id}/sso`, then send the browser to the `url` it answers |
| Find the account again | `GET /accounts?externalId=whmcs-1042` |
| Terminate | `DELETE /accounts/{id}` with a key that has `accounts:delete` (read `GET /accounts/{id}/delete/preview` first); without that scope, Terminate suspends |

4. **Hear about changes** with a webhook for `account.*`, `usage.over_limit`, `job.finished`.
5. **Bill for use** at month end with `GET /usage?month=YYYY-MM` (or `&format=csv`).

```bash
curl -X POST "$SIXPANEL_API/accounts" -H "Authorization: Bearer $SIXPANEL_API_KEY" \
  -H "Content-Type: application/json" -H "Idempotency-Key: $(uuidgen)" \
  -d '{"kind":"user","username":"acme","email":"it@acme.example","package":"<package id>","externalId":"whmcs-1042"}'

curl -X POST "$SIXPANEL_API/accounts/<id>/suspend" -H "Authorization: Bearer $SIXPANEL_API_KEY" \
  -H "Content-Type: application/json" -d '{"reason":"invoice 1042"}'
curl -X POST "$SIXPANEL_API/accounts/<id>/unsuspend" -H "Authorization: Bearer $SIXPANEL_API_KEY"

curl -X POST "$SIXPANEL_API/accounts/<id>/package" -H "Authorization: Bearer $SIXPANEL_API_KEY" \
  -H "Content-Type: application/json" -d '{"package":"<package id>"}'

curl -X POST "$SIXPANEL_API/accounts/<id>/sso" -H "Authorization: Bearer $SIXPANEL_API_KEY"
# → {"url":"https://panel.example.com/api/v1/signin/…","expiresAt":"…","twofa":false}
```

The sign-in link works **once**, within **60 seconds**, in a browser, and signs the customer into their own account only. An account with two-factor on still types its code. Body `{"app":"site:<website id>"}` or `{"app":"files:<website id>"}` opens one of its websites.

### WHMCS module (in brief)

Needs WHMCS 8+ with PHP 7.4+ (with curl), **SixPanel Pro+**, and a **panel domain** (WHMCS checks the certificate).

1. **Accounts → Sell accounts from WHMCS → Download the WHMCS module.**
2. On the same card, **Make a key for WHMCS** (scopes `accounts:read`, `accounts:write`, `accounts:password`, `accounts:sso`, `packages:read`). Keep **Only the accounts WHMCS makes or links**. Expiry **Never** keeps WHMCS working. Add WHMCS's IP if fixed. Copy the key (shown once).
3. Copy the zip's `modules` folder into the WHMCS folder so `modules/servers/sixpanel/sixpanel.php` exists.
4. WHMCS: **System Settings → Servers → Add New Server**, Module **SixPanel**, Hostname = panel domain, **Access Hash** = the key. **Test Connection** names what to fix.
5. **Products/Services → the product → Module Settings**, Module Name **SixPanel**: **Package**, **Account type** (User or Reseller), **On terminate, its websites**, **On terminate, a reseller's users**, **Billing id prefix** (`whmcs` unless two WHMCS installs share the server).

- While the key lacks `accounts:delete`, **Terminate suspends** the account ("WHMCS: terminated") and the user deletes it on the **Accounts** page. With that scope ticked, Terminate deletes it. A 6amMart project it holds keeps serving until taken back on the Accounts page.
- Existing accounts: set the service's username to the account's, then **Link to SixPanel account** in WHMCS. That needs a key with **Every account**; afterwards **Replace the key** with a narrow one.
- **Replace the key** on the Accounts card: the old key works 24 more hours while the new one is pasted into **Access Hash**.
- WHMCS's daily usage update reports disk use and disk limit; bandwidth is not reported yet. Every call is on **Activity** under **An API key** and in WHMCS's **Module Log**, with secrets masked.

## Every documented endpoint

Paths are relative to `https://<panel domain>/api/v1`. The full list for the server's version is `GET /openapi.json`.

| Method | Path | Scope | Does |
|---|---|---|---|
| GET | `/me` | — | this key: scopes, reach, expiry, limits |
| GET | `/accounts` | `accounts:read` | list (filters `kind`, `status`, `reseller`, `externalId`, `q`, `limit`, `cursor`) |
| POST | `/accounts` | `accounts:write` | make one (password optional: one is made and answered once) |
| GET | `/accounts/{id}` | `accounts:read` | one account, its limits, users and websites |
| PATCH | `/accounts/{id}` | `accounts:write` | name, email, note, package, externalId |
| POST | `/accounts/{id}/suspend` | `accounts:write` | suspend (a reseller's users with it); body `reason` |
| POST | `/accounts/{id}/unsuspend` | `accounts:write` | lift the suspension |
| POST | `/accounts/{id}/package` | `accounts:write` | change its package; body `package` |
| POST | `/accounts/{id}/password` | `accounts:password` | set a password (or have one made); its sessions end |
| POST | `/accounts/{id}/sso` | `accounts:sso` | one-time sign-in link (60 s, once) |
| GET | `/accounts/{id}/delete/preview` | `accounts:delete` | what a delete would do, for the choices given (`sites` move or delete, `sitesTo`), every check; changes nothing |
| DELETE | `/accounts/{id}` | `accounts:delete` | delete it as the preview said; body `confirm` (its username), `sites`, `sitesTo`, `users`, `usersTo`; answers a job |
| POST | `/accounts/{id}/restore` | `accounts:delete` | undo a delete inside its seven days |
| GET | `/accounts/{id}/move/preview` | `accounts:move` | what moving a user account (`to` a reseller or `owner`, optional `package`) would do |
| POST | `/accounts/{id}/move` | `accounts:move` | move it as the preview said; body `to`, `package` |
| POST | `/accounts/{id}/reseller` | `accounts:move` | make one of your user accounts a reseller; body `package` |
| DELETE | `/accounts/{id}/reseller` | `accounts:move` | make a reseller with no users a user account again; body `package` |
| GET | `/accounts/{id}/usage` | `accounts:read` | what it uses against its package |
| GET | `/accounts/{id}/usage/month` | `usage:read` | one account's month, per website (a reseller: also its family total) |
| GET | `/packages` | `packages:read` | list packages |
| GET | `/packages/{id}` | `packages:read` | one package |
| POST | `/packages` | `packages:write` | make one |
| PATCH | `/packages/{id}` | `packages:write` | change one |
| DELETE | `/packages/{id}` | `packages:write` | delete one (one in use is not deleted) |
| GET | `/websites` | `websites:read` | list (filters `account`, `kind`, `externalId`) |
| GET | `/websites/{id}` | `websites:read` | one website |
| POST | `/websites` | `websites:write` | make one, yours or an account's (`account`); answers its job |
| POST | `/websites/{id}/deploy` | `websites:deploy` | deploy from its git repository; body `build`: `true` build now, `false` only fetch, left out the panel decides; answers its job |
| POST | `/websites/{id}/restart` | `websites:deploy` | restart its app (Node.js, Python, Java) |
| GET | `/websites/{id}/env` | `websites:read` | the **names** of its environment variables |
| GET | `/websites/{id}/env/values` | `websites:env` | their **values** (secrets; powerful) |
| GET | `/websites/{id}/usage` | `usage:read` | one website's bytes and requests this month |
| GET | `/websites/{id}/transfer/preview` | `websites:transfer` | what transferring it (`to` an account or `owner`) would do; changes nothing |
| POST | `/websites/{id}/transfer` | `websites:transfer` | transfer it as the preview said; body `to`, `confirm` (its short name), `from`; answers a job |
| GET | `/jobs/{id}` | `jobs:read` | follow a job |
| GET | `/jobs/{id}/log?tail=100` | `jobs:read` | last lines of its log |
| GET | `/webhooks` | `webhooks:read` | webhooks this key made (all of its holder's with reach `all`); never a secret |
| GET | `/webhooks/{id}` | `webhooks:read` | one webhook |
| POST | `/webhooks` | `webhooks:write` | add one: `url` (https), `events` (or `["*"]`), `description`; `secret` answered once |
| PATCH | `/webhooks/{id}` | `webhooks:write` | change address, events or `enabled` |
| DELETE | `/webhooks/{id}` | `webhooks:write` | remove it |
| POST | `/webhooks/{id}/roll` | `webhooks:write` | new secret, answered once; old one signs beside it for 24 h |
| POST | `/webhooks/{id}/test` | `webhooks:write` | send a `ping` now |
| GET | `/webhooks/{id}/deliveries` | `webhooks:read` | last 30 days of deliveries (`state`, `limit`) |
| GET | `/webhooks/deliveries/{id}` | `webhooks:read` | one delivery |
| POST | `/webhooks/deliveries/{id}/retry` | `webhooks:write` | send one delivery again |
| GET | `/apikeys/whmcs.zip` | (for a person who makes keys: the owner or a reseller) | SixPanel's WHMCS server module as a zip |
| GET | `/usage?month=YYYY-MM` | `usage:read` | every account it reaches, with the month's bandwidth, requests, CPU, memory, AI tokens, `overLimit`; `format=csv` for CSV |
| GET | `/server` | `server:read` | version, machine, load, counts |
| GET | `/openapi.json` | (send the key) | OpenAPI 3.1 description of the whole API |

Package example (limits in MB and per cent):

```bash
curl -X POST "$SIXPANEL_API/packages" -H "Authorization: Bearer $SIXPANEL_API_KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"name":"Starter","kind":"user","limits":{"websites":3,"diskMb":10240,"bandwidthMb":102400}}'
```

## Tia and API keys

Tia can **list** keys (name, prefix, scopes, expiry, last use) and **revoke** one on a card the user approves: the quick way to stop a key that leaked. She never **makes** a key and never sees one; a key pasted into a chat reaches her masked (`spa_<id>_****`).

## If it fails

- **404 on every call:** wrong or revoked key, wrong host, or the entry code was put in the path (it must not be). Check `GET /me` first.
- **Certificate error:** the panel has no domain; use `-k` against `https://<server address>:<panel port>` for a manual test, and ask the user to set a panel domain (**Security → Access**) for real integrations.
- **`scope_missing`:** read `details.scope`; ask the user for a key that has it. Do not try other endpoints to get around it.
- **`429`:** wait `Retry-After` seconds.
- **`409` with an Idempotency-Key:** the first request is still running; wait and retry with the **same** key.
- **`422` with an Idempotency-Key:** you changed the body under the same key; make a new key only if this is genuinely a new request.
- **Lost a generated password:** call `POST /accounts/{id}/password` again.
- **Lost a key:** revoke it and make a new one; nobody can show it again.
- **Panel unreachable:** `sudo sixpanel api-key revoke <id>` still works with the panel stopped.

## Ask the user first

- Before making a key, and which preset, reach, address list and expiry it gets. Never ask them to paste the key into chat.
- Before any `accounts:*` or `packages:write` change, `websites:env` (reads secrets), `accounts:sso`, `accounts:password`.
- Before revoking a key or deleting a webhook or package.
- Before suspending an account (its websites show the suspended page).

## Limits and facts

- Base: `/api/v1`; version header `Sixpanel-Api-Version: 1`.
- Rate: 120 reads, 30 changes, 10 creations per key per minute.
- Idempotency window: 24 hours. Webhook retries: 10 over 3 days; receiver must answer within 10 s; signature tolerance 5 min.
- Webhooks: up to 10 each; https and public addresses only.
- SSO link: one use, 60 seconds.
- Default key expiry: one year. Replaced key keeps working 24 h.
- Deleting an account, moving an account and transferring a website need the **powerful** scopes `accounts:delete`, `accounts:move` and `websites:transfer`, which no preset holds. Ask the user before making a key with them, and before every such call.
- Keys are **not** carried by a server migration: make new ones on the new server.
- Every change a key makes, every read of a website's secrets and every refusal is on **Activity** under **An API key**.
