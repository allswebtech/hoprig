# Launch: the name, the pages, the store listings, live on the owner's domain

- Applies when the scope is the whole product and it has public pages or store apps: `full`, otherwise `not needed`.
- Light form: none. A rule about store apps has nothing to act on in a project without them.

Everything here is written in `docs/launch.md`: the name and its checks, the brand, the pages, the listing texts and
the launch state of each step.

## Its own name and brand

1. The name: the brief's, or the one the owner's business already has (asked in the one message, point 5, when the
   brief leaves it out). Name candidates only when the brief gives no name and the product is new: three in the
   one message (point 5), each with its reason, the recommended one first. Before a candidate is shown, check a
   product of the same or a close name in the same field, the domain, and the name in both app stores (a web
   search, the registrar's or a public lookup, the stores' search), each with its link and the date. A candidate
   that fails a check is dropped, or shown with what failed.
2. A trademark search is the owner's step: the final report names it, with his country's trademark office and a
   global one (for example WIPO's Global Brand Database). Never call a name free to use.
3. Own words, colours and assets: the brand (the logo or its brief, colours, type, the voice) comes from the
   owner's assets and the design tokens, with nothing of the studied product's marks (its name, logo, colours as a
   brand, slogans or words).

## The launch pages and store texts

4. A landing page: what it is and for whom, the positioning line, the main features with pictures of the owner's
   own product, one main action. It follows the ui, search and performance references like every public page.
5. A pricing page only when the fit says payments or other money is yes; else `n/a` with that reason (`n/a: no
   money`). Prices are the owner's choice: ask in the one message (point 5) with a recommendation, or show
   each as a placeholder marked "price to be set", listed in the final report. A page with a placeholder price
   never goes live.
6. The App Store and Google Play listing texts for each app: the name, the short line or subtitle, the full
   description, keywords where the store has them, what is new, and the list of screenshots of the owner's own
   app, in each app's `STORE_SUBMISSION.md`. A length limit only from the store's own documentation read that day,
   written down with its link and the date; without that, no number.

## Live on the owner's domain

7. The hosting is the one the brief names, else the one of the owner's defaults (`ai_brain/project-defaults.md`);
   with neither, it is a question of the one message with a recommendation. Use a catalog skill for that hosting
   when it is installed (for example `sixpanel` for a SixPanel server), else name it in the final report for the
   owner to add.
8. After the owner's yes (rule 9), ship only by the project's deploy commands (`DEPLOYMENT.md`), never by steps
   that are not written down: the owner's domain, HTTPS with automatic renewal, plain http sent on to https. Then
   check the live site: every public page answers over HTTPS, the page scores, the sitemap and robots.txt.
9. Publishing to production, a store submission, a DNS change and anything that costs money each wait for the
   owner's yes. Accounts (the stores' developer accounts, the registrar, the hosting, payments) are his: never make
   one for him. Until then everything is ready: a staging or preview address where he gave access, and the exact
   steps and commands in the final report. After the owner's yes, ship, check as rule 8 says, and write the address.
10. The launch state in `docs/launch.md` and the final report: each step done (with its address and proof),
    waiting for the owner's yes, or blocked (with what is missing).
