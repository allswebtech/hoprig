# Prove it works

Use for: checking that a change really works before anyone calls it done, in any stack: a fix, a feature or a release.

Done means proven: by checks that ran in this session, and by output and pictures you read yourself. A skip is a
skip, never a pass. How a screen looks is the skill ui-ux-design's check; a security question is the kit's
`security.md`.

## Size the job first
Say the size, the changed flows and the checks you will run in one line, then keep to that size.

| Size | For example | Scope |
|---|---|---|
| One line | a typo, one condition, a config value | steps 2, 3 and 6 for that line; the whole suite only when other code calls it |
| Feature | a feature, or a fix across several files | all steps, for each changed flow |
| Release | a release, or a whole app (such as one rebuilt by the kit's `rebuild.md`) | all steps for every flow, from a written test plan, on every platform the project ships |

## Procedure
1. **What changed and what proves it.** Read the diff. Write the changed flows (what a user or a caller does, from
   start to end) and the check that proves each one. Find the project's own checks in its files: its rules for
   agents, its README, the scripts of its manifest (`package.json`, `Makefile`, `pubspec.yaml`, `pyproject.toml`,
   `composer.json`) and its CI workflow, which says what green means here. Use the commands as the project writes them.
2. **The project's own checks, the narrow ones first.**
   - The tests nearest the change first (its test file, or the runner's filter by name or path), then lint and
     types where the project has them, then the whole suite. Start the whole suite in the background and do steps
     3 and 4 while it runs, unless both need the same port or database.
   - A bug fix gets a test in the project's own framework, where its tests can reach the fault, that fails without
     the fix and passes with it. See it fail once: before the fix, or with the fix set aside.
   - Read the counts, not only the exit code: 0 tests run, "no tests found", or more skipped tests than before is
     not a pass.
   - A failing test the change does not touch: run it once on the base commit (in a separate worktree). It fails
     there too: it is not from this change; name it in the report and leave it. It passes on a second run with no
     change: it is flaky; report both results.
   - Then `hoprig check`. It reads the change for leftovers, secrets and copies, and says passed, failed or not
     checked per line. Where Hoprig knows the project's test command, `hoprig check` runs that suite too: then it is
     the whole-suite run of this step, not a second one. With a preview running, `hoprig check --look <its address>` also reads its page errors and
     failed requests. Copy its lines into the report as they are.
3. **A real run** of the changed thing, the way its user meets it:

   | Kind | The real run |
   |---|---|
   | Web page | a real browser at 393 by 852 and at 1280 by 800; the console and failed requests read |
   | Mobile app | an emulator or simulator; with neither here, a widget or UI test of the changed screen |
   | Command line | the command as a user types it: its output and its exit code |
   | Server or API | real requests to the running server: the status, the body and the server's log |
   | Library | a short script that uses the package through its public entry, as a caller would |
   | Job or migration | a run on a copy of realistic data; a second run where it must be safe to repeat |

   - **Browser runs, lightest first** (Hoprig's measurement of 19 December 2026: one 6-step form flow on a local
     page through each driver, tokens as characters / 4). A known flow: a Playwright script (about 155 tokens, the
     script and its one result line). Exploring a page: a text snapshot (agent-browser's `snapshot -i` with its
     SKILL.md: about 980 tokens; Playwright's `ariaSnapshot()` in a script costs no tool definitions). A browser MCP
     only when the user asks for one (Playwright MCP 0.0.88: about 5,900 tokens, 5,460 of them its 25 tool
     definitions on every turn). A picture only for a question about the look, one per state.
   - **Many pages, text only** (a crawl, routes that must answer with content): Lightpanda, where it is installed,
     read the same text of 50 pages 1.8 times faster (0.62 against 1.12 s) with half the browser memory; it applies
     no stylesheet, so visibility, layout and pictures stay on Chrome's headless shell. Obscura is not used: it
     reported an uncaught page error as a console message and missed the console error of a script that did not
     load.

   Start only the servers, emulators and browsers this run needs. When the check is done, stop each one you
   started, and never one you did not start. Everything runs on this computer with test data: never against
   production or another person's account.
4. **Walk each changed flow three times**, to its end: once with realistic data (real-looking names, long text,
   many rows, the product's longest language and right to left if it has them), once empty (no data, first use)
   and once failing (wrong input, a server error, no network, no permission). Each walk ends in what the user
   should see: the result, an empty state, or an error in plain words with nothing typed lost. A command or an API
   gets the same three: real input, no input, and bad input with a clear message and a non-zero exit code or an
   error status.
5. **Read the evidence yourself.** Open each picture and look at it: text cut off or overlapping, wrong or missing
   data, an error message, the main action out of view on the phone. Read the summary lines and the first failure
   in full. If you cannot view pictures here, the look is not checked: say so.
6. **Report**, in this shape:

   ```text
   Ran:          <command>  ->  <its summary line, copied>
   Real run:     <what, where, which sizes>  ->  <what you saw>
   Flows:        <flow>: data ok, empty ok, failing ok (or the fault)
   hoprig check: <its lines>
   Not checked:  <what> (<why>)
   ```

   Every line comes from a run in this session. "Should work", "probably" and "looks fine" are not results: run
   it, or put it under Not checked.

## Stop rules
- A fault: fix it, run the narrow check, then everything the fix touches again. The same fault after two rounds:
  stop and report it with what you tried, instead of circling.
- Never delete, weaken or skip a test, mark it as expected to fail, or change an expected value to match a wrong
  result, to get green. A test that checks behaviour the user asked to change is updated, and the report names it.
- No new test framework, test tool or browser download without the user's yes: use what the project and this
  computer have. No way to run a part here (no browser, no emulator): that part is not checked.
- Keep to the change. A fault you see elsewhere goes in the report as "Seen, not fixed".

## Examples
- "Fix the date on the invoice page" (one line, in a formatter other pages call): a formatter test that failed,
  then passed; the module's tests, then the whole suite ("1,204 passed, 0 failed"); the page read at both sizes;
  `hoprig check` lines copied.
- "Add `--json` to the list command" (feature): run on real data (the output parsed as JSON), in an empty folder
  (`[]`), and with a wrong value (a plain message and a non-zero exit code).
- "Add CSV export to the reports" (feature): the suite, then a browser run through webapp-testing: 2,000 rows (the
  file opened and read), no rows (the empty message), the server stopped (a plain error); the dev server stopped.
- "Is the release ready?" (release): a test plan of all 14 flows through replica-test, the whole suite on each
  platform in CI, 2 faults fixed, 1 reported after two rounds. Not checked: payment end to end (no test account).

## Companions
The kit's companion rules hold (its SKILL.md). Here also: a framework, a tool or a download a companion would add
waits for the user's yes, and a companion that says to stop when something is missing does not stop this check (do
that step without it). Name in the report the files a companion wrote into the project.

| Catalog id | Step | Purpose |
|---|---|---|
| webapp-testing | 3 to 5 | scripted browser checks of a local web app: clicks, screenshots, console logs |
| next-dev-loop | 2 to 5 | a Next.js app's dev loop: what the framework and the browser say about the running app |
| flutter-widget-test | 2, 3 | widget tests of a changed Flutter screen, also the real run when no emulator is here; in the session as flutter-add-widget-test |
| replica-test | 1, 4 (release) | a test plan with edge and failing cases for every flow, and bug reports in one shape; where it asks for a flow map of its own, give it the flows from step 1 |

Run `hoprig skills kit prove` to see which are installed here and how to add the missing ones; never install one yourself.
