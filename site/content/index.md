---
title: One command, and a computer is ready to code with AI.
searchTitle: "Hoprig: Claude Code and OpenCode on any computer or server"
description: Hoprig sets up and keeps Claude Code and OpenCode on any computer or server, syncs projects through GitHub, and runs it all from one dashboard, also on a phone.
kicker: Free · open source (Apache-2.0) · runs on your own computer
lead: Your rules, skills and memory come along to every machine, and every session is on one page, also on your phone.
under: Works on Windows, macOS and Linux. Windows is new: a real home Windows PC has seen less of it than a Linux computer has.
stars: 810
starsRead: 16 Dec 2026
tests: 12,940
testsRun: 16 Dec 2026
heroAlt: The Hoprig dashboard on a desktop and on a phone: Home with the chats and sessions that need you, and a chat waiting for an OK to run the tests
---

# One command, and a computer is ready to code with AI.

Hoprig sets a computer up for coding with AI coding tools (Claude Code, and OpenCode as a second one), keeps your workspace and an AI memory per project in git so they come back on any computer, and moves a session (one conversation with a coding tool) to another provider or account when one reaches its usage limit. It is free and runs on your own computers.

<!-- install -->

## Why Hoprig

Three reasons to code with AI through Hoprig.

:::pillars
:::pillar
### Coding done right, and proven

The AI runs the checks and shows the proof before it says done. You see every change and allow it.

:::note
Rules and skills make it work in order and show proof. They cannot promise the result is right: read the report and try it.
:::
:::
:::pillar pillar-chain
### From an idea to a product live on your own domain

Write a brief, or name a product to learn from. Skills (short instructions for the AI) that fit each step take it from research to live on your own domain, and you say yes to each publishing step.

<!-- chain -->

:::note
Public sources only, never another product's code, text, images or name. Payments, stores, domains and hosting need your own accounts.
:::
:::
:::pillar
### The right model and effort for each part of the work

Turn on **Lead model**: the model you chose plans, and each part goes to the model and effort that fit it. On work with parts that can be done apart, your limit lasts longer, and you see every part's model and tokens.

- **Running and checking** Sonnet, low effort
- **Writing and reviewing code** Opus, high effort
- **Hard problems, the last check** Fable, xhigh effort

:::note
In chats of Claude Code, not in a terminal session. Off until you turn it on.
:::
:::
:::

:::more
- **Skills checked before they go in.** Suggested for your project, risky lines shown; text-only ones go in by themselves with Undo, anything more waits for your yes: [Skills](/docs/skills/).
- **Hands-off while you are away.** It answers some of the coding tool's questions and holds what is yours alone, such as a push to main: [Hands-off](/docs/hands-off/).
- **Preview.** One press gives a link to your site or app, and a QR code to open it on your phone: [Preview](/docs/preview/).
- **Lighter checks.** The optional Light browser kit runs browser checks on a smaller Chrome where no full Chrome is installed: [Light browser](/docs/computer-setup/).
:::

[Why Hoprig in full, with its limits](/why/)

## What does Hoprig do?

Each of these exists somewhere on its own. Hoprig puts them together, on your own computers.

:::cards three
:::card
### 1. It sets up the computer

One line installs Hoprig. It then checks what the computer has and installs what is missing: git, Node.js, Python, GitHub's own program and your sign-in to it, Claude Code, your projects, and the skills (short instructions for the AI) that fit them. It asks nothing on a first run and leaves alone what is already there. Works on Windows, macOS and Linux. A server is set up the same way, and Hoprig then keeps itself and the coding tools up to date.

[A new computer in one run](/use-cases/new-computer/)
:::
:::card
### 2. One workspace that comes back from git

Your projects, their rules and an AI memory per project (your AI brain: what the AI should know and keep) live in git. On the next computer one command brings all of it back where it belongs, and your coding tools read the same rules, skills and memory.

