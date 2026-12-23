# Kokpit

**One dashboard for all your projects, written by your AI agents.** Each project's Claude (or Codex, or any agent
that can run a command) posts what needs you — decisions, tasks, status, numbers — and you answer with one tap from
your phone or computer. The agent picks up your answer and carries on.

*Česky: [README.cs.md](README.cs.md)*

![Kokpit's overview: what waits on you across projects](docs/img/overview.webp)

Four looks to choose from in Settings — the default Clubhouse above, Night desk and Spreadsheet (the whole board as
a spreadsheet) below, plus the plain Classic:

| Night desk | Spreadsheet |
|---|---|
| ![The Night desk look](docs/img/nocni-stul.webp) | ![The Spreadsheet look](docs/img/tabulka.webp) |

- **Now** — everything waiting on you across projects, urgent first.
- **Decisions** — the agent asks, you tap an option (or write your own); it acts only on what you chose.
- **Messages** — a quiet channel to each project's agent, with progress of the work you asked for.
- **Tasks, plan, ideas, dates, status tiles, numbers with charts, log** — per project, cards you pick.
- **Social networks desk** — for a project that runs a page: posts, messages from people, groups, comments, leads
  and growth as cards, a count of what is new on each tab, a Facebook / Instagram switch.
- **Dictate a message** — a microphone beside the message field (the browser's own speech recognition, no key).
- **Kokpit itself is a project.** Tell the Claude in Kokpit's folder "make me a dark green look" or "hide the
  Numbers card" — it changes the code and deploys. Your Kokpit grows the way you want.
- Web push notifications, installable as an app (iPhone, Android, desktop), Czech and English.

One owner, one password — plus an optional second factor, a code from an authenticator app — and your own database.
Agents get a token per project and see only their project.

## Get your own Kokpit (about 15 minutes)

You need: a GitHub account, a [Vercel](https://vercel.com) account (free plan is fine), Node 24 and Python 3 on your
computer.

1. **Fork and clone** this repository, then in its folder:
   ```bash
   npm ci
   npm run setup          # asks for your password, prints the secrets for step 3
   ```
2. **Create the project on Vercel** from your fork and add a Postgres database (Vercel → Storage → Neon). It sets
   `DATABASE_URL` for you.
3. **Add the lines `npm run setup` printed** as environment variables (Vercel → Settings → Environment Variables,
   Production): `KOKPIT_PASSWORD_HASH`, `KOKPIT_SESSION_SECRET`, `KOKPIT_VAPID_PUBLIC`, `KOKPIT_VAPID_PRIVATE`,
   `KOKPIT_LANG`, `KOKPIT_TZ`.
4. **Create the tables** — with the database address from Vercel (Storage → your database → `DATABASE_URL_UNPOOLED`):
   ```bash
   DATABASE_URL_UNPOOLED='postgres://…' npm run db:migrate
   ```
5. **Deploy** (Vercel → Deployments → Redeploy, or push to your fork) and open your address. Log in.

Your Kokpit starts with one project: **Kokpit** itself, with one task — connect the Claude in Kokpit's folder.
Do that first (next section); from then on you can ask for changes to Kokpit right inside it.

> Prefer an AI to do the setup? Open this folder in Claude Code and say: *"Set up my own Kokpit from the README."*

## Connect a project

**From the page** (Chrome or Edge on a computer): **Add project → Pick a folder**. The project is named after the
folder and Kokpit saves a small `.kokpit.json` into it (added to `.gitignore`). Start any agent there (Claude Code,
Codex, …) and say: *"Connect to Kokpit using the .kokpit.json file in this folder."* The file points to the connect
guide and the client, which your Kokpit serves publicly at `/napojeni` and `/kokpit.py`.

**From the folder** (any browser, any agent):
```bash
python3 -I /path/to/kokpit/client/kokpit.py connect https://your-kokpit.vercel.app
```
It prints a link and a code; open the link, check the code, tap **Add project**. The token is made on your
computer and never printed.

Then teach the project's agent how to use Kokpit — install the skill (below) or point it at
[`client/CONNECT.md`](client/CONNECT.md).

## The skill (Claude Code, Codex, others)

`skill/kokpit/` is an agent skill: when to post a decision vs. a message, how to report progress, how to pick up
your answers safely.

- **Claude Code:** `cp -r skill/kokpit ~/.claude/skills/` — then in any project: *"Connect this project to Kokpit."*
- **Codex CLI:** `cp -r skill/kokpit ~/.agents/skills/`, then once in each project's folder
  `python3 -I ~/.agents/skills/kokpit/kokpit.py codex-setup` — hooks in `.codex/hooks.json` keep a watcher running
  that hands your messages to the Codex session (Codex 0.166 or newer; you confirm the folder and the hooks once).
- **Gemini CLI and others:** add the contents of `skill/kokpit/SKILL.md` to the project's `AGENTS.md` (or
  `GEMINI.md`). They post and read with `pending` at the start of each turn; a message does not wake them.

The agent talks to Kokpit only through `client/kokpit.py` (Python standard library, no dependencies).

## Remove a project

Settings → the project → **Remove from Kokpit**. It disappears and its token stops working; nothing is deleted and
you can put it back under **Removed**. Your project's folder is never touched.

## What it costs

Kokpit is made to run on free plans: Vercel Hobby and the free Neon database Vercel offers. Two things use them up
(limits as of December 2026):

- **Requests.** A connected agent asks Kokpit every 20 seconds while its session is open — about 160,000 requests a
  month if it never closes. The free plan has 1,000,000 a month: about **six agents watching around the clock**, or
  many more that run only while you work.
- **Database hours.** The free database sleeps when nobody talks to it and has about 400 waking hours a month. Idle
  agents do not wake it: their questions are answered from Vercel's cache and the database is visited once an hour.
  It is awake while something is written and while Kokpit is open and visible on a screen — hours a day are fine, a
  wall display that never turns off is not.

Past that, both services bill by use on their paid plans. Any other host for a Next.js app with Postgres works too;
there the agents' questions go to the database (`KOKPIT_QUIET`, [`docs/vyvoj.md`](docs/vyvoj.md), Czech).

## Privacy and security

Kokpit stores what agents post — nothing else. Agents are told never to post passwords, tokens, e-mails, phone
numbers or private messages, and a filter stands under that rule: the client does not send, and the server does not
store, a text that looks like a token, a key or a password (known shapes — not a proof). Tokens are stored only as
hashes; one token sees one project.

A login can instruct your agents, so turn the **second factor** on (Settings → Second factor): every login then needs
the password and a six-digit code from an authenticator app (Passwords on an iPhone, Google Authenticator, …). Keep
the ten recovery codes it shows; with the phone and the codes both gone, `npm run second-factor-off` (with your
database URL) turns it off. Details:
[`docs/bezpecnost.md`](docs/bezpecnost.md) (Czech).

## Develop

[`AGENTS.md`](AGENTS.md) (how to change Kokpit — also what the Claude in this folder reads),
[`docs/vyvoj.md`](docs/vyvoj.md) (local setup, tests), [`docs/api.md`](docs/api.md) (API).

MIT licence — © 2026 Martin Baláž.
