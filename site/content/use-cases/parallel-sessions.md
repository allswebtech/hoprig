---
who: One project, several chats
short: Each chat on a branch of its own, every change seen per chat, and the work brought together when you say so.
---

# How do I run several AI sessions on one project without them colliding?

Start each chat **On a branch of its own**: it works in its own copy of the project, so two chats never change the same files under each other. You bring the work together when you choose.

![A project's page: its sessions, its earlier conversations and its code repositories](/screenshots/project-page-desktop-light.webp)

## Who this is for

You give one project several tasks at once: a feature in one chat, a bug in another, the tests in a third. You want them to run side by side, not one after the other.

## The problem

Two sessions in one folder edit the same files, run the same tests and break each other's work in the middle. People ask "can I run two Claude Code sessions on the same repo" or "how do I use git worktrees with Claude Code". Setting up a worktree per task by hand, and cleaning up after, is git work that most people would rather not do.

## What Hoprig does

1. Press **New session**, pick the project, and under its options turn on **On a branch of its own**. Hoprig makes a new branch and a separate copy of the project's files, and the chat works there. Its first line names its branch.
2. Start as many chats this way as you need. Each is listed under its project with its own folder, and each runs on its own.
3. **Changes** in a chat's title bar shows the changes in that chat's own copy, line by line, with comments you send back to it.
4. When a chat is done: on GitHub, **Create PR** in its side rail asks the coding tool to commit, push the branch and open a pull request.
5. Without GitHub, **Bring into project** in its side rail puts that chat's commits into your project's folder on this computer; nothing is pushed.
6. For tasks you plan ahead, **Work → Tasks**: **Do it** on each task starts a session on a branch of its own by default, and its result waits for **Accept** or **Send back**.
7. To put several finished branches live at once, with your checks run on them together: **Work → Go live** (see [Put finished AI work live](/use-cases/ship-it-live/)).
8. Inside one chat, **Lead model** splits one task into parts, each on the model that fits it (see [Make your limit last longer](/use-cases/limit-lasts-longer/)).

Files your project's git ignores, such as `.env`, are copied into the branch's folder; a `.worktreeinclude` file names more.

## What you need

- A project in git: a folder that is not a git repository starts as usual and says so.
- Claude Code in a chat of the App.

## What it does not do

- OpenCode chats and terminal sessions do not get a branch of their own: they work in the project's folder.
- It does not merge anything by itself. Two chats that changed the same lines meet when you bring them together, and Go live then names the two tasks and the files.
- Each chat spends its own tokens: several chats at once use your limit faster than one.
