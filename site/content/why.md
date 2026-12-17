---
title: "Why Hoprig: what sets it apart"
description: Coding that is proven before it is called done, an idea taken to a product live on your own domain, and the right model and effort for each part.
---

# Why Hoprig

Hoprig is free and open source, runs on your own computers and runs the official, unmodified Claude Code. Three reasons set it apart, each here with what it does not promise.

## Coding done right, and proven

The AI runs the checks and shows the proof before it says done. You see every change and allow it.

- **Working rules** (one press to add, on a computer's **Setup** page) make the coding tool run the project's checks and show the proof before it says "done".
- **You allow each change.** Each one shows as a diff with **Allow** and **Do not allow**, at your desk or, once you turn it on in Settings, on your phone.
- **A new project gets its documents first**: the flows, a test matrix, a checklist with a row for every rule, and the decisions, before any code. It is built in a fixed order and ends with a review and a report with proof.
- **With Lead model on**, the last check of a task goes to the strongest model.

**Its limit:** skills and rules are instructions the coding tool follows. They make it work in order and show proof; they cannot promise that the result is right. Read the report and try the product.

## From an idea to a product live on your own domain

Write a brief, or name a product to learn from. Skills (short instructions for the AI) that fit each step take it from research to live on your own domain, and you say yes to each publishing step. The bundled **new-project** skill holds the steps: paste the brief into **New project** on the **Workspace** page and press **Create and start with AI** ([start a new project from a brief](/use-cases/new-project-from-a-brief/)).

<!-- chain -->

**The skills by themselves.** Hoprig suggests the reviewed skills that fit what your project is made of (read from its files, no AI) and shows each one's risky lines before it goes in. With Lead model on, the lead is told to name the fitting skill in each part's brief.

**Its limits:** public sources only, never another product's code, text, images, logo or name. Payments, app stores, domains and hosting need your own accounts, and anything that publishes or costs money waits for your yes. The parity score compares your version with what can be seen of the other product in public, not with its code. The skill is instructions too: read its report.

## The right model and effort for each part of the work

Turn on **Lead model** (in the chat's model menu, under Effort): the model you chose plans the task and hands each part to a helper by its kind of work. The models come from your provider's own list; a kind your provider lacks goes to the next one it has.

| Kind of work | Model | Effort |
|---|---|---|
| Running and recording (tests, builds, searches, logs, mechanical edits) | Sonnet | low |
| Writing and reviewing code | Opus | high |
| An unknown cause, a design decision or the last check | Fable (Opus where the provider has no Fable) | xhigh |

- **Helpers run on** can put the helpers on an API key or a gateway, so a Claude plan's limit is kept for the lead.
- **Who did what**, in the chat's side rail, shows each part with its model and its tokens, and one total per tier.
- **Ultracode**, a switch in the same menu, is there for wide work.

**Its limits:** only in chats of Claude Code, not in a terminal session and not in OpenCode. Off until you turn it on. It pays on work with parts that can be done apart, where cheaper models do most parts; on a small task it costs more, three to six times the tokens in our tests, and the line under the switch says so. No saving of tokens or time was measured as a number: what you see is every part's tokens.

## More that sets Hoprig apart

- **A session goes on at a usage limit.** One tap, or Auto mode, moves the same conversation to another provider or account: [what to do at a usage limit](/use-cases/usage-limit/).
- **One set-up command for any computer.** Windows, macOS, Linux or a server: it installs what is missing and asks nothing: [a new computer in one run](/use-cases/new-computer/).
- **One AI brain in git.** Rules, skills and a memory per project come back on every computer: [two computers, one workspace](/use-cases/two-computers-one-workspace/).
- **Skills checked before they go in.** Suggested from what your project is made of, a scan of risky lines, pinned to the reviewed version; a catalog skill that is only text and passes the scan goes in by itself with Undo, anything more waits for your yes; new skills drafted from work you corrected, at most three a week, none installed without you: [Skills](/docs/skills/).
- **Several computers, and your phone.** Home PC, office PC and servers on one page; the whole dashboard in a phone's browser; one switch for a public link: [code from your phone](/use-cases/code-from-your-phone/).
- **Hands-off while you are away.** It answers some of the coding tool's questions by itself (the option the tool marked as recommended, or your note for the project) and holds as your card what is yours alone: a push to main, a release, a pull request, a delete outside the session's folder. Off until you turn it on, and not on Windows: [Hands-off](/docs/hands-off/).
- **Work and Go live.** Tasks and plans, Plan with AI, Do it on a branch of its own, Accept or Send back; Go live puts finished work together, runs your checks and your update commands on your tap, with one press to take it back: [Work](/docs/work/).
- **Operator.** One page with what stopped or is about to, the most urgent first; what costs nothing it mends by itself: [see on one page what needs you](/use-cases/what-needs-you/).
- **Tia, the assistant.** Say or type what you want; what she asks to install, update or restart on your computer comes to you as a card first. Off until you turn her on: [Tia, the assistant](/docs/tia/).
- **Preview.** One press gives a link to your site or app, and a QR code to open it on your phone: [Preview](/docs/preview/).
- **Lighter checks.** The optional Light browser kit runs browser checks on Chrome's headless shell, a smaller Chrome, where no full Chrome is installed: [computer setup](/docs/computer-setup/).
- **Free and yours.** Open source (Apache-2.0), runs on your own computers, the official unmodified Claude Code, your own plan or key.

## What it does not do

- No cloud: the computer must be on for its sessions to run or be reached.
- It does not replace the coding tools: it runs the official, unmodified Claude Code and OpenCode, and you need a provider for them.
- Skills and rules make the AI work in order and show proof; they cannot promise that the result is right.
- It never takes another product's code, text, images, logo or name: it learns from public sources only.
- From an idea to live, nothing that publishes or costs money happens without your yes, and payments, stores, domains and hosting are your own accounts.
- Lead model is not in a terminal session or in OpenCode, and on a small task it costs more tokens.
- No numbers of tokens or time saved were measured.
- Everything that is not built or not proven yet is on one page: [Not built, or not proven yet](/docs/not-proven-yet/).

## Questions and answers

### What makes Hoprig different from Claude Code on its own?

It runs the official Claude Code and adds three things around it: working rules that make it prove its work, skills that take a project from a brief to live on your own domain, and Lead model, which gives each part of a task the model and effort that fit it. It also sets up the computer, keeps your workspace in git and moves a session to another provider at a usage limit.

### Can it build my own version of a product I like?

It studies the product from public sources only (its public pages, screenshots, store listings and docs), builds your own version with its own name, words and look, and compares the two with a parity score. It never takes the other product's code, text, images, logo or name, and what publishes or costs money waits for your yes.

### Does Lead model save tokens?

On work with parts that can be done apart, cheaper models do most parts, and **Helpers run on** can put them on an API key or a gateway so a Claude plan's limit is kept for the lead. On a small task it costs more: three to six times the tokens in our tests. No saving was measured as a number; the chat shows every part's model and tokens.

### Is it free?

Yes. It is open source under the [Apache License 2.0](https://github.com/allswebtech/hoprig/blob/main/LICENSE) and runs on your own computers. What can cost money is the provider you choose: a Claude plan, an API key or a gateway.