[Two computers, one workspace](/use-cases/two-computers-one-workspace/)
:::
:::card
### 3. A session goes on at a usage limit

Subscriptions, API keys and gateways (one address in front of several AI accounts) are all "providers": what the AI runs on. When one reaches its limit, one tap continues the same conversation on another provider or another Claude account of yours. Auto mode, a choice on the Providers page, can do it for you, in Claude Code.

[What to do at a usage limit](/use-cases/usage-limit/)
:::
:::card
### 4. One way of working for every project

A project made on the Workspace page gets the same folder every time: its rules for the AI, its memory, its docs and its code, all in git. You and the AI always know where things are, in every project.

[Keep an AI-built project in order](/use-cases/messy-ai-project/)
:::
:::card
### 5. Several computers, and your phone

Home PC, office PC and servers are on one page, each with its sessions. The dashboard works in a phone's browser, on the same Wi-Fi or from anywhere with the public link.

[Code from your phone](/use-cases/code-from-your-phone/)
:::
:::card
### 6. Everything from one place

Chats, terminals, an editor, and Work (your tasks and plans in one file). When the work is done, Go live puts it together, runs your checks and, on your tap, your project's own update commands, with one press to take it back. Publishing stays your own press.

[Work, tasks and Go live](/docs/work/)
:::
:::

<!-- proof -->

## Who it is for

Find your case. Each page says who it is for, what Hoprig does step by step with the real commands, what you need, and what it does not do.

<!-- usecases -->

## How it works

