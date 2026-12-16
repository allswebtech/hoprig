---
title: Hoprig and desktop apps for parallel agents
description: Claude Code desktop, the Codex app and Conductor run coding agents side by side on one computer. Hoprig sets computers up and goes on at a usage limit.
---

# Hoprig or a desktop app for parallel agents?

Claude Code's desktop app, OpenAI's Codex app (now in the ChatGPT desktop app) and Conductor run several coding agents at once, each on a branch of its own, and are a download with nothing to set up. Hoprig is a dashboard in the browser of your own computers: it sets them up, keeps your workspace and AI memory in git, puts the sessions of every computer on one page, also on your phone, and moves a session to another provider at a usage limit. If you code on one computer with one plan, a desktop app is the more direct answer.

## What the desktop apps do

From their own pages, read on 16 Dec 2026; things change fast, so check them again before you decide.

- **Claude Code desktop** ([its documentation](https://code.claude.com/docs/en/desktop)): the Code tab of the Claude app on macOS, Windows and Linux (beta). Under the prompt you choose the environment, the project folder, the permission mode and the model. A sidebar of sessions, split view, worktrees, comments on the diff, and a preview pane. A session runs on this computer, in Anthropic's cloud, over SSH or in WSL, chosen per session; over SSH the preview pane is not there, and pull requests need `git` and `gh` on the remote. The phone reaches a session through Remote Control, which needs a Claude plan and does not work with an API key or a gateway ([Remote Control](https://code.claude.com/docs/en/remote-control)).
- **Codex app**, now part of the ChatGPT desktop app ([OpenAI's page](https://learn.chatgpt.com/docs/app)): on macOS, Windows or Linux. A chat works in a project or folder you choose; Git worktrees, local environments and Codex Cloud have pages of their own, and scheduled tasks run recurring work. [A review](https://vibecoding.app/blog/openai-codex-app-review) of its first version, out on macOS on 2 Feb 2026, describes a review queue where you approve finished work, ask for changes or discard it.
- **Conductor** ([its site](https://www.conductor.build/) and [docs](https://www.conductor.build/docs/)): a Mac app that runs Claude Code, Codex, Cursor and others side by side. Each task gets its own workspace, branch, files, terminal, diff and review path: create, watch, review, open a pull request, merge, archive. No price is shown on its page.

## What the desktop apps do better

- **A download, and done.** Hoprig's install is one line in a terminal.
- **Many agents on one task list:** a branch per task, and a review path per task (Conductor) or a review queue (the Codex app, as the review describes it). Hoprig has a branch of its own per session (Claude Code's worktree), but no review queue.
- **Made by the makers of the coding tool** (Claude Code desktop, Codex app).
- **Cloud sessions** (Claude Code desktop, Codex Cloud) that run with your computer switched off. Hoprig runs only on your own computers.

## What Hoprig adds

| | Hoprig | Claude Code desktop | Codex app | Conductor |
|---|---|---|---|---|
| Sets up a fresh computer for coding | Yes | No | No | No |
| Workspace and AI memory that come back from git on a new computer | Yes | No | No | No |
| A session goes on with another provider or account at a limit | Yes | No | No | No |
| Several computers of your own on one page | Yes | No: SSH is chosen per session | Not checked | No |
| The phone with an API key or a gateway | Yes, the dashboard's page | No, Remote Control needs a plan | Not checked | Not checked |
| Runs on | Windows, macOS, Linux | macOS, Windows, Linux (beta) | macOS, Windows, Linux | macOS |
| Price | Free, open source (Apache-2.0) | Part of a Claude plan | Not on the page read | Not shown on its page |

## How to choose

- You code on one Mac or PC with one plan and want agents side by side with a review step: a desktop app.
- You code on several computers of your own, also from your phone, with more than one provider or an API key, and want each computer set up with your workspace and memory: Hoprig.
- Both work together: Hoprig runs Claude Code itself, so the desktop app and Hoprig can use the same computer.

## Questions and answers

### Does Hoprig run agents side by side too?

Yes: every session is one coding tool on one project, and as many run at once as the computer can carry, each on Home. With **On a branch of its own (worktree)** in New session, Claude Code works in a separate copy of the project on a new branch.

### Can I use a desktop app with Hoprig?

Yes. Hoprig sets the computer up and keeps the workspace; the desktop app can open the same project folders.
