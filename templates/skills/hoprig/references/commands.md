# Hoprig 0.7.2: every command

Each command's own help, as the program prints it (`hoprig` and `hop` are the same command). Made by
tools/build-skill.mjs at every build of the skill, so it matches this version.

## hoprig help

`hoprig help` prints:

```text
Hoprig — Claude Code and OpenCode under several providers, and a dashboard for every computer

Every day
  hoprig                      the menu: start or continue a session here, and the things of every day
  hoprig <provider>           start under that provider: hoprig api -c continues the last session;
                              hoprig api -- "fix the tests" starts and sends that as the first message
  hoprig open                 open the dashboard (in this browser, or a link for your phone; it starts it
                              when it does not run)
  hoprig link                 a one-time link and QR code that signs your phone in
                              (hoprig link --open: in this computer's own browser)
  hoprig auto status          your providers: which can work, which is at a limit and until when
  hoprig get <name>           get a project, with its code and its AI memory, onto this computer
  hoprig doctor               Health: check that everything works
  hoprig update               bring the gateway, Hoprig and Claude Code up to date, in order, at a quiet
                              moment (Settings, Version and updates); hoprig update --check only looks

Providers
  hoprig add [name]           add a provider: another Claude account, an API key, or a gateway
  hoprig profiles             list your providers (hoprig rm <name> deletes one)
  hoprig auto                 start in Auto mode: at a provider's limit, work goes on under the next
                              one by itself (hoprig auto on | off | order a b c)

More ways to work
  hoprig chat [folder]        code in a chat in your browser instead (Hoprig opens it for you)
  hoprig opencode [provider]  start OpenCode instead of Claude Code
  hoprig tasks                Work: your tasks and what needs you today
  hoprig sync                 bring your projects on this computer up to date with git

The dashboard and this computer
  hoprig serve                start the web dashboard (hoprig service install keeps it running)
  hoprig stop                 stop the dashboard (it stays stopped until hoprig service start)
  hoprig public on | off      Public link: open the dashboard from anywhere, no server of your own needed
  hoprig setup                install what is missing and set everything up, step by step
  hoprig machines             Computers: the other computers your dashboard shows

More: workspace, project, pc, drop, adopt, sessions, ship, store, hisab, check, preview, ios, box, backup, field, skills, desk,
  addons, gateways (one press sets up a gateway for other providers: hoprig addons), mcp, join, pair, tokens,
  passwd, service, move-to-user, tools, claude, demo, host, version, help.
  hoprig help <command> explains each one; hoprig help all lists every command with its options.

Your providers are files in ~/.config/hoprig/profiles
```

## hoprig profiles

`hoprig profiles --help` prints:

```text
usage:
  hoprig profiles [--json]    list profiles
  hoprig profiles usage       each provider's usage and limits, and Auto mode (the same as hoprig auto status)
  hoprig profiles map <name> [on|off] [--yes]
                              a provider's model map (MODELS) for every session and chat on it:
                                 what it would rename, and whether it is on (off at first)
```

## hoprig add

`hoprig add --help` prints:

```text
usage:
  hoprig add [name]           add a profile (a provider: another Claude account, an API key, a proxy)
```

## hoprig rm

`hoprig rm --help` prints:

```text
usage:
  hoprig rm <name> [--yes]    delete a profile (asks first; --yes: without asking)
```

## hoprig auto

`hoprig auto --help` prints:

```text
usage:
  hoprig auto [args]          start in Auto mode: when a provider reaches its limit, work goes on
                                 under the next one without stopping, and comes back by itself
  hoprig auto status          Auto mode's settings, each provider's usage and limits
  hoprig auto on | off        make Auto the default way to start (off at first)
  hoprig auto order a b c     the providers Auto mode uses, most preferred first
```

## hoprig chat

`hoprig chat --help` prints:

```text
usage: hoprig chat [folder] [--tool <coding tool>] [--no-open]   (the folder: this one when left out)
```

## hoprig preview

`hoprig preview --help` prints:

```text
usage:
  hoprig preview                 the previews of this computer: name, state, link, project
  hoprig preview stop <name>     stop one (<project>/<name> when two have the same name)
  hoprig preview stop --all      stop every preview that runs or starts
```

## hoprig ios

`hoprig ios --help` prints:

