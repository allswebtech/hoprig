---
who: Putting work live
short: Finished branches put together, your checks run on them, the update on your tap, and one press to take it back.
---

# How do I put finished AI work live, with a way back?

Open **Work → Go live**: pick the finished tasks, and Hoprig puts them together, runs your checks and, on your tap, updates the project. One press takes it back.

![Work, Today tab: the sessions that run or wait, a result ready for your review with Accept and Send back, and a column for each day of the week](/screenshots/work-today-desktop-light.webp)

## Who this is for

Your AI sessions finished their tasks, each on a branch of its own. Now you want them in the real project, live, without typing git commands, and with a sure way back when something is wrong.

## The problem

Each task was checked alone, but nobody checked them together. Putting them live by hand means merging branch after branch, running the tests, running your update commands and hoping. When the site breaks after the update, finding the way back takes longer than the update did. People ask "how do I deploy what Claude Code built" or "how do I roll back an AI change".

## What Hoprig does

1. Open **Work → Go live** and choose the project. The list shows its branches with work that is not in your main branch yet, the tasks of Work first, each with its title. Pick the finished ones and their order.
2. Press **Put them together**: they are joined on one new branch, in a folder of Hoprig's own. Your own folder and its files do not move. When two tasks changed the same lines, it stops and names the two tasks and the files; **Give it to a session** hands the clash to a coding session, and **Go on** joins the next branch once it is solved.
3. The first time, Go live needs your project's check and go-live commands. **Ask a session to add them** opens a chat that looks at how your project is tested, built and started, and proposes them for its `project.json`. The page shows them in full, and none of them runs until you confirm exactly those words with **I have read them: confirm**. A changed command asks again.
4. **Run the check**: your project's own checks run on what was put together, in a fresh folder with only the committed files, one check at a time and not while the computer is overloaded. The card says "Ready: the check passed", or "Failed" with the last lines the check printed.
5. **Go live**, on your tap: the tap shows what will run. Hoprig notes the files you keep (which files, how big, never their contents), runs your update commands, checks that the project answers, and compares the files again. When both are right, Work → Activity says "live since" and the time.
6. When it is not right, the card says which check failed or which kept files changed, and **Take it back** runs your project's own way back. In a terminal: `hoprig ship back`.

## In a terminal

```sh nocopy
hoprig ship status shop                      # what is open for the project "shop"
hoprig ship together shop all work/a work/b  # put two finished branches together
hoprig ship check shop all                   # run the project's checks on them
hoprig ship live shop all                    # update the project, on your yes
hoprig ship back shop                        # take the last go-live back
```

## What you need

- A project in git whose finished work is on branches of its own (Work's **Do it** puts each task on one by default).
- The commands that check and update your project, in its `project.json`: a session can write them for you, and you confirm them once. Where the project runs (your server, your hosting) is yours; Go live runs your own update commands there.

## What it does not do

- It never pushes, merges into your main branch or makes a release tag: publishing stays your own press, separate, always.
- It never runs a project command you have not confirmed on this computer, and the assistant, another computer or a token cannot confirm one for you.
- It does not host your project. It runs the update commands you wrote, on this computer.
- Your check is only as good as the tests it runs. A pass means your checks passed, not that the work is right.