:::steps
1. **Install.** Paste [the line of your system](#install) at the top of this page into its terminal (Windows, Mac and Linux each have one). It says what the computer is missing, installs it and asks nothing.
2. **Your browser opens.** Hoprig is open on this computer, already signed in. Its first page says the next step: sign in to Claude, then start your first chat.
3. **Code in a chat.** Pick a project and start a chat with Claude Code or OpenCode, for example "Fix the cart total". You see each change and press **Allow** or **Do not allow**, at your desk or, once you turn it on in Settings, on your phone.
:::

## Compared, honestly

Other tools do some of this, and some of it better. Checked on 17 Nov 2026 from each tool's own pages; the phone rows of Claude Code's own apps were checked again on 16 Dec 2026 (Remote Control still needs a Claude plan, not an API key or a gateway), and the first three rows and Happy's Windows on 17 Dec 2026.

| | Hoprig | Claude Code's own apps | Happy | tmux, SSH and a VPN |
|---|---|---|---|---|
| Picks the model and effort for each part of a task | Yes, with Lead model on, in a chat | Partly: subagents with their own model and effort, and a setting where Opus plans and Sonnet builds | Partly: a model per task, and subagents | Partly: what Claude Code does in a terminal |
| Takes a project from a brief, or a product to learn from, to live, with skills | Yes, the new-project skill; publishing waits for your yes | No such flow on its pages | Not on its page | No |
| Suggests skills that fit and shows their risky lines before they go in | Yes | Partly: it uses skills by itself and suggests none; after an install it lists only a plugin's broad permissions | Not on its page | Partly: what Claude Code does in a terminal |
| Sets up a fresh computer for coding | Yes, on Windows, macOS and Linux | No | No | No |
| Rules, skills and project memory come back on a new computer | Yes, from git | Partly: project memory stays on one computer | No | No |
| A session goes on with another provider or account at a limit | Yes | No: it waits for the reset, or you pay for extra usage | No | No |
| From a phone | Yes, in the browser | Yes, an app | Yes, an app | Yes, in a terminal app |
| From a phone with an API key or a gateway | Yes | No | Not checked | Yes |
| Goes on with your computer switched off | No | Yes, cloud sessions | No | No |
| Windows | Yes, new | Yes | Yes, a desktop app | Depends on the tools |

- [Hoprig and Claude Code's own apps and Remote Control](/compare/claude-code-remote-control/)
- [Hoprig and Happy](/compare/happy/)
- [Hoprig and the do-it-yourself way: tmux, SSH and a VPN](/compare/tmux-ssh-vpn/)

## Questions and answers

:::faq
### What makes Hoprig different?

Three things together: the AI proves its work before it says done, skills take a project from a brief or a product to learn from to live on your own domain, and with **Lead model** each part of a task gets the model and effort that fit it. [Why Hoprig](/why/) has each one in full, with its limits.

### Is Hoprig free?

Yes. It is open source under the [Apache License 2.0](https://github.com/allswebtech/hoprig/blob/main/LICENSE): you may use, change and share the code. It runs on your own computers and has no server of its own, no account and no plan. What can cost money is the provider you choose: a Claude plan, an API key or a gateway.

### Do I need a server?

No. One computer is enough. Your phone reaches it on the same Wi-Fi, or from anywhere with the public link (a free Cloudflare address that Hoprig turns on with one switch). A server helps only as an always-on main computer for several computers.

### Does it work on Windows?

Yes, and it is new. The install line and the tests run on GitHub's Windows machines (with Node.js 24 and 26), and the first run was walked on Windows four ways: a new PC with scripts off, scripts allowed, an administrator window, and Git missing. A real home Windows PC has seen less of Hoprig than a Linux computer has. The same line works on a Mac and on Linux; on a Mac the newer parts (the chat, the editor, the desktop, Work) have not been tried by hand on a real Mac.

### Does it change Claude Code?

No. Hoprig runs the official, unmodified Claude Code and OpenCode, and keeps your accounts on your own computers.

### Is it allowed to go on with a second Claude account?

Hoprig runs the official, unmodified Claude Code, you sign in through Claude Code's own sign-in, and Hoprig has no server and shares no account. Anthropic's [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) (read on 16 Dec 2026) lets you sign in to the unmodified Claude Code with your own Claude subscription, and says plan limits assume ordinary, individual use. Whether going on past a limit on a second plan of your own is acceptable is not clearly settled by the terms, so the surest setup is one subscription, then an API key: [Is this allowed?](/docs/is-this-allowed/)

### Is there a phone app?

No. The dashboard is a web page made to work on a phone: chats, OKs, terminals and the editor. Typing with a real phone's on-screen keyboard in the editor and the chat has not been proven yet.

### Which coding tools does it run?

Claude Code, and OpenCode as a second one. OpenCode runs only on an API key or a gateway, never on a Claude subscription. Codex is not part of this version.

### What are the Operator and Tia?

The **Operator** is one page of the dashboard that lists what needs you now, the most urgent first, with one button for the recommended step, and it does nothing by itself: [see on one page what needs you](/use-cases/what-needs-you/), or read [the Operator guide](/docs/operator/). **Tia** is the dashboard's assistant: you tell her what you want, and what she asks to install, update or restart on your computer comes to you as a card first, at every level. She is experimental and off until you turn her on, and so is everything she may do by herself: [Tia, the assistant](/docs/tia/).

### How ready is it?

Its tests run on Linux, macOS and Windows with Node.js 24 and 26 on every change (the Windows jobs are still allowed to fail). Hoprig needs Node.js 24.13.1 or newer, and the install adds it. What is not proven yet, in one place:

- Windows is new: a real home Windows PC has seen less of Hoprig than a Linux computer has.
- The newer parts (the chat, the editor, the desktop, Work) were tried by hand on Linux and not on a real Mac.
- The last checks of this version ran on stand-ins for the coding tools, not on real Claude Code or OpenCode.
- Typing with a real phone's on-screen keyboard in the editor and the chat has not been proven yet.

Everything that is not built or not proven yet is on one page: [Not built, or not proven yet](/docs/not-proven-yet/).
:::

## Start now

<!-- install -->

Then read [how the install works](/docs/install/), or [find your use case](/use-cases/).