```text
usage:
  hoprig ios doctor            what this computer can do for the iPhone app in this folder, which route a run takes, the cost
  hoprig ios test              the Simulator tests and two pictures of the app (on GitHub's Mac also a short video)
  hoprig ios build             an unsigned build of the app
  hoprig ios publish           an App Store build signed with your API key, then the upload
  test, build and publish run on this Mac, else on a linked Mac (woken first when it sleeps), else on GitHub's Mac
  hoprig ios key <AuthKey_<key id>.p8> --issuer <issuer id>    give the App Store Connect API key once (for publish);
                               the same key as hoprig store key apple: give it to one of them
  hoprig ios runs              the last runs of this app and where their files are
options of test, build and publish:
  --yes                        yes to writing .github/workflows/hoprig-ios.yml into the app, and (publish) to putting the key
                               into the repository's secrets on GitHub; without it Hoprig asks on a terminal
  --runner <label>             GitHub's runner (default xcode-27; a larger one is billed also in a public repository)
  --ref <branch>               the branch to build (default: the branch you are on)
  --team <team id>             the Apple team id of the signed build, when the project names none
  --on <this | github | computer>   run there and nowhere else (a computer: its name under hoprig machines)
```

## hoprig opencode

`hoprig opencode --help` prints:

```text
hoprig opencode [provider] [-c | --resume <id>] [--permission-mode default|ask|bypassPermissions]
                 [--effort low|medium|high|xhigh|max] [--model <id>] [-- <first message>]

  Starts OpenCode in this terminal on a provider that serves it. Hoprig keeps the session's status for the
  dashboard and stops its own OpenCode server when the last session ends.
```

## hoprig setup

`hoprig setup --help` prints:

```text
usage: hoprig setup [--yes] [--dry-run] [--only base|pc|git|workspace|project|skills] [--hub [--domain D] [--ip A] [--tls-internal]] [--access local|network|tailscale] [--no-service] [--no-dashboard] [--password-file FILE] [--stay-root]
```

## hoprig doctor

`hoprig doctor --help` prints:

```text
usage:
  hoprig doctor [--check | --fix [--yes [ids]]] [--all] [--json] [--offline]
                                                          check Hoprig, its gateway (where used) and Claude Code; in a
                                                          terminal also fix what is safe and ask once for the rest
```

## hoprig claude

`hoprig claude help` prints:

```text
usage:
  hoprig claude status | update | install <version|stable|latest>
                                                          the Claude Code installation
```

## hoprig update

`hoprig update --help` prints:

```text
usage:
  hoprig update [item] [--now] [--check] [--last]         everything this computer uses, in order (item: the gateway,
                                                          hoprig, claude, opencode, cloudflared); --check: only look;
                                                          --now: do not wait for a quiet moment; --last: the last log
```

## hoprig tools

`hoprig tools help` prints:

```text
usage:
  hoprig tools [status] [--json]          the coding tools: on or off, installed, newest
  hoprig tools install <tool> [version]   install one (claude, opencode) and turn it on
  hoprig tools update <tool | all>        update one, or every installed one
  hoprig tools on | off <tool>            which tools the dashboard offers
```

## hoprig pc

`hoprig pc help` prints:

```text
usage:
  hoprig pc status [--json] [--offline]       what this computer has, what is missing, what needs attention
  hoprig pc setup [--yes] [--dry-run] [--kits basics,node,python,github,extras,docker,php,fvm,flutter,android,ios,browser] [--recipe <file|https address>]
  hoprig pc recipe save [file] [--with-email]  write a recipe to set up another computer like this one
  hoprig pc clone <git address | owner/repo>…  clone into the projects folder
  hoprig pc leave --check [--also <folder>]… [--json]  what exists only on this computer, before a format (reads only)
```

## hoprig pc setup

`hoprig pc setup --help` prints:

```text
usage: hoprig pc setup [--yes] [--dry-run] [--kits basics,node,python,github,extras,docker,php,fvm,flutter,android,ios,browser] [--recipe <file or https address>] [--no-projects] [--rules | --remove-rules] [--remove-browser]
```

## hoprig pc leave

`hoprig pc leave --help` prints:

```text
usage:
  hoprig pc leave --check [--also <folder>]… [--json]   what exists only on this computer, before a format (reads only)
       exit 0: nothing is only here; 1: something is (the list says what to do with each); 2: a word not understood
       --also <folder>   an older layout outside the workspace: its repositories and folders in no git too
  hoprig pc leave --outside <folder>… | --keep <dot-folder>… | --ignore <dot-folder>… | --test-data <engine>… | --unmark <name>…
       marks kept in this computer's own file: a folder you keep your own way, a dot-folder you back up or that does
       not matter, a database engine that holds test data only; --unmark takes a mark away
  hoprig pc leave help | --help | -h                     this help (reads nothing)
```

## hoprig get, project clone

`hoprig get` prints:

```text
usage: hoprig get <name | place/name | owner/name | git address>… [--in <group>] [--with-needs] [--json] [--dry-run] [--yes]
       --with-needs  also get what the project names in "needs" (other entries it reads), without asking;
                     --yes never answers the set-up questions of a need (its installs)
       hoprig get --list [--json]   every entry of the workspace map and where it is checked out
       (a place with a naming rule: hoprig get <word> --in <place> looks the hosting site up for it)
```

