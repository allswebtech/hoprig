# hoprig check

A coding session runs `hoprig check` in a project before it says it is done, and a Work task has to pass the same list.
It prints one line for each check and ends with a code a session can read. It starts no model.

```
hoprig check                                  # the change since your branch left the main one, and new files
hoprig check --base main -- npm test          # the test command is the words after "--"
hoprig check --look http://127.0.0.1:3000/    # also look at a preview that already runs
```

Each line ends as **passed**, **failed** (with the place: file and line) or **not checked** (with why). A check that
could not run is never counted as passed.

| line | what it reads |
|---|---|
| tests | the project's test command, only in the box ([BOX.md](BOX.md)); on a computer with no box: not checked |
| leftovers | to-do marks, debug lines, a focused or skipped test, in the lines the change added |
| secrets | a key, token or password in the lines the change added; named by place, never printed |
| copies | a block of 8 or more lines the change added that also stands elsewhere in the project |
| dependencies | the dependencies the change adds or changes, named so they are seen (this line does not fail) |
| look | with `--look`: a preview that already runs on this computer; page errors, failed requests, sideways scrolling |

The first four read files only. The change is your work against `--base` (default: where your branch left `origin/main`,
`main` or `master`) plus the files git does not know yet. A line you mean to keep, such as a program's own output, carries
the words `hoprig-check-ok`.

The test command is the one you type after `--`, or the one set for the project in Tia's settings. A file of the project
never chooses what runs. The look never starts a preview: with no address, or nothing answering, it is not checked.

Exit code: 0 all passed, 1 a check failed, 3 nothing failed but one could not run, 2 a wrong option.

**In Work.** After a code task's tests, the gate reads the same four lines over the task's branch. A task with a failed
line does not pass, and its card says which line and where. A task whose tests could not run still waits for you, with the
check's line beside it.
