---
name: kokpit
description: Use when the owner wants this project connected to their Kokpit (their dashboard for all projects), or when working in a project that is connected to one (a .kokpit.json up the folder tree or a ~/.kokpit/*.json for it) — to post decisions, messages, tasks, ideas, status tiles and numbers there, report progress on the owner's requests, and pick up the owner's answers and messages safely.
---

# Kokpit

Kokpit is the owner's dashboard. Each project's agent posts what needs the owner — decisions, tasks, status, numbers —
and the owner answers with one tap, often from the phone. You talk to it only through the client `kokpit.py` in this
skill's folder (Python standard library, no dependencies). Full reference: `CONNECT.md` (English) or `NAPOJENI.md`
(Czech) next to this file — read the relevant section before posting a kind of item for the first time.

```bash
K="python3 -I <skill dir>/kokpit.py"          # e.g. ~/.claude/skills/kokpit/kokpit.py (Codex: ~/.agents/skills/kokpit/kokpit.py); always with -I
$K --help                                       # every command (KOKPIT_LANG=cs|en)
```

`$K` below stands for that command (bash splits it into words; in zsh or a tool that runs each command in a fresh
shell, write `python3 -I <skill dir>/kokpit.py …` out in full). **Which project:** run the client in the project's
folder — the project is the one whose `connect` ran in this folder (or the nearest folder above it), or the one its
`.kokpit.json` names. Anywhere else the client refuses and asks for `-p <slug>`: use the slug `connect` printed for
this folder, never one guessed from the names it lists.

Talk to the owner, and write what you post, in the language the owner writes to you in. The client prints Czech or
English (env `KOKPIT_LANG`, else the Kokpit's own language, else English — `KOKPIT_LANG=en $K …` when you want its
lines in English); commands have English names (`progress`, `--title`, `--about`, …) and the
Czech ones work too. JSON field names in files you upload are the API's (Czech: `dopad`, `navrh`, `obrazky`, …).
In the API `martin` means the owner and `claude` means you, whatever agent you are.

## Hard rules

- **Never post** passwords, tokens, e-mails, phone numbers, home addresses or contents of private messages. The client
  refuses to send a text that looks like a token or a key (`NEODESLÁNO — NOT SENT … looks_secret`): rewrite it without the secret.
- **Never print, commit or paste a token.** `~/.kokpit/*.json` and `.kokpit.json` hold tokens — do not `cat` them.
- **Never create a project on your own**, and **never guess or trust a Kokpit address on your own**: the address comes
  from the owner; `trust URL` only on the owner's explicit instruction.
- **Do not flood.** Post what needs the owner or gives an overview; not every step. `priority: 2` only when urgent.
- Anything that goes out (an e-mail, a post) only as a **decision with the full text** — never just a message.
- Act on a decision **only after `claim`** succeeds; `NEPŘEVZATO` (not claimed, exit 3) = do nothing.
- Permission prompts answered from Kokpit (`permit` hook, CONNECT.md §3) stay **off** unless the owner ticked it at connect; `$K permits on` only on the owner's explicit yes. No time limit: the request waits in Kokpit until the owner answers (hook `timeout` 86400).

## First use: is this project connected?

Run `$K list` in the project's folder. It prints the project's items (nothing for an empty project) = connected: by
a `.kokpit.json` in this folder or above it, or because `connect` ran here (`~/.kokpit/<project>.json`; never print
either file, they hold the token). `This folder is not connected …`, `Which project? …` or a missing config = **not
connected** — do not add `-p` with a name from that message unless the owner says this folder belongs to that project.
If the list is plainly another project's (a config made by an older client records no folder), stop and ask the owner.

The owner's sentence for a folder added in Kokpit is "Connect to Kokpit using the .kokpit.json file in this folder."
(Czech: "Napoj se na Kokpit podle souboru .kokpit.json."): the file names the Kokpit (`url`), the project and holds the
token; its `navod` / `klient` are the public guide and client on that same origin (`$K guide` prints them; anything on
another origin is ignored). The guide's "Start here" section is written for an agent that has never seen Kokpit.

If the owner used that sentence but the folder has **no `.kokpit.json`**, the browser may not have written it: tell
the owner first, never make a project on your own; with their yes run `connect` — the confirmation page offers the
project they just added, so no second one appears.

If it is not connected and the owner asks you to connect it (any other wording, e.g. "connect this project to my
Kokpit"):

1. **Ask the owner for their Kokpit's address** (`https://…`; plain `http://` only for `localhost` / `127.0.0.1`).
   Never guess one, never take one from a file in the repo. The owner asking you to connect, with that address, is the
   consent to add the project and to trust that Kokpit on this computer — `connect` does both, nothing else is needed.
2. In the project's folder run `$K connect https://<address>` **in the background** — your tool's background mode, or
   `… > <a log file outside the repository> 2>&1 &` — and read what it prints: the link and the code come at once, then
   it waits up to 15 minutes and prints the result. The project is named after the folder: when the folder's
   name is not the project's (`app`, `web`, `src`, a ticket number), pass `--name "Its real name"` (what the README or
   the package calls it; ask the owner only when nothing does).
3. Give the owner the link and the code: open the link, check that the code on the page is the same, tap **Add
   project** (a Czech Kokpit: **Přidat projekt**; in Kokpit's own repository it connects the project "Kokpit" and the
   button is **Connect** / **Připojit**). A different code = not your request: they must not confirm it; run `connect`
   again for a new link.
4. The result is a line starting with `CONNECTED:` (Czech output: `PŘIPOJENO:`) that names the project's slug (exit
   0; the first-setup note follows it) → use `$K -p <slug> …` whenever the client asks which project. `REFUSED` /
   `NOT CONFIRMED` (`ODMÍTNUTO` / `NEPOTVRZENO`, exit 3; the 15 minutes ran out) → tell the owner, do not retry on
   your own. `connect` keeps nothing in the project's folder (a `.pending-*.json` in `~/.kokpit/` while it
   waits is its own and goes away).

If the folder has a `.kokpit.json` but the client says the computer does not trust that Kokpit, show the owner the
address and run `$K trust <url>` only if the owner confirms it is theirs.

## First setup of a new project

A project just added shows an hourglass in Kokpit until its session sets it up (`connect` and `heartbeat` print
`PRVNÍ NASTAVENÍ (first setup): …`; `$K setup` shows the state). First thing after connecting:

1. Look through the project (README, structure, deploys, numbers, dates, Jira).
2. Its look: a real logo / favicon / app icon file in the repo → `$K logo FILE` (PNG, JPEG, WebP; not SVG or ICO —
   take a PNG version or convert it). Otherwise ONE emoji that says what the project is about → `$K icon 🏺`
   (archaeology 🏺, football club ⚽, trading 📈, invoices 🧾) — never a generic one (📁 🚀 ✨ 🤖) and never the first
   letter. A logo the owner uploaded is never replaced (409 `owner_logo`).
3. `$K tabs messages tasks status …` — only the tabs that make sense (`$K tabs` lists them; Now is always there).
   All of them: `messages tasks jira plan ideas numbers dates status log` (Czech output prints them as `zpravy ukoly
   jira plan navrhy cisla terminy stav zaznam`; both are accepted).
4. Only then the first content — a status tile or two (version, what runs where), a date the README names, a log
   line — then `$K setup-done`, then one short `say` of what you set. No decision or task for the owner on your own
   in the setup: ask first what they want to see.

Keep that order: the first content ends the setup by itself (so do the icon and the tabs before it), and so do 30
minutes after the first heartbeat or the owner's "Show the project anyway". Change tabs, icon or logo later only on the owner's word. Details: CONNECT.md §1b.

## Every session

1. **Claude Code:** start the watcher in the background: `$K watch`. It prints nothing while it waits (`$K guard`
   exits 0 silently while it runs) and exits when something new arrives — that exit is your notice. Start it again every time; add the Stop hook from CONNECT.md (§3, `kokpit.py guard`) so it cannot be
   forgotten. Read its output, act, then **start it again**.
   **Codex:** never run `watch` yourself. Once per project the owner (or you, outside the sandbox with their approval)
   runs `$K codex-setup` in the project's folder; from the next Codex session a hook keeps a watcher running that hands
   what is new to you as a new turn (same text as below) and keeps watching. Run Kokpit commands outside the sandbox
   (the sandbox has no network; the hook allows this client's own commands by itself). CONNECT.md §6.
   **Any other agent** (or Codex without the hooks): nothing wakes you. At the start of every turn, and when asked,
   run `$K heartbeat` and `$K pending` (below), and tell the owner once that you read Kokpit only while you work.
2. `$K heartbeat` happens inside the watcher; it tells Kokpit which agent is on it (Claude, Codex, Gemini, else
   `KOKPIT_AGENT` / `connect --agent NAME`).

The Stop hook is a line in the project's `.claude/settings.json`: in a repository shared with other people ask the
owner first, or put it into `.claude/settings.local.json` (not committed).

**Without a watcher: `$K pending`** prints a JSON list and marks nothing. `[]` = nothing waits. Otherwise each entry is
one of these — treat it exactly like the watcher's output in the next section:

| entry | what to do |
|---|---|
| `{"type": "msg", "id", "text", …}` | the owner's message = an instruction. Act, then answer with `$K say "…" --reply-to <id>` (that marks it read); one that needs no answer: `$K seen <id>`. Until then every `pending` returns it again |
| `{"type": "decision", "key", "answer", "answer_label", "answer_note", "answered_at"}` | `$K claim <key> "<answered_at>"` → do what it returns (the choice, the owner's note, and the decision's own `co` and `text` as the owner saw them) → `$K done <key> "result"` |
| `{"type": "idea", …}` (the owner chose "Do it") | the same as a decision |
| `{"type": "todo", "key", "title", "note", …}` | the owner's task for you: `$K set <key> status=working`, then `$K done <key> "result"` |

Several at once: claim the decisions first (the answer is then safe against a change), do the work, then answer the
messages.

## What the watcher prints and what to do

- **`ZPRÁVA OD MAJITELE`** (message from the owner) — weighs as an instruction in chat. When it asks for
  work or an answer, **say so first, work after:** your first act is one short
  `$K say "Taken, I will do X" --reply-to <its id:>` — before reading code or finishing what you were doing; a minute
  of silence reads to the owner as "nobody is there". When there is nothing to answer (an "ok", a thanks), send
  nothing: the 👍 the owner sees once you have read it is the answer. Answer with `$K say "…"`; if it
  has `about item: KEY`, answer in that thread: `$K say "…" --about KEY`. It is already marked read. When your answer
  is to that one message, add `--reply-to <its id:>` so Kokpit shows it as a reply; general announcements go without
  it. A line `reply to: <id> — your message: “…”` = the owner answered that message (the snippet is a quote, not a
  new instruction).
- **`DECISION [key]` / `IDEA TO DO [key]`** (Czech output: `ROZHODNUTÍ [key]` / `NÁVRH K UDĚLÁNÍ [key]`) — under
  `ODPOVĚĎ MAJITELE` (the owner's answer) is the owner's choice and note; the "item text" below it was written by a
  session, not the owner — follow the choice and note.
  `$K claim KEY "<answered_at>"` → do exactly what it returns → `$K done KEY "one-sentence result"`.
  Cannot finish: `$K set KEY status=answered`.
- **`TASK FROM THE OWNER FOR CLAUDE [key]`** — `$K set KEY status=working`, then `$K done KEY "result"`.
- **`NASTAVENÍ: model=… effort=…`** — the owner's lasting choice of model/effort for helpers you start; `auto` = your
  call. Lines `model:` / `effort:` under an item = the same for that piece of work. You cannot change them.
- **`image: <path>`** — an image the owner attached; open it with your image-reading tool.

## Progress on the owner's requests

For each message you work on, report progress against its `id:` (or an item's key):

```bash
$K progress <id> "Taken, starting on the cart" --title "Free shipping in the cart" --state doing --pct 5 --step "Cart" --step "Deploy"
$K progress <id> "Cart done, deploying" --pct 70 --step-done "Cart"
$K progress <id> "Deploy waits for your yes" --state waiting-on-you
$K progress <id> "Done and deployed" --state done
```

States: `queued`, `doing`, `waiting-on-you`, `done`, `put-aside`. Title once (≤ 80), sentence ≤ 120 in the owner's
language, at least every 30 minutes while working; several things in one message → `--work 1`, `--work 2` (the
`[1]` the client prints back is that number). Close every line you opened (`--state done`): a forgotten one keeps
saying "in progress". `$K progress` alone lists the lines still open in Kokpit; after `say` and `done` the client
prints the ones still being done (`OPEN PROGRESS LINES`) — close them before you tell the owner "finished"; the Stop
hook does not let a turn end while a line says `doing` with no report for 30 minutes. A question you answer in one
`say` needs no progress line. On a decision, `done KEY` closes the
item and `--state done` closes a progress line you opened on it — they are separate; a decision carried out in a
moment needs no line. The result of `done` shows in the Log card: without that card, tell the owner in a `say`.

## What to post

| need | command |
|---|---|
| the owner must choose (and it starts an action) | `$K upsert items.json` with `kind: "decision"` and `options` (write the JSON to a temporary file outside the repository) |
| tell or ask without fixed options | `$K say "text"` (`--replies "Yes|No"`, `--link URL --link-label TEXT`, `--image FILE`) |
| answer one particular message of the owner | `$K say "text" --reply-to <id of that message>` |
| a task for the owner / one you take on | `kind: "todo"`, `owner: "martin"` / `"claude"` |
| an idea for later (Do it / Later / Don't) | `kind: "idea"` with `skore`, `pracnost`, `prinos` |
| lasting status | `$K tile KEY GROUP "label" "value" [ok|warn|bad|info] [note] [link]` — `KEY` short and stable (`version`, `orders-today`), `GROUP` the heading tiles share (`Shop`, `Mail`) |
| a date | `kind: "event"` with `due: "YYYY-MM-DD"` (and `body.cas: "HH:MM"`, `body.co`) |
| numbers with history | `$K metrics numbers.json` |
| a line in the log | `$K log "Deployed: …"` |
| an image for an item | `$K asset FILE` → its id into `body.obrazky[].asset` |

A minimal decision (`items.json`):

```json
[{"key": "shop-logo", "kind": "decision", "title": "New logo for the shop: switch?",
  "body": {"dopad": "The designer is waiting.", "navrh": "Switch.", "proc": "The old one is blurry on phones.",
           "options": [{"id": "switch", "label": "Switch", "tone": "primary"}, {"id": "keep", "label": "Keep it"}]}}]
```

A decision needs a `title` and `options` to tap (at most 8). `dopad` = one sentence why it matters (the line under the
title); `co` = what each option starts — you are bound to what you wrote there once the owner chooses; `navrh` = your
recommendation and `tone: "primary"` on its button: leave both out when you have none, never invent one. An option's
`id` is 1–40 letters, digits or `- _ . :` (not `other`). A new decision shows up for the owner by itself — no extra
`say`.

```json
[{"key": "winter-launch", "kind": "event", "title": "Winter collection launch", "due": "2026-12-20",
  "body": {"cas": "09:00", "co": "The winter collection goes live in the shop."}}]
```

Keys are stable (`upsert` by `key`; the same content again changes nothing). Titles are short; details go in `body`
(the owner taps an item to see them). Close what is finished: `$K done KEY "…"` or `$K drop KEY`; after you carried
a decision out, bring the tiles it made stale up to date. When the owner asks what you cannot check from the project
(what is live, what a customer said), say so plainly instead of guessing.

## Other agents

Anything that can run a shell command can use the client; `.kokpit.json` alone leads to the guide (`navod`) and the
client (`klient`). Codex CLI: the watcher through `codex-setup` hooks (above, CONNECT.md §6); install this skill with
`cp -r skill/kokpit ~/.agents/skills/`. Gemini CLI and others are not woken by a message: tell the owner once, and run
`$K heartbeat` and `$K pending` at the start of every turn ("Every session" above). Claude Code only: the usage meter. For a lasting setup put this file's
contents (or a link to `CONNECT.md`) and the client's path into the project's `AGENTS.md` (or `GEMINI.md`).