## hoprig drop

`hoprig drop --help` prints:

```text
usage: hoprig drop <name | place/name>… [--check] [--dry-run] [--json]
       --check     only say what exists only on this computer (exit 1 when anything does)
       --dry-run   show every step a drop would take; nothing is changed
       when another project here names it in "needs", drop asks first (--check and --json: neededBy)
```

## hoprig adopt

`hoprig adopt --help` prints:

```text
usage: hoprig adopt scan [--in <folder>]… [--json]     look at the projects in the folders you name (changes nothing)
       hoprig adopt plan <folder | all --in <folder>…> [--json]   a plan per project, as a file; nothing else is written
                    (it asks GitHub, with this computer's sign-in, whether each repository there is public or private)
                    [--name <name>]                      the project's name (else made from the folder's name)
                    [--copy-installed]                   copy installed packages and build output too (left out by default)
       hoprig adopt apply <project> [--dry-run] [--name <n> --email <e>]   copy it into your workspace and prove the copy
                    [--clean-stopped]                    first remove the half-made copy of an apply that stopped partway
       hoprig adopt verify <project>                         prove the copy against the original again
       hoprig adopt retire <project>                         remove the originals (on a terminal, with the name typed)
A scan never fetches and never enters a private folder; apply copies, never moves; the originals stay until retire.
```

## hoprig sessions

`hoprig sessions --help` prints:

```text
usage: hoprig sessions move <old folder> <new folder> [--dry-run]
       copies the coding tool's conversations of the old folder under the new one (the old ones stay)
```

## hoprig project

`hoprig project help` prints:

```text
usage: hoprig project new|add|start|clone|status|sync|link|setup …   (see docs/PC-SETUP.md)
  start <name>   the AI session that sets up a project made with a brief (project new --brief); --help for its options
```

## hoprig project new

`hoprig project new` prints:

```text
a name is needed — usage: hoprig project new <name> [--in <group>] [--template <folder|git address>] [--github [--repo-name <name>] | --remote <address>] [--brief <file> | --brief -] [--kind <kind>] [--scope product|setup] [--no-skill] [--git-name <name> --git-email <e-mail>] [--start] [--dry-run]
```

## hoprig project add

`hoprig project add` prints:

```text
usage: hoprig project add <project> <name> [--github | --remote <address>] [--git-name <name> --git-email <e-mail>] [--dry-run]
```

## hoprig project status

`hoprig project status --help` prints:

```text
usage: hoprig project status [name] [--dir <folder>] [--json]
```

## hoprig project sync

`hoprig project sync --help` prints:

```text
usage: hoprig project sync [name] [--memory] [--dry-run]
```

## hoprig project link

`hoprig project link --help` prints:

```text
usage: hoprig project link <name> [--dry-run]   (<place>/<name> for a project in a group, <group> for a group's own memory)
```

## hoprig project setup

`hoprig project setup --help` prints:

```text
usage: hoprig project setup <name> [--dry-run] [--yes]
```

## hoprig workspace

`hoprig workspace help` prints:

