---
who: Starting from an idea
short: Write the brief once, or name a product to learn from; the AI fits the work, asks you once, writes the documents, then builds with proof.
---

# How do I start a new project with Claude Code from a written brief?

Paste your brief into **New project** on the **Workspace** page and press **Create and start with AI**: a session asks its open questions in one message, then builds.

![The Workspace page: New project and Add a project at the top, the projects not in step with git, and each project with its sessions](/screenshots/workspace-desktop-light.webp)

## Who this is for

You have an idea for a website, an app or a tool, written down in a few paragraphs, or a product you admire and want your own version of. You want the AI to build it the way a careful team would: the right parts for its size, documents first, checks at the end.

## The problem

People ask "what should I tell Claude Code before it starts a new project" or "how do I stop the AI from over-building a small site". A brief pasted into a chat is lost with the chat. The AI asks questions one at a time, or none at all, and a small website gets the machinery of a large product, or a product with accounts gets the shortcuts of a toy.

## What Hoprig does

1. Write the brief in a file, in your own words. It is kept as you wrote it. To learn from a product, name it in the brief: "like ...", a rival by name or a link to it; the study needs a named product, a rival or a link.
2. Open **Workspace → New project**, type the name and paste the brief: it makes the project's folder in git (a record of every version of your files), keeps the brief, unchanged, as `docs/brief.md`, and puts the bundled **new-project** skill into the project. Its step "What it creates" shows first what it would make, before anything is made. In a terminal: `hop project new shop --brief brief.md --start`, and `--dry-run` shows first what it would make.
3. Answer **What kind of project is it?**, your hint of what it is, and **What should the AI build?**: **The whole product** has the AI build the whole product; **The set-up only** only its foundation. In a terminal: `--kind` (`website`, `web-app`, `multi-tenant`, `internal`, `api`, `mobile-first`, `cli`, `library`, `extension`, `desktop`), `--scope product` or `--scope setup`.
4. Leave **Start with AI** on, choose the coding tool, the provider, the model and the effort, then press **Create and start with AI**.
5. **Start with AI** (in a terminal, `--start`) opens a session in the App that begins with the skill. It works out what kind of project it is, how big its data and its traffic can get, and which of its parts apply in full, in a light form or not at all. It shows you that in one message, with a recommended answer to every open question, and waits for your one reply.
6. Then it writes the project's documents (the brief, the flows, a test matrix, a checklist with a row for every rule, the decisions) before any code, builds in a fixed order, clicks through every flow in a browser, and ends with a review and a report with proof.
7. Your own defaults (the language you are answered in, your country, your providers, your hosting) are read from `ai_brain/project-defaults.md` in your workspace when that file is there. Hoprig never writes it.

## From research to live

The skill goes through these steps in order. Steps 1, 7 and 8 run only when you name a product to learn from; steps 9 to 11 only for the whole product with public pages or apps.

1. **Studies products like yours**, from public sources only: their public pages, screenshots, store listings and docs. It maps their screens, flows, components and data model, each row with its link and the date it was read, in `docs/recon-map.md`.
2. **Plans** the stack, the database schema and the API from that map.
3. **Sets the design**: colours, type, spacing and components, as tokens, with your own assets. Where the `ui-ux-design` skill is installed, it follows that skill's method.
4. **Builds your app screen by screen** from the map.
5. **Adds** sign-in, the database, payments and integrations, where your brief has them.
6. **Clicks through every flow** in a browser and fixes the bugs it finds.
7. **Compares** your version with the product it studied: a parity score (what is built, plus half of what is partly built, out of every row of the map you did not leave out on purpose) and the list of what is still missing.
8. **Reads what that product's users complain about** in real public reviews, turns the top complaints into fixes and writes one line on what your version does better.
9. **Names and brands your version** so it is yours: name ideas checked against products of the same name, the domain and the app stores; its own words, colours and look.
10. **Writes the launch pages**: a landing page, a pricing page, and the App Store and Google Play listing texts.
11. **Ships it live on your own domain**, with HTTPS, on the hosting you name in the brief or in your defaults, once you say yes.

The one message at the start also lists the products it will study and asks for the name and your prices, each with a recommended answer.

## In a terminal

```sh
hop project new shop --brief brief.md --kind web-app --dry-run
hop project new shop --brief brief.md --kind web-app --start
```

## What you need

- Hoprig, and a provider for the coding tool (a Claude sign-in, an API key or a gateway it runs on): press **Add provider** on the **Providers** page, or in a terminal `hop add`.
- The dashboard running on the computer for `--start`: it is the dashboard that opens the session. Without it the project is made, and later **New session** on the project's page (in a terminal, `hop project start shop`) starts the session.

## What it does not do

- The skill is instructions the coding tool follows. It makes the AI work in order and show proof; it cannot promise that the result is right. Read its report and try the product.
- A rule that protects people or data is never made lighter by the kind or the size of a project.
- The kind is a hint: the skill decides the kind from the brief and tells you what it read.
- A product you name is studied from public sources only: no page behind a sign-in, no paid content, and each site's robots.txt and terms are respected. Nothing of that product goes into yours: not its code, text, images, logo or name. Screenshots are notes for the map, never part of your product.
- The parity score compares with what can be seen in public, not with the other product's code.
- Accounts are yours: the app stores, the domain, the hosting and payments. Publishing, a store submission, a DNS change and anything that costs money wait for your yes. A trademark search for the name is your step; the report says where.
- Run on Linux only, in temporary homes, in this version.
