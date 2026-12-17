---
who: Seeing what was built
short: One press starts the site the AI built, a QR code opens it on your phone, and a check says what is broken.
---

# How do I see the site the AI built, on my phone?

Press **Preview** in the chat: Hoprig starts the site or app, and **On my phone** shows a QR code. Scan it with your phone's camera and the site opens there.

<p align="center"><img src="/screenshots/chat-phone-light.webp" alt="A chat on a phone: the OK card with its answers and the message box with its chips" width="250"></p>

## Who this is for

You asked the AI for a website or an app, and you want to look at it and try it, not read its code. Most of all on your phone, where your customers will see it.

## The problem

To see what the AI built, you are told to "run the dev server", find a port, and then it opens only on the computer itself. Your phone cannot reach it. People ask "how do I see my Claude Code app on my phone" or "how do I test the site the AI made". And when the page stays blank, you do not know what to tell the AI.

## What Hoprig does

1. Press **Preview** in the chat's top bar, on a phone too. Hoprig starts the project's site on this computer. The sheet says **Starting…** with the seconds so far, then **Ready**. When Hoprig does not know how to start it, it asks once, **How do I start it?**, and remembers your answer.
2. Or say it in the chat in your own words, such as "I want to see it": a card asks **Start a preview?** first, and starts it on **Start it**.
3. Press **On my phone**: a QR code of the site's link. Scan it with the phone's camera. On the computer itself, **Open** opens it in a new tab.
4. A preview gets a database of its own, filled with demo data where the project has a way to make it. Your app's own database is not touched unless you choose it.
5. Press **Check**: Hoprig opens the site in a browser on this computer at phone, tablet and wide size, takes a picture of each and says in plain words what is wrong, such as a page that stays blank, errors on the page or a page wider than the screen.
6. When it fails or something is wrong, **Ask the chat to fix it** puts the reason and the last lines of output into the message box, ready for you to send.
7. **All previews**, at the foot of every Preview sheet, lists every preview of this computer, with **Stop** on each.

## What you need

- A project with a website or a web app that Hoprig knows how to start, or the command that starts it, typed once.
- For **Check**: Chrome, Chromium or Edge on the computer.

## What it does not do

- It does not keep a temporary address private: anyone who has the link can open it. It stops by itself after 2 hours without a visit.
- It does not put your site live for real: that is [Go live](/use-cases/ship-it-live/) and your own hosting. A preview runs the site as it is being built, not a production build.
- It does not run an iPhone simulator.
- A real Next.js app and a real Vite app through the temporary link have not been tried yet.