```text
usage:
  hoprig workspace status [--all] [--json]     the workspace: what is there and what each folder is for;
                                               --all: which computer has what (each computer's own file);
                                               names each project's "needs" that are not on this computer
  hoprig workspace setup [--dry-run] [--yes]   create only what is missing (nothing that exists is changed)
  hoprig workspace link [--dry-run] [--yes]    let every coding tool that is on (Claude Code, OpenCode) read
                                               the same rules, skills and memory from the AI brain (backs up what
                                               is there; overwrites nothing); and make the credential links each
                                               project's project.json names
  hoprig workspace rules [--json]              the short text about this workspace for coding sessions (shown only)
  hoprig workspace rules --write [--yes]       write it, after you saw it, into ~/.claude/rules/hoprig-workspace.md
                                               (a file of Hoprig's own; your own rules files are never written)
  hoprig workspace needs [list] [--json]       each project's needs here, and whether you allowed its sessions
                                               to read each one on this computer
  hoprig workspace needs allow|revoke <project> <need>
                                               let the sessions of a project read a need it names, or take that
                                               back (kept on this computer only, never in the project)
  hoprig workspace mylink [list] [--json]      the links you named as your own on this computer (Hoprig follows
                                               them; any other link that leads out of its folder is not followed)
  hoprig workspace mylink add|remove <path>    name a link in the workspace as yours (a project folder kept on
                                               another disk), or take it off the list; never in the map, never synced
  hoprig workspace credentials [--json]       the credentials folder: a local folder, or a repository (its address)
  hoprig workspace credentials --repo <address> | --github [<name>] [--dry-run]
                                               make it your own private repository and push it (off by default;
                                               you confirm by typing the repository's name)
  hoprig workspace map [--dry-run] [--json]   write the map of every git repository of the workspace
                                               (ai_brain/workspace.json; shows what changed; never commits)
  hoprig workspace map --upgrade [--dry-run] [--yes] [--json]
                                               the map to version 2 (needed for groups); says first which
                                               computers need a newer Hoprig
  hoprig workspace map --undo [--dry-run] [--json]
                                               the old map back after an upgrade on this computer, while the map
                                               has not changed since (the Workspace page has the same button)
  hoprig workspace map --fix-case [--undo] [--dry-run] [--yes] [--json]
                                               give a folder whose name differs from its map entry only in
                                               letter case the map's name (Shop → shop), through a temporary
                                               name; --undo: the old names back
  hoprig workspace restore <brain address> [--with-projects] [--dry-run] [--yes] [--json]
                                               a fresh computer: clone the brain, the credentials and groups'
                                               repositories and the others its map names; no project unless
                                               --with-projects (hoprig get <name> fetches one)
  hoprig workspace sync [<project>] [--memory] [--push] [--with <computer>] [--dry-run] [--json]
                                               every repository here (or one project's): fetch and fast-forward;
                                               push only with --push;
                                               --with: straight from another computer over SSH (pull only)
  hoprig workspace set [--dir <folder>] [--projects <folder>] [--json]
                                               where the workspace and the projects folder are (nothing is moved)
  hoprig workspace forget <entry> [--yes] [--json]
                                               take a project (<place>/<name> in a group), a code repository
                                               (project/code/name) or a folder out of the map (no file is deleted;
                                               asks first)
  hoprig workspace group add <dir> [--repo <address>] [--holds name:group,name] [--yes] [--dry-run] [--json]
                                               a folder of projects beside the projects folder; --repo: the
                                               group is a repository holding named folders (name:group: its
                                               members come with the group's repository)
  hoprig workspace group remove <dir> [--dry-run] [--json]
                                               out of the map, when no project of the map is in it (nothing
                                               on a disk is deleted)
  hoprig workspace group ignore <dir> [--yes] [--dry-run] [--json]
                                               a group that is a repository: the ignore lines it lacks for
                                               what it holds (shown first, written on a yes)
  hoprig workspace group list [--json]         the groups of the map
  hoprig workspace find --in <place> [--json]  what the hosting site has that fits the place's naming rule and
                                               the map has not, and what does not fit
  hoprig workspace find --in <place> --add [--dry-run] [--json]
                                               write those projects into the map (nothing is cloned)
  hoprig workspace find --in <place> --place-it <repository> <folder> [--dry-run] [--json]
                                               record one repository that does not fit under the folder you name
  hoprig workspace tool [list] [--json]        the commands of your groups (the map's "tool"): made, waiting for
                                               your yes on this computer, or why one would not start
  hoprig workspace tool allow <group> [--yes] [--dry-run] [--json]
                                               make the group's command after your yes (its address, the name and
                                               the file are shown first); Hoprig never runs it by itself
  hoprig workspace tool remove <group> [--dry-run] [--json]
                                               take the command away (only one Hoprig made) and forget the yes
  hoprig workspace tool run <group> -- <arguments>
                                               what the command starts: Hoprig checks it again, then runs the file
  hoprig workspace git                         git's name and e-mail, the GitHub sign-in, your workspace on GitHub
  hoprig workspace label [<name>] [--again] [--new-id] [--dry-run] [--json]
                                               this computer's short name in the workspace (given once; its own
                                               file ai_brain/computers/<name>.json says what is here); --again: this
                                               computer IS <name>, set up again after a format; --new-id: it shares
                                               its id with another computer (a copied home folder)
  hoprig workspace auto [--map on|off] [--commit on|off] [--memory on|off] [--sync on|off] [--push on|off]
                       [--push-branches <place>=on|off] [--credentials on|off]
                       [--only-here on|off] [--servers on|off]
                       [--every <hours>] [--json]
                                               the upkeep the dashboard does by itself: show or set its switches
```

## hoprig sync

`hoprig sync --help` prints:

```text
usage:
  hoprig sync [<project>] [--memory] [--push] [--with <computer>] [--dry-run] [--json]
                                               every repository here (or one project's): fetch and fast-forward;
                                               push only with --push;
                                               --with: straight from another computer over SSH (pull only)
  (the same as hoprig workspace sync)
```

## hoprig tasks

`hoprig tasks help` prints:

