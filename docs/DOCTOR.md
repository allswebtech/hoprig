# Doctor and updates

`hoprig doctor` checks this computer and fixes what it safely can. `hoprig update` brings what this computer uses up
to date, one part after another. Both also work from a Claude Code session, as `/hoprig doctor` and `/hoprig update`.

## hoprig doctor

```sh
hoprig doctor               # look, fix what is safe, ask once for the rest, then look again
hoprig doctor --check       # only look
hoprig doctor --json        # only look, as JSON
hoprig doctor --fix         # fix what is safe, also without a terminal
hoprig doctor --fix --yes   # the same, and yes to every fix that needs one (or name them, then only those: --yes <ids>)
hoprig doctor --all         # every check, not only the problems
hoprig doctor --offline     # no network lookups
```

Its first line has one mark for each part this computer uses: Hoprig, TRouteAI and Claude Code. TRouteAI is there
only when this computer uses it: a provider here goes through it, other computers use it through this one, it ran
here in the last 30 days, or a provider here uses the one on another computer (then that computer is named). A line
about the computer itself (its operating system, disk, memory, swap or clock) marks none of them. Under the first
line are only the problems, each in one of three groups:

- **by itself**: Hoprig can fix it safely. A fix that restarts the dashboard waits for a quiet moment (in a terminal,
  Ctrl+C stops the wait), and it never runs from inside the dashboard, such as its terminal or an App chat.
- **needs your yes**: it asks once for all of them (`[Y/n]`, Enter is yes).
- **only you**: Hoprig cannot do it; the line says the step to take.

In a terminal, `hoprig doctor` fixes the first group, asks once about the second, shows the third, and then looks
again. Without a terminal, or with `--check` or `--json`, it only looks and changes nothing. Its exit code is 1
while a check fails (`✗`), else 0.

What Claude Code's own `claude doctor` finds is shown, not fixed: open Claude Code and type `/doctor`.

## hoprig update

```sh
hoprig update --check     # only look: what is new; installs nothing
hoprig update             # everything this computer uses, in order
hoprig update --now       # do not wait for a quiet moment
hoprig update --last      # the log of the last update
```

The order is TRouteAI (when used), Hoprig, the link helper (when used), Claude Code (only when Hoprig is its
updater), OpenCode and Codex. Each step waits for a quiet moment, when nothing it would cut is working. `--now` does
not wait; when that would cut a working chat turn it asks first, in a terminal only. `--now` while an update of the
same items waits for its quiet moment makes that update go now (after the same question); while a step runs it is
refused. Each step checks that the new
version runs and puts the old one back when it does not. No step depends on another one, so a step that fails or has
to wait does not hold the others: the rest goes on. An update that was put back is not tried again by itself:
Automatic leaves out exactly that version, a newer one goes by itself, and Update now (or Update on Health) tries it
again. TRouteAI is switched in when no session here that uses it is working (from TRouteAI 1.2.0 also when no request
runs through it). TRouteAI and Hoprig look once more after their install, since it can take minutes: TRouteAI before
the copy of its database and its stop, Hoprig before its restart. TRouteAI looks at the sessions here a last time right
before its stop: when one that uses it is working, nothing is changed and the step waits.

Anyone who can reach TRouteAI (another computer, an open page of it, anyone at its address) can keep its count of
requests up for ever. So an automatic update of TRouteAI that has waited a day for its quiet moment goes when no
session here is working through it and no other computer has used it through this dashboard for 20 seconds, and
**Home → Needs you** says how long it waited and why. Requests that come in during its stop of a few seconds wait for
it; one that TRouteAI is still answering when the stop begins gets up to 7 seconds to finish, and a longer answer is
cut: an answer to a caller that reaches TRouteAI by its own address (not through Hoprig), or one to another computer
through this dashboard that still runs after the 30 seconds the update waits for those.

Unless you chose otherwise in **Settings → Version and updates**, updates come by themselves at quiet moments. Hoprig,
TRouteAI and Claude Code (when Hoprig is its updater) wait until a version newer than the installed one has been known
on this computer for 24 hours; then the newest version known at that moment is installed, also when a still newer one
came out in those 24 hours. An update you start does not wait for that.
More on updating: [Install, Update](INSTALL.md#update).

## Health on the dashboard

**Computers → this computer → Health** opens with one card. Its first line says **Everything works**, or how many
things need your yes and how many only you can do. Under it are at most three problems, each with its group, and two
buttons that are shown only when they have something to do: **Fix** runs the fixes Hoprig makes by itself and then
shows one sheet with the ones that need your yes; **Update** starts the update. Below the card are three folds:
**All checks**, the same checks as `hoprig doctor --check --all` at that moment, each problem with its own Fix or the
line to type; **Gateways**, only on a computer that uses a gateway of its own; and **Load, memory and disks**. Another computer's Health shows the same card from that computer's own answer; an older
Hoprig there shows its checks as before. A tool that Setup's Fix installs (pnpm, say) needs your yes on Setup and on
Health alike, and after that yes Health's Fix runs Setup's Fix for it.

The dashboard also looks by itself, 2 minutes after it starts and then every 6 hours, and then makes the fixes of the
first group: a fix of something broken at once, one that restarts something in use only when no work uses it (else at
its next look). It never starts or restarts its own background service by itself, since that ends a dashboard started
in a terminal: **Fix** on Health and `hoprig doctor` do that. The other two groups are never run by themselves: they wait in **Home → Needs you**. Each fix writes
one line in **Work → Activity**. A fix that fails twice in a row is not tried again until the dashboard starts again,
and Needs you shows it with what it said. The switch **Fix at quiet moments** in **Settings → Version and
updates** turns this off.

## In a Claude Code session

With the `hoprig` skill installed (`hoprig skills add hoprig --user`), type `/hoprig doctor` or `/hoprig update`.
The coding tool runs the doctor's look, tells you in a few lines what is wrong, fixes what is safe, asks you once for
the rest and says what only you can do; or it shows what would update and updates on your word. In an App chat it
does not start the update itself, because Hoprig's own step waits until that chat's turn has ended: it points you to
**Update** on Health instead. Claude Code's own `/doctor` stays its own command.

The skill itself is one of the doctor's lines, under Hoprig: **Hoprig's skill** says when the copy in your skills
folder is an older Hoprig's. A copy nobody edited (it equals the skill as an earlier Hoprig shipped it, also when your
skills folder is shared with another computer and came with that computer's copy) is brought to this version by
itself: at the end of an update of Hoprig (the new version does it right after its switch, and the update's last
lines say so once), by `hoprig doctor`, by **Fix** on Health and by the dashboard's own look. A copy that lies in a
git repository, its links resolved (such as a skills folder linked into an AI brain kept in git), is not changed by
itself: each computer would get uncommitted changes. Its line says "it is in a git repository, so Hoprig does not
change it by itself: run the command there once and commit"; your other computers then get it through git. A copy
you edited asks once, and so does one you went back to with Undo, on the computer where
you used Undo (also after a later Hoprig); another computer that shares the skills folder brings it up to date by
itself. Any copy also asks once while Undo keeps one with your changes: Undo keeps one copy, and a refresh would put
the copy here in its place. Either way the old copy is kept: `hoprig skills undo hoprig` brings it back. A newer
Hoprig's copy is left as it is.
