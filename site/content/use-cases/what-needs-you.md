---
who: Many sessions at once
short: One page lists what needs you, most urgent first, with one button for the recommended step; while Tia's switches are off, nothing happens until you tap.
---

# How do I see on one page what needs me?

Open **Operator**: it lists what needs you across sessions, providers, gateways, repositories and the computer, most urgent first, each with one button for the recommended step.

![The Operator page: what needs you, most urgent first, with the recommended step on each card and Tia's switches beside the list](/screenshots/operator-desktop-light.webp)

## Who this is for

You run several sessions on one or more computers. You do not want to open every page in turn to find the one that stopped, waits for an OK or is at a usage limit.

## The problem

A session that waits for you looks the same as one that works, until you open it. A gateway that stopped, a full disk or a branch that exists only on this computer is on another page again. People ask "how do I know which Claude Code session needs me" or "one dashboard for all my AI coding sessions".

## What Hoprig does

1. **Operator** is in the menu's group **More**, on a phone too. Its number is the count of what needs you; information alone is not counted.
2. **Needs you** lists the items in this order: **Can lose work**, **Stopped**, **Waits for you**, **This computer**, then **For your information**. Inside each group the oldest comes first.
3. A card says what it is about and its facts: for example a session at a usage limit, a question that waits for your answer, a session with no progress for 20 minutes, a provider near its limit, a gateway that does not answer, or a disk 85 % full.
4. The card's one button does the recommended step, such as **Continue on the next provider**, **Open the session** or **Restart the gateway**. The other steps are under **More steps**. **Not now** hides the card until its facts change. **Continue on the next provider** goes to the next provider of your order under Providers → Auto mode, and it does not ask first. When that order holds a pay-per-use API key, the work from there on costs money. A rule of Tia's or **Tia decides** makes that move only at her level **On her own** (Settings → Tia) and only within her daily limit for paid use, which counts it. With no limit set, or the limit used up, the move stays yours: the card says so in one line and offers **Set a daily limit for paid use**. Your own tap is not counted.
5. A step that stops work that runs, or that others will see (such as **Push the branch**), asks you first and says so on the card. If the item changed since you looked, the tap is refused, and the card shows it as it is now.
6. Beside the list: **Computers**, **What Tia does by herself**, **Done by Tia**, **Done by you** (every step you tapped), and **Watched** (what was read, and when). "Nothing needs you now." is said only when every source could be read; otherwise the page names the ones it could not read.

Beside the list, **What Tia does by herself** holds switches that let Tia act without your tap. Each is off at first and none acts while Tia is off. The [Operator guide](/docs/operator/) explains each one and its limits.

Under **Computers**, the switch **Look at my other computers too** (off at first) lets the dashboard read your other computers by itself, at most once a minute. While it is off, they are read only when you open the page or press **Refresh**.

Every step she takes is written under **Done by Tia**, with **Undo** where the step has one.

## What you need

- Hoprig's dashboard on the computer. Nothing to set up: the page reads what the dashboard already watches.
- For Tia's switches: Tia turned on in Settings → Tia, and a provider for her. **Tia decides** and the looks cost tokens of a provider you allowed her. One paid per use is used only at her level **On her own**, only when every provider you allowed her is paid per use (Auto mode counts as paid per use here when its order holds such a provider), and only within her daily limit for paid use (Settings → Tia), which counts each of them.

## What it does not do

- While Tia's rules, **Tia decides** and her looks are off, nothing that spends usage happens until you tap. Hoprig mends by itself what costs nothing, such as a gateway that stopped; everything else is off at first.
- While **Tia decides** is off, a question's card only opens the session: the answer is yours to type.
- What a card says about a repository is as of the last time this computer asked its git server for news (a "fetch", done by you or by **Sync**). The page never asks by itself.
- On another computer's page you see its switches, but you change them on that computer's own dashboard.
- Tia's switches are experimental. Read **Done by Tia** before you leave a rule on.