```text
usage: hoprig tasks [today]                      what needs you, this week, done lately
       hoprig tasks list [--all] [--project P] [--by me|ai|<role>]
       hoprig tasks add "<title>" [--date YYYY-MM-DD] [--project P] [--priority high|normal|low]
                         [--by me|ai|<role>] [--note "..."] [--kind task|deadline|gate|opportunity] [--approx]
       hoprig tasks edit <id> [--title "..."] [--date D|none] [--project P|none] [--priority P|none]
                         [--by W] [--note "..."|none] [--kind K] [--status open|doing|review|waiting|done|dropped]
       hoprig tasks done|open|drop <id>
       hoprig tasks remove <id>                      only one you added; one from a plan is dropped instead
       hoprig tasks owner [<id>]                      your id in a planning tool's file: shown, or set
       hoprig tasks fix-ids                           give tasks that share an id (two computers, one title) ids of their own
       hoprig tasks tidy [--dry-run] [--yes]          a file a change would alter (a hand edit): see the difference, write it once
       hoprig tasks do <id> [--project P] [--folder F] [--brief "..."] [--dry-run] [--yes]
                         a coding session does the task: started through the running dashboard, in the task's project
                         (or P) and its own folder (or F: one of its code repositories, code/<name>); it shows the brief
                         and starts on a yes (--yes: without asking)
       hoprig tasks runs [<id>]                       what the sessions did: their answers, commits and changed files
       hoprig tasks schedules                         the schedules and the repeating items: what, on which computer, when next
       hoprig tasks progress [--since 12h|<time>]
                         what runs and how far, when it will be done (by what
                         finished here before), what waits for you, what
                         finished and failed (the last 24 hours)
       add and edit also take --repeat daily|weekly:1,4|monthly:31|every:10|none and --run-at HH:MM|none [--computer here|<id>]
                         [--minutes 1-240] [--mode ask|bypass] [--folder code/<name>|.] (every:10 is every 10 days from the task's date; a run
                         time is a run that ends by itself at its time limit, 30 minutes unless --minutes says, on the
                         computer named: without one it runs nowhere; --mode: what the run may do without asking, kept
                         only on the computer that runs it: ask (the default: a step that needs an OK is refused) or
                         bypass (everything; it is told not to push and its git refuses a plain push, but nothing
                         else holds it); a task that repeats and runs by itself moves on to its next date when its
                         run ends, and the run's result stays in hoprig tasks runs; --folder: the run works in that code
                         repository of the project, else in the project's own folder with a copy of each of them)
       hoprig tasks plans                             the plans: their progress and next date
       hoprig tasks plan <id>                         one plan: its goal, milestones and tasks, what waits, its note
       hoprig tasks save [--seen <token> --decide "<task>=mine|theirs,..."] [--drop-interrupted]
                         commit the Work file by name and send it; a list changed on another computer too is merged
                         by task, and a task changed on both is yours to decide (the save prints the token of what it
                         showed you); --drop-interrupted drops the record of an interrupted save you have looked at
       hoprig tasks tokens [revoke <id or name>]     the Work tokens of other programs (made, last used, their webhooks);
                         revoke ends one at once and removes its webhooks (they are made in Work → Tasks → Work settings (at the foot))
  Every command takes --json; the ones that change something take --dry-run.
  Where the data lives: Work → Tasks → Work settings (at the foot) in the dashboard (the AI brain's work/ folder by default).
```

## hoprig ship

`hoprig ship help` prints:

```text
usage: hoprig ship status <project> [--json]
       hoprig ship together <project> <name> <branch>...   (the same name again goes on after a conflict)
       hoprig ship check <project> <name>
       hoprig ship allow <project> check|live|limiter [<name>]
       hoprig ship live <project> <name>
       hoprig ship back <project>
       hoprig ship auto <project> on|off [--from HH:MM] [--to HH:MM] [--back on|off]
       hoprig ship drop <project> <name>
```

## hoprig host

`hoprig host help` prints:

```text
usage: hoprig host link <address> [--user <name>] [--name <name>] [--whm] [--pin <fingerprint>]
                         [--token-name <name>] [--can-change]
                              link a cPanel account (or a WHM server with --whm): Hoprig asks for a token, or
                                 makes a read-only one from the account's password, once; it keeps the token in
                                 its key folder and never shows it
       hoprig host list [--json]       the panels this computer is linked to
       hoprig host look <name> [<domain or account>] [--json]
                              a site's domains, disk, bandwidth, databases, e-mail, SSL, PHP, cron, backups
                                 and web apps; a WHM link: the server's accounts, or one account inside
       hoprig host probe <address> [--json]
                              what answers there: cPanel, WHM or neither, and its certificate (no key is sent)
       hoprig host unlink <name>       forget a link and its token on this computer
```

## hoprig store

`hoprig store help` prints:

```text
usage: hoprig store doctor [<app>] [--online] [--json]
       hoprig store key play <file>
       hoprig store key apple <AuthKey_ID.p8> --issuer <issuer id>
       hoprig store status [<app>] [--json]
       hoprig store upload [<app>] [--play | --apple] [--track internal|closed|open] [--listing] [--aab <file>] [--ipa <file>] [--version <v>]
       hoprig store promote [<app>] --share <1-100> [--version <v>]
       hoprig store submit [<app>] [--version <v>]
       hoprig store review [<app>] [--version <v>]
  <app>: a folder, or a project's or app's name in the workspace (none: this folder). docs/STORES.md
```

