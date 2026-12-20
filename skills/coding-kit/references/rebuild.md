# Rebuild an app

Use for: the user's own app that does what an existing app does, rebuilt clean-room under the user's own name and look.

A new look alone, or one screen, is the skill ui-ux-design. This file covers the whole product.

## The rules
They hold at every step, and over any companion.
- **Only public sources and the user's own account.** Public: the product's site, help center, pricing page,
  changelog, store listing, public videos and public API docs. Never sign in to anyone else's account, get past a
  paywall or a login, scrape against a site's terms or in bulk, record network traffic, read its code bundles, or
  unpack or decompile the app.
- **The terms first.** Before the user's own account is used, check the product's terms. If they forbid using it to
  build a competing product, say so and use public sources only.
- **Take nothing it owns:** no code, brand name, logo, text, images, content or exact screens. Rebuild what it does,
  and write every line, label and asset fresh. Its content, its users and its partner deals cannot be rebuilt: mark
  them out of scope.
- **Official public APIs only, with the user's own keys.** Never the original's private endpoints.
- **Accounts, keys, domains and payments are the user's steps.** Say what to create and where. Never sign up, buy, or
  type a password, a card or a live key.
- **Screenshots of the original and of the user's account are reference only:** out of git and out of the product.
- **Never invent or fake reviews**, quotes, ratings or counts, and post none.
- **Launch and deploy happen only after the user's yes:** both are seen by others and hard to undo.

## Procedure
1. **Scope.** The app, one platform (web, iOS, Android or desktop), the core loop (the one flow its users pay for),
   who the user's version is for, and the stack when the project has none: propose all of them in one question.
   Then say the size in one line: screens, flows and the hard parts (payments, sync, realtime, offline,
   integrations). Too big for one go: the core loop is the first milestone, and the rest a plan made with the skill
   plan-work.
2. **Study** what it does, by the rules above. Write one map, in your own words, where the project keeps its docs:
   - screens with IDs (S01, S02 …): purpose, main parts, the states seen (empty, loading, error, no permission);
   - flows with IDs (F01 …): the goal, the screens in order, the clicks of the happy path (the number to beat), the
     edge cases;
   - the data model it implies: things, fields and links, each marked seen or guessed;
   - the parity list: one row per feature, must, should or could, and its state in the build (no, partial, yes, or
     skip with a reason).
3. **Plan the stack, data and API** in one short note. The stack of step 1, or common managed parts: one database, no
   microservices, one line of why for each choice. Tables: an owner on every row a user owns, a constraint for each
   rule the data must keep (one booking per slot), one access rule per table. Routes by flow: who may call each, its input and output; then
   webhooks and timed jobs. Name the hard parts (time zones, retries, races, rate limits). Build order: the core loop
   end to end, then must, should, could.
4. **Design** with the skill ui-ux-design: the screens, the flow and the design file. Its research and copying rules
   apply to the original like any other product. Our own palette, fonts, icons and words from the first screen.
5. **Build screen by screen, with tests.** First the shell (routes, layout, tokens, seed data), then the core loop end
   to end, then each screen in the plan's order with all its states. For each screen: build it fresh from the map, add
   its tests, mark its rows in the parity list. The backend (sign-in, data, payments in test mode, email,
   integrations) follows the kit's `security.md`. Stuck on how the original behaves: use it as a user (a help
   article, a public video, the user's account), never its code or its traffic.
6. **Prove it** by the kit's `prove.md`: each flow's happy path and edge cases, and a second user who sees none of the
   first user's data. Test our app only: never load, script or probe the original's servers.
7. **Parity, then better.** Every must-have done, and each flow walked in both apps (steps, errors, what is
   remembered): ours by its tests and a real run, the original only by hand, as a user, on its public pages or the
   user's own account, at a person's pace and never by a script. Then read real public reviews of the original (app stores, review sites, forums), low ratings and
   recent ones first, and note each complaint with its link. Count the reviews and the sources: a theme from fewer
   than three reviews or from one source is thin. Propose the top fixes by evidence and cost in one list; the ones the
   user picks go into the parity list as our own rows, and are built.
8. **A name and look of its own.** Names not near the original's in sound, look or meaning, each with its checks
   (trademark, domain, app stores, social handles) marked "to run" until someone has run them. A screening is not
   legal advice. A primary colour from another colour family than the original's, a logo brief that shares no shape
   with its logo, and our own words. Then search the code, the assets and the store text for the original's name,
   domains and colours until nothing is left.
9. **Launch and deploy, only after the user's yes.** Ask with the checks in hand: the tests pass, every must-have is
   done, the search of step 8 is clean. The landing page and the store listing carry no invented testimonials, user
   counts, ratings or press logos, no quotes from the original's reviews, and nowhere the original's name. The user
   buys the domain, makes the production accounts and enters the live keys: write the exact records and steps.

The report adds the parity list's state (must-haves done of total) and what stays out of scope.

## Example
- "Build my own version of this booking app, web first": one question (web; a guest books a slot; for small
  studios; the project's stack); the map from its help center, pricing page and store listing (12 screens, 5 flows,
  4 things in the data model, 31 parity rows); the core loop built and proved first; 140 linked reviews read, 3
  fixes picked by the user (a flat price, text reminders, a time-zone check); a new name with its checks marked "to
  run"; the deploy waits for the user's yes.

## Companions
This file is complete without them. When a companion is among this session's skills, read its own SKILL.md and use
it in the step below, the way that SKILL.md says today. This file's rules still hold. Not installed: work without it,
and say in the report that the user can add it.

They are the Replica pack, eleven skills that read each other's notes. When replica-recon is installed, the map of
step 2 is its notes, where its SKILL.md puts them, so the later ones find it. Some have Python 3 helpers, as their
SKILL.md says: without Python 3, do that part by hand and say so; never install Python yourself. Their copies of the
original's screenshots stay out of git.

| Catalog id | Step | Purpose |
|---|---|---|
| replica-recon | 1, 2 | the scope questions and the map: sources, screens, flows, components, data model, parity list |
| replica-architect | 3 | the stack, the schema and the routes from the map, and the build order |
| replica-design | 4 | the original's system measured into roles, scales and component specs; ui-ux-design's checks decide |
| replica-build | 5 | the shell, the core loop end to end, then each screen with its states |
| replica-backend | 5 | sign-in, access rules, payments in test mode, email, integrations by official APIs |
| replica-test | 6 | a test plan from the flows, end-to-end tests, bugs by severity |
| replica-diff | 7 | the parity score, and a layout comparison of screenshots that leaves colour out |
| replica-entrepreneur | 7 | real reviews ranked into complaints, missing features and a fix list |
| replica-brand | 8 | names with their checks, a new palette, a logo brief, the search for leftovers |
| replica-launch | 9 | the landing page, pricing and the store listing |
| replica-deploy | 9 | the checks before going live, production set-up and the domain's records, after the user's yes |

Run `hoprig skills kit rebuild` to see which are installed here and how to add the missing ones; never install one yourself.
