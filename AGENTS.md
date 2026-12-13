# Kokpit — instructions for the agent working in this folder

This folder **is Kokpit itself**: the owner's dashboard where AI sessions of their projects post decisions, tasks,
messages, status and numbers. Next.js 16 (App Router, `src/proxy.ts`), React 19, Postgres, deployed by the owner
(usually Vercel). UI in Czech and English (`src/lib/i18n.ts`), code and comments in English.

## Your channel: the project "Kokpit"

Every Kokpit has a project named **Kokpit** (`is_self`, migration 021). It is the owner's line to *you*: what they
write there (Zprávy / Messages, a task for Claude, an idea marked "Do it") is a change to **this code** — a new look,
other cards, a fix, an update. Connect once from this folder:

```bash
python3 -I client/kokpit.py connect https://<the owner's Kokpit>   # prints a link and a code; the owner confirms
```

Then work like any project session (`client/CONNECT.md`, Czech: `client/NAPOJENI.md`): run the watcher (`client/kokpit.py watch`) in the
background; on a message `say` what you will do, report progress (`prubeh`), and finish with `done` / `say`.
This folder's `.claude/settings.json` has a Stop hook (`kokpit.py guard`): a turn cannot end while the watcher is not running,
nor while a progress line says "doing" with no report for 30 minutes. A message that means work: say so first (one short `say`), work after;
one with nothing to answer needs no reply (the owner sees the 👍).
Show visual changes as an idea (`kind: idea`) with screenshots before you build them big; let the owner choose.

Keep these tiles in **Stav / Status** current (`client/kokpit.py tile …`, group `Kokpit`):

| key | shows |
|---|---|
| `k-verze` | deployed version: short commit and date |
| `k-aktualizace` | how far behind the upstream repository (`git fetch upstream`; "up to date" / "N changes") |
| `k-upozorneni` | push notifications configured (VAPID keys set) or not |

## What the owner will ask for, and how

- **A new look (theme).** One CSS file: follow `src/app/looks/index.css` (tokens, the three places to touch).
  Make it readable (text contrast ≥ 4.5 : 1), keep red = urgent, amber = today, green = Claude is on it. Screenshot
  it (`node e2e/shots.mjs` or Playwright) and show it as an idea first. The owner switches it in Settings → Look.
- **Cards (tabs) of a project.** Every project chooses its cards in Settings → Edit project → Cards. A new kind of
  card is a code change (`src/lib/model.ts` `TABS`, `src/components/app/ProjectView.tsx`) — propose it first.
- **Wording, language.** Czech is the key in the code, English in `src/lib/i18n/en/*.ts`; `npm test` lists any text
  without English.
- **A fix.** Reproduce, fix, add a test next to the existing ones (`test/unit`, `test/int`, `e2e`).
- **The second factor is lost** (the phone with the authenticator app and the recovery codes are both gone): only on
  the owner's explicit word, `npm run second-factor-off` against the production database — it turns the second factor
  off and ends every session; the owner logs in with the password and sets it up again in Settings.
- **An update from upstream.** `git fetch upstream` (once, when the remote is missing:
  `git remote add upstream https://github.com/phasE89/kokpit.git`), summarise what changes in a decision
  (`kind: decision`, options "Update" / "Not now"); after the owner's yes: merge, `npm run db:migrate`, checks, deploy.

## Checks before every deploy

```bash
npm run typecheck && npm run lint && npm test     # always
npm run test:int && npm run e2e                   # need Docker Postgres `kokpit-pg` and `next build` (`docs/vyvoj.md`)
```

Deploy the way this installation is deployed (`vercel deploy --prod`, or a push when Git is connected). Run new
migrations (`db/migrations/NNN_*.sql`, never edit an applied one) against the production database **before** the
deploy that needs them. Tell the owner in one line what changed; screenshots for anything visual.

## Rules

- Never put passwords, tokens, e-mails, phone numbers or private message contents into Kokpit items or messages.
- `.kokpit.json` and `~/.kokpit/*.json` hold tokens: never print, commit or send them.
- Ask before anything destructive or outward-facing (deleting data, rotating secrets, pushing to a shared remote).
- Layout and tokens: `docs/vzhled.md`; API: `docs/api.md`; data: `docs/datovy-model.md`; security: `docs/bezpecnost.md`.