## hoprig hisab

`hoprig hisab help` prints:

```text
usage: hoprig hisab add <amount> <what> [--by <name>] [--split <a,b,c>] [--date YYYY-MM-DD]
       hoprig hisab paid <from> <to> <amount> [--date YYYY-MM-DD] [--note <words>]
       hoprig hisab owes [--json]
       hoprig hisab month [YYYY-MM] [--json]
       hoprig hisab list [--month YYYY-MM] [--json]
  Every command takes --file <ledger.csv>; without it: hisab.csv here, else hisab/ledger.csv in your AI brain.
  A plain CSV file you may also change by hand: date,kind,amount,paid_by,split,note
```

## hoprig skills

`hoprig skills help` prints:

```text
hoprig skills — Claude Code skills: see, find, suggest, review, add, update

  hoprig skills list [--project <dir>] [--offline]   installed skills, their source and whether a newer one exists
  hoprig skills find <words>                      search the built-in catalog and skills.sh
  hoprig skills suggest [dir]                     skills that fit a project (read from its manifests, no AI), with why
  hoprig skills add <id | owner/repo[/path] | owner/repo@skill | git url> [--project <dir> | --user] [--yes]
                                                     fetch into quarantine, show the review, install on a yes
                                                     (--yes only for catalog entries at their reviewed commit)
  hoprig skills approve <review id>               install a review printed earlier (when no terminal could ask)
  hoprig skills update [name] [--check] [--project <dir>] [--overwrite-local]
                                                     newer versions: the diff and the scan, then a yes per skill
  hoprig skills undo <name> [--project <dir>]     go back to the version before the last update or removal
  hoprig skills rm <name> [--project <dir>] [--yes]   remove a skill (kept for undo)
  hoprig skills tools [--update <id>]             command-line tools catalog skills need: installed, latest, update
  hoprig skills kit [use case] [--project <dir>] [--json]
                                                     the coding kit's use cases and the catalog skills each one uses:
                                                     installed or not, whether the project calls for it, how to add it

  Skills are folders with a SKILL.md that Claude Code loads: yours from ~/.claude/skills, a project's from
  <project>/.claude/skills. Hoprig records what it installs: yours in its state folder, a project's in
  .hoprig-skills.json next to them.
```

## hoprig addons

`hoprig addons help` prints:

```text
usage: hoprig addons                     list the add-ons and their state
       hoprig addons setup <id>          install it, start it and make a profile for it
       hoprig addons install|update|start|stop|status <id>
       hoprig addons update <id> --version <x> [--yes]
                                         another version than the one this Hoprig was tested with (asks first)
       hoprig addons remove <id>         take its copy out of Hoprig's folder (its data is kept)
add-ons: trouteai, public-link, desk
```

## hoprig gateways

`hoprig gateways help` prints:

```text
usage: hoprig gateways                  the gateways Hoprig knows, and yours
       hoprig gateways add <id> --title <title> --port <port> (--bin <program> | --npm <package> [--bin <name>])
                          [--args "<words, PORT where the port goes>"] [--dashboard <path of its page>]
                                       a gateway of your own: a program Hoprig will run (asks you first)
       hoprig gateways confirm <id> [--program <path>]
                                       after you changed the program of a gateway of yours (an update): Hoprig
                                       starts the program as it is now (asks you first; its sharing and keys stay);
                                       --program names it, when it is somewhere else now
       hoprig gateways remove <id>      forget a gateway of yours
```

## hoprig public

`hoprig public help` prints:

```text
usage: hoprig public [status] [--json]        whether this dashboard can be reached from anywhere, and where
       hoprig public on [--temporary|--custom] [--yes] [--new-password FILE]
                                                turn the public link on (Temporary: a new address at each start,
                                                nothing to set up; Custom: your own address, set up in the page)
       hoprig public off                        turn it off
```

## hoprig desk

`hoprig desk help` prints:

```text
usage: hoprig desk                    Inbox (your WhatsApp numbers): on or off, its address, each number, what waits
       hoprig desk on | off           turn Inbox on (it installs its libraries the first time) or off (its chats stay)
       hoprig desk link [--phone <number>]
                                      link a WhatsApp number: a QR code to scan here, or with --phone (the number
                                      with its country code) an 8-character code to type on the phone
       hoprig desk unlink <number>    log that number out on WhatsApp and delete its keys
       hoprig desk export [--contact <id>]
                                      one JSON file of everything in Inbox, or of one contact
       hoprig desk api-check [off]    for a check only: allow Connect the WhatsApp API on Inbox's temporary
                                      address until that address changes (real use needs the Custom public link)
```

