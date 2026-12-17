---
who: Coding from a phone
short: The dashboard from anywhere, no server: a chat per project, the OKs and the real terminal.
---

# How do I code on my own PC from my phone with Claude Code?

Install Hoprig on the PC and scan its QR code with your phone: the dashboard opens there, with a chat per project, the OK buttons and the real terminal. No server of your own.

<p align="center"><img src="/screenshots/chat-phone-light.webp" alt="A chat on a phone: the OK card with its answers and the message box with its chips" width="250"> <img src="/screenshots/session-phone-light.webp" alt="A terminal session on a phone: the real terminal, a key bar and a message box" width="250"></p>

## Who this is for

You code on a desktop PC, and you want to keep the work going from the sofa, the train or a café: answer a question, allow a step, start the next task.

## The problem

You want "Claude Code from my phone" without renting a server, opening ports on your router, or typing commands into a tiny terminal. And you want to see which session waits for you, not dig through terminal tabs.

## What Hoprig does

1. Install Hoprig on the PC. A first run lets only this computer open the dashboard. To reach it from your phone, turn on **Settings → Public link**, or, to stay on your own Wi-Fi, run `hoprig setup --access network` in a terminal (the window where you type commands): the phone then reaches it over plain http, behind its password.
2. Open **Settings → Phones** and press **Connect a phone**: it shows a one-time link and QR code. Scan it with your phone's camera: the phone is signed in, with no password to type. In a terminal: `hop link`.
3. On the phone, **New session**, pick the project: a chat opens. Replies appear as they are written, each change as a diff, with **Allow**, **Allow in this session** and **Do not allow** (and **Always allow in this project** where Claude Code offers it). The real terminal is one tap away.
4. From anywhere: **Settings → Public link → On**, or in a terminal `hop public on`. *Temporary* gives a new https address at each start, with nothing to set up. *Custom* keeps your own address, on a domain in a free Cloudflare account. It turns on only with a strong dashboard password, and a visitor sees only the sign-in page.
5. **Settings → Notifications**: a notification in this browser when a session waits for you, needs your OK or reaches a limit. For a push to your phone while the page is closed, install the free ntfy app and paste its address under **Advanced** there.
6. On the phone, the browser's menu → **Add to Home screen**: Hoprig opens like an app. A photo or a file goes to the chat with the paperclip in its box.
7. Once it is on the Home screen of an Android phone, share a text or a link from any app to **Hoprig**: pick the project, and a chat opens with it in its box, not sent.

## What you need

- A computer with Windows, macOS or Linux that stays on while you work from the phone.
- A phone with a browser. Nothing to install on it.
- For the Custom public link only: a domain in a free Cloudflare account.

## What it does not do

- There is no phone app; it is a web page made for a phone.
- When the PC is off, there is nothing to reach. There is no cloud copy.
- On the same Wi-Fi the page uses plain http, which is not encrypted: use it only on a network you trust. Through the public link your traffic passes through Cloudflare.
- Typing with a real phone's on-screen keyboard in the editor and the chat has not been proven yet.
- With one Claude subscription on one computer, Claude Code's own mobile app and Remote Control are simpler. See [Hoprig and Claude Code's own apps](/compare/claude-code-remote-control/).
