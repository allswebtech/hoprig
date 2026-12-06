# Move Hoprig to another computer

One press on the old computer, one on the new one. The providers, the gateway with its accounts, combos and keys, the
schedules, the chats, the conversations, the workspace map and the workspace credentials arrive sealed and checked, and
the other computers follow the new one as the main computer. Nothing of it is a new page: the button is on Computers, Before you
format this computer, and a card on Computers shows up only while there is something to say.

## The steps

1. On the old computer A: Computers, Before you format this computer, **Move Hoprig to another computer**. Read the
   dry run (**What moves** and **What stays, and why**: names, counts and sizes, never a value) and press **Next**.
2. Type the new computer's name and press **Move**. It must be a computer linked here and marked as yours; a computer
   marked not yours can never be the receiver. A is still the main computer.
3. On the new computer N: Computers shows one card, with what it would get. `Make this my hub` or **Discard**.
4. A hands over (it commands nobody from then on), N swaps the files in, N revokes A's token in its own list and
   starts as the main computer. The computers A had linked follow N (the follow notice, a separate part of Hoprig); N's
   Computers page says how many still have to follow, and A is kept on until they have.

## What moves, and what never does

| Group | Moves |
| --- | --- |
| Settings | The settings about how you work (a list of keys, `SETTINGS_MOVE` in `src/move/bundle.mjs`) |
| Providers | The provider profiles with their keys (also a setup-token subscription), the per-folder choice, the gateways added by address |
| Gateway | Its data folder, copied while it is stopped: `storage.sqlite` with `-wal` and `-shm`, `server.env` (the key that opens the accounts), the first password. Not its command token, backups or logs (logs and backups only if you tick them) |
| Links | The list of computers (name, label, how linked), never a token |
| Records | Chats, the Work history, the coding tool's conversations (the folder names are rewritten for the new home path) |
| Schedules | What each schedule handled last, so one never runs on two computers |
| Workspace map | `ai_brain/workspace.json` |
| Workspace credentials | The credentials folder, through the same part of Hoprig that moves credentials by itself (`credmove.mjs`, the whole folder) |
| Sign-in | Only with the switch **Also move the Claude sign-in (this computer signs out)**, off by default |

Never copied, because a copy would make two of one computer (`NEVER_COPIED` in `src/move/bundle.mjs`, pinned by a
test file by file): the computer's id, label and Work writer id, the transfer keys and the keys you trusted, the
browsers signed in here, the machine tokens and join secrets, Tia's and the command tokens, the process and run files,
the service units, and the settings `server`, `computer` and `publicLink`. The public address stays bound to the old
computer's tunnel: set it up on the new one. Project files are not in the bundle: Workspace, Get brings them.

The sign-in switch moves the login file (and Codex's) and deletes the old computer's copy WITHOUT calling the maker's
sign-out, which could end the new computer's copy too. On macOS the sign-in is in the Keychain, not a file: it stays,
and the new computer shows **Sign in here**.

## How it is sealed

The bundle is one file in a plain container, cut into parts of 4 MB. Each part is sealed with the sealed message of
`src/workspace/transferkeys.mjs` (a purpose of its own, `hoprig move v1`; X25519, HKDF-SHA256, AES-256-GCM, an Ed25519
signature of the sender), no second scheme. The signed header of every part holds the receiver's label and id, the
receiver's one-time number, the part's index, the number of parts, and the size and SHA-256 of the whole. The
receiver's key is read from the AI brain and pinned, never taken from the link; a key that changed blocks until you
press Trust. A move carries at most 2 GB (the dry run says when it is more).

The receiver opens every part in memory and checks the receiver, the signature, the age (15 minutes), the number, every
index and the hash of the whole BEFORE one byte is written. Only then is the bundle written, to a temporary folder in
its state folder (600 in 700). Its own state is not touched until you press: Discard removes the temporary folder, so
the computer is what it was, byte for byte. On confirm, in this order: the gateway check (the copy is started on a
free loopback port and must report the numbers of the dry run), the old computer hands over, the files its state
would lose are copied to `move-kept/kept-DATE`, the staged files are swapped in rewritten for it, A's token is revoked,
N starts as the main computer. A swap that fails puts the kept files back.

## The old computer afterwards

`movedTo` is in its settings, so it survives a restart. From then on it refuses every act of a main computer (a session or chat start,
a schedule, the Auto switch, a command sent on to another computer) with one sentence, its scheduler does not run, and
its gateway and public link are stopped. The providers and the gateway's data are in one backup sealed to its own key
and removed from their places. After 7 days the backup is deleted for good (the page says so a day before).

**Undo, the new computer alive:** at the confirm the new computer keeps the old one's token as a back right for 7 days:
it reaches only the four routes of the move back and nothing else. Press Undo on the old computer, then Move Hoprig back
here: it asks the new one over the link it already has, with a one-time number of its own. The new computer shows one
card: Move it back (the same dry run, then the old computer's name typed) or Not now. Its press seals its whole state now
(what was added or written there since the move comes along) for the old computer's key from the AI brain, in its state
folder (600 in 700, one hour). The old computer fetches every part (it dials, the new one never has to) and checks it as
a receiver does, then confirms by itself: the new one hands over, the old one swaps it in and is the main computer again at the
next epoch, its gateway comes back at a boot. The new one then tells its linked computers to follow the old one, and the back
right goes. The old computer alone decides each step; a cut leaves one main computer or the state before the press. After
that the old computer tells every computer that still holds its token to cancel what waited there for another one (`POST
/api/follow/cancel`). After 7 days the back right is deleted (the new computer's Activity says so) and the old computer
says the undo is over, with no button; the day before it says tomorrow the undo ends. **The new computer lost:** type its
name and press Restore here; the computers that had followed it are linked again with a code.

## Routes

On the old computer (the owner's own page only, never Tia, a token or a linked computer): `POST /api/move/look`,
`POST /api/move/start`, `POST /api/move/undo`, `GET /api/move/state`. On the new computer: `POST /api/move/expect`,
`POST /api/move/receive`, `GET /api/move/peer` and `POST /api/move/handedover` (the present main computer's token only: it can
stage, never write), and `POST /api/move/confirm`, `POST /api/move/discard`, `POST /api/move/back`,
`POST /api/move/back/refuse` (the owner's own page only). On the new computer for the old one's back right only, for 7
days: `POST /api/move/back/ask`, `GET /api/move/back/state`, `GET /api/move/back/part`, `POST /api/move/back/step`.

## Seams for the follow part

After the confirm the new computer writes `move-follow.json` in its state folder (the old main computer's label and id, and the
computers it had linked, without tokens) and sets `hubEpoch` in its settings; the old computer's `movedTo` holds the
same epoch. The notice that makes the other computers follow, and the page line "1 computer still has to follow", read
those two.