## hoprig open

`hoprig open --help` prints:

```text
usage:
  hoprig open                 open the dashboard: in this computer's browser when one is here, else a link
                                 and QR code that signs your phone in; when the dashboard does not run, it
                                 starts it (the background service when it is installed, else in this terminal).
                                 The same as the menu's d: it runs hoprig link --open, hoprig link,
```

## hoprig link

`hoprig link --help` prints:

```text
usage:
  hoprig link [--minutes N] [--url ADDRESS] [--open]
                                         a one-time sign-in link and its QR code: scan it with a phone and that
                                         phone is signed in, no password to type (works once, 15 minutes)
                                         --open: no code, the link opens in this computer's own browser
```

## hoprig pair

`hoprig pair --help` prints:

```text
usage:
  hoprig pair                         show a one-time code (10 min) that lets another computer's dashboard
                                         control this one: there, Computers → Add by address
  hoprig pair --json [--name NAME] [--hub]
                                      for another dashboard that logs in here by SSH: make a token for NAME
                                      (--hub: that dashboard is your main computer, which adds this one)
                                         and print it, with this dashboard's port, as one line of JSON
```

## hoprig tokens

`hoprig tokens --help` prints:

```text
usage:
  hoprig tokens [--json]              who may control this computer
  hoprig tokens revoke <id | name> [--yes]
                                         take that right away (asks first; --yes: without asking)
  hoprig tokens mark-main             mark the token on standard input as your main computer's (the main
                                         computer does this over SSH for a link made by an early build; not typed by hand)
```

## hoprig machines

`hoprig machines --help` prints:

```text
usage:
  hoprig machines [--json]            the other computers this dashboard shows
  hoprig machines add <user@host>     add one by SSH (key login; nothing to open in a firewall)
          [--name NAME] [--label TEXT]
  hoprig machines add <https://...> --code CODE [--name NAME]
                                         add one by its address and the code "hoprig pair" shows there
  hoprig machines test <name>         check that it answers
  hoprig machines rename <name> <new-name>
  hoprig machines rm <name> [--yes]   remove it (by SSH its token there is revoked too; asks first)
  hoprig machines invite              on the main computer: a one-time code for a computer that connects by itself,
                                         and the whole line to type there
  hoprig machines fingerprint [FILE|-]
                                         on the main computer: the fingerprint of its own certificate authority
                                         (from a certificate file, or - for one on stdin)
  hoprig machines join …              the same as hoprig join …
  hoprig machines leave <ADDRESS>     the same as hoprig join --leave <ADDRESS>
  hoprig machines accept              the main computer's side of hoprig join over SSH: the joining computer runs it
                                         there (it reads one request on its input); not typed by hand
  hoprig machines follow --json       the new main computer's side of a computer that follows it over SSH; not typed by hand
```

## hoprig join

`hoprig join --help` prints:

```text
usage:
  hoprig join <https://ADDRESS#join=CODE>
  hoprig join <https://ADDRESS> <CODE>   for a computer the main computer cannot reach (a computer at home behind
                                         a router): it connects OUT to the main computer's dashboard and stays
                                         connected, also after a restart. The line comes from the main computer
                                         ("hoprig machines invite" there, or Computers → Add a computer → "It is
                                         at home or behind a router").
          [--fingerprint sha256:…]       for a main computer with its own HTTPS certificate (no public authority
                                         signed it, as with an IP address and --tls-internal): the main computer
                                         shows the whole line with it. Checked on every connection; never turns
                                         checking off.
          [--insecure]                   plain http:// to another computer, NOT encrypted: only on a network
                                         you trust. Not a fix for a certificate problem (use --fingerprint)
  hoprig join <user@host>             the same over SSH instead (needs an SSH login to the main computer)
  hoprig join                         the dashboards this computer has joined
  hoprig join --leave <ADDRESS>       stop: that main computer forgets this computer (its address, or
                                         user@host for one joined over SSH)
```

## hoprig serve

`hoprig serve --help` prints:

```text
usage:
  hoprig serve [--host H] [--port P] [--password-file F] [--take-over]
                                       start the dashboard (default 127.0.0.1:7433; HOST and PORT in the
                                       environment also work; with no password set yet, F gets a new one;
                                       --take-over ends this Hoprig's dashboard on that port first)
```

## hoprig stop

`hoprig stop --help` prints:

```text
usage:
  hoprig stop                            stop the dashboard; it stays stopped until you start it
```

## hoprig passwd

`hoprig passwd --help` prints:

```text
usage:
  hoprig passwd                          set the dashboard password (asked twice, not shown)
  hoprig passwd --generate <file>        write a random password to <file> (mode 600) and use it
```

## hoprig service

`hoprig service --help` prints:

