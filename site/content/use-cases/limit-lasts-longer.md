---
who: A Claude plan that runs out
short: One switch: the model you chose plans, cheaper models do the parts that fit them, and you see every part's tokens.
---

# My Claude limit runs out too fast. How do I get more done with it?

Turn on **Lead model** in a chat: the model you chose plans the task, and each part goes to the model and effort that fit it, so the strongest model is spent only where it counts.

![A chat: the to-do list, a changed file, and Claude Code asking to run the tests, with Do not allow and Allow, more answers under its arrow](/screenshots/chat-desktop-light.webp)

## Who this is for

You have a Claude Pro or Max plan and reach its limit by mid-day. Most of what the AI does in a day is running tests, reading logs and small edits, yet all of it runs on the same strong model.

## The problem

Every part of a task costs the same model's tokens: the test run, the search through files and the hard design question alike. People ask "how do I make my Claude Code limit last longer" or "which model should I use for what". Choosing a model for each step by hand is slow, and nobody does it every time.

## What Hoprig does

1. In a chat, open the model menu, then **Effort**, and turn on **Lead model** (off at first). The model you chose becomes the lead: it plans the task and hands each part to a helper by its kind of work. One line under the switch says which models it will use, before anything starts.
2. The helpers go by a fixed table: running and checking (tests, builds, searches, logs, small mechanical edits) to Sonnet at low effort; writing and reviewing code to Opus at high effort; an unknown cause, a design decision or the last check to Fable at xhigh effort, or to Opus where your provider has no Fable. The models come from your provider's own list.
3. To keep your plan for the lead: **Helpers run on** (shown while Lead model is on) puts the helpers on an API key or a gateway you added under **Providers**. Helpers never fall back to your Claude plan by themselves.
4. **Who did what**, in the chat's side rail or its ⋮ menu, shows each part with its model and its tokens, and one total per tier, so you see where your limit went.
5. To have it in every new chat: **Settings → New sessions** has the same switch. Or say it in the chat in your own words, such as "use Lead model for this chat"; one quiet line says what changed, with **Undo**.
6. When the limit comes anyway, the chat goes on with another provider of yours: see [I hit the usage limit](/use-cases/usage-limit/).

## What you need

- Claude Code in a chat of the App, with a Claude plan, an API key or a gateway.
- For **Helpers run on**: an API key or a gateway as a second provider.

## What it does not do

- It does not help on a small task: there the lead and its helpers cost more than one model alone (three to six times the tokens in Hoprig's tests). It pays on work with parts that can be done apart.
- It does not work in a terminal session, or with OpenCode: only in chats of Claude Code.
- It does not promise a number of tokens saved: none was measured. **Who did what** shows what each part really cost.
- It does not give you more usage on your plan. The same limit lasts longer only because cheaper models do the parts that fit them.
