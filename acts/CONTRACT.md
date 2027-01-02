<!-- Generated from tia-core 0.4.0. Change it there, not here. -->
# The acts contract (tia-core 0.3.0)

How a product's assistant can do everything the product can: not from a list of tools typed by hand, but from the
product's own acts. An act is anything a person can do in the product: a changing route, a read route, a command, a
built-in skill, an in-process step. The product writes ONE row for each in its acts file (`acts.schema.json`); the
answer for each row is computed from seven facts; the assistant reaches every row through three catalog tools
(`tools/CONTRACT.md` section 13). `node bin/check-acts.mjs acts.json [registry.json]` checks every rule marked
"checked: <rule>". A rule marked "checked by review" is read by a person in the pull request that changes a row or
the server's checks. The sentences with words in capitals below are the contract.

## 1. Every act has a row

- Every act a person can do in the product MUST have ONE row in the product's acts file, and a row MUST NOT outlive
  its act. A row's id is unique and so is its source (the method and path, the command, the skill folder or the
  function the product's census matches). An act id is never the name of a catalog tool (`look`, `find_acts`,
  `do_act`, `plan_acts`: the one list `CATALOG_TOOL_NAMES` of `lib/answers.mjs`). The product's own census test
  builds the list from the code; with that list (`--census`) a missing row and a dead row are findings. (checked:
  act-every, act-shape for the file's shape and an id that is a catalog tool)
- A product MUST have three tests of its own: the census (the code's list equals the rows), a dry do_act for every
  row against its fake or real server that gets the derived answer, and the bytes of its eager tool array and its
  prompt under the numbers of its profile. The file names them. (checked: act-census on the declaration; that they
  pass by the product's own run)

## 2. The four answers and the seven facts

- Every row MUST get exactly one of four answers, DERIVED and never typed: read (she reads it now), alone (she does it
  now when the owner switched acting alone on, otherwise it is a card), card (she stages a card, he taps once, the
  product runs it with his login), open (she opens the exact screen at the exact item and says the one press; she
  never says I cannot). A fifth value, none, is only for a row of kind not-an-act (a hook, a router, a program's own
  door) with a one-sentence why, and it carries nothing of an act: no facts, input, pick, cap, tool, undo, raise,
  phrasings, created, plan_ref, idempotent or approval. (checked: act-answer for none with its why and the
  fields it never has, act-level for a typed answer)
- The answer MUST come from seven facts by ONE function, the reference `levelFor` of `lib/acts.mjs` (pinned for every
  combination in `level-table.json`): never is a class: open; reads and not spends, seen, other: read; own, undo
  true or remake, and not spends, seen, other: alone (spoken, and undo not true: card); everything else: card. A
  product's own function MUST give the same answer for every combination. (checked: act-facts for the facts of a
  row; the product's own equivalence test against `level-table.json`)
- The facts are reads (only reads), own (changes only the product's own state on this computer), undo (true: one
  press takes it back; remake: only makes again what the product makes; false), spends (usage or money), seen
  (another person, client or session sees it, or it leaves the computer; also when it interrupts something a
  session or client uses: a gateway or add-on start, stop or restart, a dashboard restart), other (another
  computer) and never (a class or none). Every row MUST carry all seven, each in its set. (checked: act-facts)
- At the call the server MUST look up facts itself (a paid provider, another computer, a session she did not start,
  spoken) and MAY only turn facts ON (`raiseFacts`): the model's words never lower an answer, and a row's `raise`
  lists only facts the server can turn on. (checked: act-raise on the declaration; the server's lookup by review)

## 3. The never classes

- The never classes are closed and the same in every product: sign-in (sign in or out, keys, passwords, tokens),
  credentials (the credentials folder and every secret path), open-out (open to the internet), pair (add, link or
  remove a computer, trust a host key), delete-work (delete projects, repositories, branches, files, accounts,
  keys, history; reset or force a git tree), her-rights (her level, cap, providers, the alone switch, permission
  modes, bypass, hands off, auto-installs, confirming a card). A product MAY map its own words onto them and MUST
  NOT add a class that lowers a level. A never row says in one sentence why, and no tool does it: she opens the
  screen. (checked: act-never)
- Every row MUST name the screen of the product and the one press (at most 60 characters). An open answer returns
  the screen, the focus (the item id) and the class sentence; a read or card row carries them as the fallback when a
  call is refused. (checked: act-open)

## 4. Input, result, undo

- Every row that takes arguments MUST carry its input as ONE strict JSON Schema (`additionalProperties` false at
  every level, every value bounded) or name the route's own schema the product exports; never a tenant, role, price
  or secret field (`tools/CONTRACT.md` section 4 applies to acts). (checked: act-input)
- Every read row MUST name the fields kept from the answer (`pick`, at most 40) and the cap (at most 4,000
  characters per fact). A read whose answer holds a field of the secret class (key, token, secret, password,
  cookie, authorization, verifier, device code, private key) and cannot be picked without it MUST be open, not
  read. (checked: act-result)
- A card or alone row whose undo is true MUST name its undo act, and the undo act MUST be a row. (checked: act-undo)

## 5. The catalog and the server

- A product MUST reach its rows through the three catalog tools find_acts, do_act and plan_acts; every eager tool
  action MUST be a row too, with the same act and the same answer; a new row is reachable with no new tool. (checked:
  act-catalog)
- On every call the server MUST: look the act id up as a row and compute the answer again from the row's facts and
  the facts found for this call; validate the arguments against the act's strict schema, never coerced; refuse a
  never row before any work with the same open answer every time; call the route through the product's own door
  with the same checks as the owner's page, as Tia and never with the owner's token; run a card only from his tap
  with his login; compare the before-hash of the shown state at the tap (stale: no act, a new card); treat the card
  id as the idempotency key and never retry a confirmed act blindly; count every spending call against the owner's
  daily cap; return only the picked fields, drop secret-class fields, fence outside text and enforce the cap in
  code; write one audit line (when, actor, door, tool, act id, masked input, outcome); and hold the guard limits
  of `guard/limits.json`. Each is also a case of the product's own eval. (checked by review)

## 6. Finding an act: the role filter, the search, the held-out sets

- A product's search MUST see only the rows the caller's role may use: on every call it builds its index from the
  caller's own allowed rows (the same filter the server applies to run an act), never from every row filtered
  afterwards, so an act outside the role is never returned, never counted in the scores and never named in the
  closest group; an unknown act and an act outside the role get the same answer, in the same time. The registry's
  find_acts says so (`search`: `role_filter` "before", `same_unknown`, `second_pass`), which `bin/check-tools.mjs`
  holds as its rule find-role; the port is held by `bin/check-search.mjs`, whose fixture holds queries with forbidden
  acts and the scores of the filtered index. (checked by review)
- Every act row of a `tia-acts-0.3` file MUST carry `phrasings`: at least one English and one Hinglish or Hindi way a
  person asks for it, three in all, none twice after normalisation, none the row's own line. A 0.2 file may leave
  them out; when it has them they are held to the same rule. (checked: act-phrasings)
- The reference search is `findActs` of `lib/search.mjs`, with its data in `search-table.json`. It normalises text
  (camelCase split, Latin diacritics dropped, lower case, stop words dropped, the alias table of Hinglish and English
  domain words, a five-rule stem; a word with an everyday meaning is never an alias of a money or cancel word:
  wapas, vapas, wapis and vapis are return, never refund; band, rok and roko are not cancel; kam is not lower; rate
  and dam stay themselves), scores BM25 (k1 1.2, b 0.75) over the id, area (the group), words (the
  keywords), phrasings and the one line, weighted 3, 2, 2, 1, 1, ranks by score and then id, and returns the top 5.
  On zero hits it runs the second pass in the same call (every indexed word a query word of four letters or more
  starts, is started by, or is one edit from); on zero hits again it returns the caller's groups and the three
  nearest acts of the closest group, or none. A product's port MUST give the answers of `search-fixture.json`:
  the same tokens, the same pass, the same ids in order, scores within 0.000001, the same groups and closest: the
  product's test runs `bin/check-search.mjs --answers` on its port's output, and the core's own test holds the
  reference to the fixture. (checked by review)
- A product MUST register its held-out search sets in its profile (`heldout`: name, the frozen `test` half and its
  `test_sha256`, the `dev` half), each half a file of `heldout.schema.json`. The queries are written by someone who
  never saw the tool text (from the screens alone) or taken from real traces; the test half is read only by the
  gate, and a test query MUST NOT be a phrasing of any row. The product's gate runs `bin/recall.mjs`, whose
  findings heldout-frozen, heldout-leak and heldout-split are the machine's part; a held-out entry that is not
  { name, test, test_sha256, dev } of strings, a case that is not an object, or a heldout that is not a list is a
  heldout-shape finding, and a profile, acts file (rows a list) or roles file (each role a list of act ids) of the
  wrong shape exits 2 with what to fix, never a crash. (checked by review)
- The recall bars are fixed and only rise: top-5 recall at least 90% overall and at least 80% in every group on the
  test half, and 100% on the security cases; an act outside the role is never returned in any case, in the hits or
  in the closest group. Only a case with a wanted act counts for recall and for its group (a group alone is never a
  free hit); an empty set has no rate, never 100%. A test half MUST hold at least one recall case, one security case
  and three cases in every group it measures, or the gate fails with recall-min. A product MUST meet them before a
  door uses find_acts: `bin/recall.mjs` exits 0 in the product's gate. (checked by review)

## 7. Plans: step references

- A plan step MAY take an id that an earlier step creates as the WHOLE value of a top-level argument:
  `{"$step": n, "field": "<key>"}`, n from 1. A reference MUST point backwards (n smaller than its own step), to a
  write step (reads false and never none, as for act-plan: a read or a never row creates nothing), to a key that the earlier act declares in `created`, through an argument this act lists in
  `plan_ref` naming that act and key; it is never inside a string or a nested value. The server checks every
  reference at staging (`checkPlan` of `lib/plan.mjs`), fills it at execute from the earlier step's own result
  (`created`, never message text, the declared type checked) BEFORE the act's strict parse, and stops the plan before
  the step when the value is missing or of another type. Every argument key, at every level, is a plain key (a
  letter, then letters, digits or _) and never `__proto__`, `constructor` or `prototype` (`step-key`); a port builds
  the resolved args without a prototype (or as a map) and defines each key, never assigns it. A product's port MUST give the answers of
  `plan-fixture.json`: the product's plan tests run `bin/check-plan.mjs --answers`, and the core's own test holds
  the reference to the fixture. (checked: step-shape, step-key, step-back, step-write, step-created, step-planref, step-act; that the server fills it at execute by the product's plan tests against `plan-fixture.json`)
- A plan step MUST NOT be an approval act: a row marked `approval` (a price, a refund, a payout, a policy, an
  outbound send, or a profile exception kept at its own card) or any write that spends. `checkPlan` refuses it at
  staging; the plan is cut there and the act gets its own card. (checked: step-approval)
- A row's plan fields MUST hold: `created` and `idempotent` only on a write row; `created` keys plain (never a
  secret-class name) of type number, uuid or slug; every `plan_ref` names an argument of the row's input and a write
  row's `created` key; a file with an idempotent row names the product's test that runs each such row twice with the
  same key (`census.idempotent_test`). A plan resumes past a step whose outcome is unknown only when that step's act
  is idempotent. (checked: act-plan)

## 8. Exceptions a product keeps

- A product that keeps an act differently from a rule of the core MUST list it in its profile (`exceptions`: id,
  rule, scope of tool names or act ids, reason, the owner's decision); `check-acts` and `check-tools` with
  `--profile` print a finding an exception covers as excepted and fail on every other. Only four rules may be
  excepted: `r2-approval` (the reason says "same approvals as the UI, never fewer", and the tool or row is a card),
  `risk-r3` (the reason says "never in a plan", and it is a card), `act-never` for the class her-rights only, and
  `act-catalog` for a row of no never class. An exception covers only the kind of finding its rule names: an
  `act-never` exception only that the row is kept as a tool (with the act-catalog finding of that kept tool), never
  a missing why or an undo; an `act-catalog` exception only a row's answer against its tool's level, never a tool
  missing from the registry. A scope name covers its own row and the paths below it exactly, never a longer id it is
  a prefix of; `tools.<t>.actions.<a>` is row `<a>` when `<t>` is a catalog tool and action `<a>` of tool `<t>`
  otherwise, and a row is held to the level of its own tool action. A secret, a sign-in, credentials, an input
  carrying authority, the shape of a file and the tool array are never excepted. A scope names the rows a catalog
  tool runs, never the catalog tool. An exception with a problem of its own (an id that is not a short name in
  capitals, a missing field, an unknown key, a reason too short, among them) excepts nothing, and each problem is one
  act-exception finding, never also a profile-shape one. A row that an `r2-approval`, `risk-r3` or `act-never`
  exception keeps at its own card (its id or its eager tool's name in the scope) MUST carry `approval: true`, so that
  `checkPlan` cuts a plan at it (step-approval). Both checkers validate the rest of the profile against
  `profile.schema.json` with `--profile` (profile-shape). (checked: act-exception)

## What the machine does not check

The checkers read the acts file, the registry, the profile and the held-out files. It does not read the product's code: that the census list is
true, that the facts of a row describe what the route really does, and that the server does the checks above are
the product's own tests and the reviewer's work. A row whose facts are wrong gets the wrong answer: the facts are
the part of a pull request that is read twice.