```text
usage:
  hoprig service install|uninstall|status|start|stop|restart
                                       run the dashboard in the background from login
                                       (systemd on Linux, launchd on macOS, Task Scheduler on Windows)
```

## hoprig mcp

`hoprig mcp --help` prints:

```text
usage: hoprig mcp     (an MCP server on stdio; started by an MCP client, not by hand)
```

## hoprig field

`hoprig field --help` prints:

```text
usage:
  hoprig field [--json]                      this computer's field reports, newest first
  hoprig field show <id> [--json]            one report whole (exactly what would be sent)
  hoprig field inbox <folder> [--json]       reports that arrived as files, joined and counted
  hoprig field way-round --failed "<what failed>" --worked "<what worked>"
                                             for a coding session: what needed a way round, as a skill draft
                                             the owner installs or discards in Skills → Learned
Field reports: docs/FIELD-REPORTS.md
```

## hoprig backup

`hoprig backup --help` prints:

```text
usage:
  hoprig backup [--json]                      where backups go, when, and the last one
  hoprig backup setup [where] [when] [what]   set it up or change it; without a key yet a recovery code is made and
                                              shown once
      where:  --folder <path> | --github [<owner/name>] | --s3 <endpoint> --bucket <name> [--prefix <p/>] [--region <r>]
              (a private GitHub repository only; the bucket's key is asked for, or read from HOPRIG_S3_KEY_ID and
              HOPRIG_S3_SECRET)
      when:   --daily <HH:MM> | --off         (every day at 03:30 if not said) [--keep <n>] the newest n stay (7)
      what:   --conversations none|recent|all (recent: the last 7 days)
      seal:   --passphrase (asked twice) | --new-code
  hoprig backup now                           one backup now, to the place set up
  hoprig backup list [--json]                 the backups there, newest first
  hoprig backup export [-o <file>]            one sealed backup into a file
  hoprig backup export --only tasks|connectors|providers|skills|settings [--project <name>] [-o <file>]
                                              one kind of thing as plain JSON, without any key
  hoprig backup import <file | name | latest | github:<owner/name>> [--dry-run] [--yes] [--secret-stdin]
                                              what it brings back, always first; then, on your yes, the restore
                                              (hoprig backup restore is the same)
Backups: docs/BACKUP.md
```

## hoprig move-to-user

`hoprig move-to-user --help` prints:

```text
usage:
  hoprig move-to-user [--user NAME [--new]] [--no-admin] [--dry-run] [--yes] [--json]
      move Hoprig from root to an ordinary user (hoprig, made first when Hoprig made none here; --no-admin gives
      it no administrator rights): it lists what runs and what would be copied, asks first, copies, checks the
      copy and switches. Root's copy is kept. --dry-run only shows it. --new (with --user): only a user that is
      not there yet, or one Hoprig made (the main computer passes it when its look said the move makes the user).
  hoprig move-to-user --back [--user NAME]
      the step back: the user's dashboard stopped, root's started again.
```

## hoprig check

`hoprig check --help` prints:

```text
usage: hoprig check [--base <commit>] [--look <address>] [--confirm] [-- <test command...>]
  Run in a project before you say done. One line per check, passed, failed or not checked:
    tests         the test command (the one after "--", or the one set for the project), in the box
    leftovers     to-do marks and debug lines in the lines you changed
    secrets       a key, token or password in the lines you changed (named by place, never printed)
    copies        a block of 8 or more lines you added that stands elsewhere in the project
    dependencies  the dependencies you added or changed
    lint and types, dead code
                  the project's own tools, found from its files, in the box after your yes
    site, page weight
                  a public website only, after your yes: search basics and the weight of each page
    look          with --look: a preview that already runs on this computer, looked at for page errors
  --confirm shows the tools found and whether the project looks like a public website, and asks you once.
  The change is your work against --base (default: where your branch left the main one) and the new files.
  A line you mean to keep, such as a program's own output, carries the words hoprig-check-ok.
  Exit code: 0 all passed, 1 a check failed, 3 a check could not run, 2 a wrong option.
```

## hoprig box

`hoprig box --help` prints:

```text
usage:
  hoprig box check [--json]       whether this computer has a box: a command run with no network, without your
                                    home, seeing only the folders it is given (exit 0: yes, 3: no)
  hoprig box run [--write DIR]... [--read DIR]... -- <command...>
                                  run a command in the box: --write folders it may change, --read folders it may
                                    only read; the current folder must be inside one of them. Its output is printed
                                    when it ends (at most 1 MB); after 30 minutes it is stopped (exit 124)
```

## hoprig demo

`hoprig demo --help` prints:

```text
usage: hoprig demo [--port N] [--no-open]
  Starts the dashboard with sample data on 127.0.0.1 (no Claude Code, no provider, nothing real)
  and opens it in the browser. Ctrl+C stops it and removes everything.
```
