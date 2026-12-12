# Vývoj Kokpitu (poznámky pro vývojáře)

Soukromý řídicí panel jednoho člověka (Martin) pro víc projektů: co čeká na jeho rozhodnutí, úkoly, plány, termíny,
stav a čísla s grafy. Obsah zapisují relace Claude jednotlivých projektů přes API (každý projekt má svůj token),
Martin odpovídá jedním klepnutím a relace si odpovědi vyzvedává (`client/kokpit.py watch`).

Next.js 16.4.6 (App Router, `src/proxy.ts`), React 19, Postgres (`postgres` / porsager — obyčejný Postgres i Neon
pooler), přihlášení heslem, Vercel region `fra1`. UI česky, kód anglicky.

## Lokálně

```bash
nvm use                       # Node 24
npm ci
docker run -d --name kokpit-pg -e POSTGRES_PASSWORD=kokpit -e POSTGRES_USER=kokpit -e POSTGRES_DB=kokpit \
  -p 127.0.0.1:57470:5432 postgres:16-alpine
cp .env.example .env.local    # doplň heslo a tajemství (níž)
npm run db:migrate
npm run db:seed               # jen localhost: vymyšlený projekt Výletník + ukázkový projekt, tokeny do .dev-tokens.json
npm run build && npm start    # next build + next start na http://localhost:57471
```

Heslo: `npm run --silent hash-password` (heslo se píše skrytě nebo přijde na stdin, vypíše se jen hash) →
`KOKPIT_PASSWORD_HASH`. Tajemství relace: `openssl rand -base64 48` → `KOKPIT_SESSION_SECRET`.

Seed (`scripts/seed-dev.ts`, data v `db/seed/`) je celý vymyšlený: projekt Výletník (výlety turistických oddílů v Česku,
na Slovensku, v Rakousku a Polsku) s rozhodnutími, úkoly, plánem, termíny, stavem, návrhy, zprávami a čísly.
`KOKPIT_LANG=en npm run db:seed` založí totéž demo anglicky (`db/seed/*.en.json`), jinak je česky. Nepovinné
soubory, bez nich se tiše přeskočí: `KOKPIT_LOGO` (logo projektu), `KOKPIT_HISTORY` (export denní historie místo
vymyšlených křivek, formát v `src/lib/history.ts`), `KOKPIT_IDEA_IMAGES` (složka se snímky k návrhům; jinak se vygenerují
zástupné obrázky).

## Proměnné prostředí

| proměnná | k čemu |
|---|---|
| `DATABASE_URL` | Postgres pro aplikaci (na Vercelu Neon **pooler**; `prepare: false`, TLS povinné mimo localhost) |
| `DATABASE_URL_UNPOOLED` | nepovinné; přímé spojení — `npm run db:migrate` ho použije přednostně |
| `KOKPIT_PASSWORD_HASH` | `scrypt:N:r:p:salt:hash` z `npm run hash-password` (bez `$`, Next by ho v `.env` rozvinul) |
| `KOKPIT_SESSION_SECRET` | aspoň 32 znaků; podpis cookie. Změna = všichni odhlášeni |
| `KOKPIT_DB_POOL` | nepovinné, velikost poolu (výchozí 5) |
| `KOKPIT_VAPID_PUBLIC`, `KOKPIT_VAPID_PRIVATE` | klíče web push (`docs/upozorneni.md`); bez nich se upozornění neposílají |
| `KOKPIT_TRUST_PROXY_HEADERS` | nepovinné, jen mimo Vercel: `1` = věřit `x-real-ip`/`x-forwarded-for` (důvěryhodná proxy, lokální testy). Na Vercelu se nenastavuje — IP dává `ipAddress()` |

Změna `KOKPIT_PASSWORD_HASH` nebo `KOKPIT_SESSION_SECRET` odhlásí všechna zařízení.

**Jen Production.** Databázi a tajemství nastav jen pro prostředí Production; Preview a Development k produkční
databázi přístup mít nemají. Staré adresy nasazení chrání Deployment Protection (`docs/bezpecnost.md`).

Bez hesla nebo tajemství se nikdo nepřihlásí (přihlašovací stránka to řekne); bez `DATABASE_URL` build projde,
stránky ukážou „Data se nepodařilo načíst“.

## Migrace na produkci

```bash
DATABASE_URL_UNPOOLED='postgres://…' npm run db:migrate     # nebo vercel env pull + npm run db:migrate
```

„Kdo to udělá“ (model u zprávy) přidává `011_message_model.sql`, „Jak důkladně“ (úsilí) `012_message_effort.sql`, trvalé nastavení práce projektu `013_work_settings.sql`, vzhled u účtu a ikona aplikace `014_appearance.sql`, oznámení o limitu Claude `015_limit_events.sql`. Spotřeba Claude v levém panelu přidává `010_claude_usage.sql`. Kolo 3 přidává `004_ideas_assets.sql` (návrhy a obrázky), kolo 4 `005_messages.sql` (zprávy), kolo 5 `006_metric_cumulative.sql` (denní přírůstky) — spustit před
nasazením webu.

Číslované soubory `db/migrations/NNN_nazev.sql`, každý v transakci, zápis do `schema_migrations` (se sha256);
opakované spuštění nic nedělá, advisory lock brání souběhu. Změna už nasazeného souboru jen varuje — nová změna patří
do nového souboru.

## Nasazení

Vercel projekt `kokpit` (už propojený, `.vercel/`), region `fra1` (`vercel.json`). Proměnné výš nastavit pro
Production, pak migrace, pak `vercel deploy --prod` (nebo push, je-li napojený Git). Po nasazení: přihlásit se,
v Nastavení přegenerovat token projektu a předat ho relaci (`~/.kokpit/<projekt>.json`).

Historii čísel z exportu (formát v `src/lib/history.ts`) nahraje relace:

```bash
node scripts/history-to-metrics.ts export.json > /tmp/metrics.json
python3 -I client/kokpit.py -p <projekt> metrics /tmp/metrics.json
```

Logo projektu ze souboru (stejné zpracování jako nahrání v Nastavení):

```bash
DATABASE_URL_UNPOOLED='postgres://…' node scripts/set-logo.ts <projekt> /cesta/k/logu.png
```

Nepoužívané obrázky (na které žádná položka neodkazuje, starší než den) se mažou samy při stažení položky; ručně:

```bash
DATABASE_URL_UNPOOLED='postgres://…' node scripts/prune-assets.ts
```

Náhledy obrázků na kartách se od kola 3b dělají 480 px na šířku. Starší (nahrané předtím) přegeneruje:

```bash
DATABASE_URL_UNPOOLED='postgres://…' node scripts/rebuild-thumbs.ts
```

## Nový projekt

Ze složky projektu: `python3 -I client/kokpit.py connect https://<adresa kokpitu>` vypíše odkaz a kód; odkaz otevřeš,
porovnáš kód a klepneš na „Přidat projekt“ — soubor `~/.kokpit/<projekt>.json` vznikne sám (token se dělá na počítači,
server zná jen jeho otisk). Ručně: „Přidat projekt“ → „Založit ručně“ (název, adresa, barva, oblasti, odkazy) → token se
ukáže **jednou** i s obsahem souboru `~/.kokpit/<projekt>.json`. Relace projektu se pak řídí `client/NAPOJENI.md`. Projekt jde upravit, posunout,
odebrat z Kokpitu (nic se nemaže, jde vrátit) a token přegenerovat v Nastavení.

## Kontroly

```bash
npm run typecheck && npm run lint
npm test                      # jednotkové testy (node --test)
npm run test:int              # API a ochrana dat proti čerstvé DB kokpit_test a serveru na :57472
npm run test:client           # klient kokpit.py (adresa, přesměrování, výpis watch)
npm run e2e                   # Playwright, telefon 390×844 i počítač 1280×900, DB kokpit_e2e, server :57473
E2E_LOOK=klubovna npm run e2e # totéž ve vzhledu Klubovna (docs/vzhled.md)
PW=… OUT=… node e2e/shots.mjs # snímky všech obrazovek (obě šířky, oba režimy); bez OUT do e2e/test-results/snimky
node scripts/stress-fill.ts   # jen lokálně: projekt „zatez“ naplněný ke stropům (měření úvodního načtení)
```

`test:int` a `e2e` potřebují hotový `next build` a kontejner `kokpit-pg`.

## Dokumentace

- `docs/datovy-model.md` — tabulky, tvary `body`, stavy
- `docs/api.md` — API pro relace
- `docs/bezpecnost.md` — přihlášení, cookie, brzda, CSP, co je chráněno kde
- `docs/upozorneni.md` — web push: co se posílá, brzda, Nastavení, klíče VAPID
- `docs/vzhled.md` — vizuální systém, uspořádání, grafy, druhý vzhled Klubovna
- `client/NAPOJENI.md` — návod pro relaci Claude v jiném projektu
