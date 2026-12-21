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
| `KOKPIT_DATABASE_URL` | nepovinné; má přednost před `DATABASE_URL` — vlastní databáze (např. Supabase, pooler v režimu transakcí, port 6543), když `DATABASE_URL` drží integrace jiné databáze |
| `DATABASE_URL_UNPOOLED` | nepovinné; přímé spojení — `npm run db:migrate` ho použije přednostně |
| `KOKPIT_PASSWORD_HASH` | `scrypt:N:r:p:salt:hash` z `npm run hash-password` (bez `$`, Next by ho v `.env` rozvinul) |
| `KOKPIT_SESSION_SECRET` | aspoň 32 znaků; podpis cookie. Změna = všichni odhlášeni |
| `KOKPIT_DB_POOL` | nepovinné, velikost poolu (výchozí 5) |
| `KOKPIT_VAPID_PUBLIC`, `KOKPIT_VAPID_PRIVATE` | klíče web push (`docs/upozorneni.md`); bez nich se upozornění neposílají |
| `KOKPIT_TRUST_PROXY_HEADERS` | nepovinné, jen mimo Vercel: `1` = věřit `x-real-ip`/`x-forwarded-for` (důvěryhodná proxy, lokální testy). Na Vercelu se nenastavuje — IP dává `ipAddress()` |
| `KOKPIT_QUIET` | nepovinné; klidné dotazy hlídačů bez databáze (níž). Na Vercelu zapnuté samy, `0` je vypne; jinde vypnuté, `1` je zapne **jen pro jeden proces serveru** (paměť procesu) |
| `KOKPIT_PAGE_QUIET` | nepovinné; viditelná stránka se ptá databáze, jen když se něco zapsalo (níž, potřebuje `KOKPIT_QUIET`). Na Vercelu zapnuté samo, `0` vypne; jinde `1` zapne |

Změna `KOKPIT_PASSWORD_HASH` nebo `KOKPIT_SESSION_SECRET` odhlásí všechna zařízení. Změna `KOKPIT_SESSION_SECRET`
navíc znečitelní uložené tajemství druhého faktoru: kódy z aplikace přestanou platit, přihlásit se jde záložním
kódem a druhý faktor se nastaví znovu (`docs/bezpecnost.md`; poslední záchrana `npm run second-factor-off`).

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

## Klid: nečinní hlídači bez databáze (12. 12. 2026)

Hlídač (`kokpit.py watch`) se ptá `GET /api/v1/pending` každých 20 s, každé 2 minuty pošle heartbeat a (Claude Code)
každých 5 minut spotřebu. Každý takový požadavek dřív četl i psal do Postgresu, takže databáze nikdy neusnula:
bezplatný Neon (asi 400 hodin nejmenšího výpočtu měsíčně, uspí se po 5 minutách bez dotazu) by s jedním stále
zapnutým agentem došel zhruba za 17 dní. Proto `src/lib/quiet.ts`:

- **`GET /pending`**: poslední odpověď se drží ve Vercel Runtime Cache pod klíčem z tokenu (HMAC tajemstvím
  `KOKPIT_SESSION_SECRET`, nikdy token ani jeho otisk) a vrací se bez databáze i bez limitu požadavků (hlavička
  `x-kokpit-quiet: 1`). Platí do nejbližší celé hodiny — všechny projekty se k databázi vrátí ve stejné minutě,
  takže se budí jednou za hodinu, ať je jich kolik chce.
- **Probuzení**: každý požadavek relace, který není GET (kromě heartbeatu a spotřeby — `api(…, { calm: true })`),
  zneplatní odpověď svého projektu (`wake`); **každá serverová akce majitele** zneplatní všechny (`wakeAll`
  v `run()` v `src/app/actions.ts`). Akce, která jen čte, to řekne třetím parametrem `run(fn, false, false)` a je na
  seznamu `READS` v `test/unit/actions.test.ts` — nová akce bez toho budí (stojí jeden dotaz na projekt), nikdy
  nenechá zprávu majitele čekat hodinu.
- **Závod zápis × dotaz**: požadavek si zapamatuje generaci (část „všichni“ ještě **před ověřením tokenu**, část
  projektu před čtením databáze), odpověď uloží, jen když se nezměnila, a **po uložení ji porovná znovu** — změnila-li
  se, položku smaže (`keep()`). Zápis, který přišel dřív, tak položku nenechá vzniknout, a zápis, který přijde potom,
  ji zneplatní značkou, protože už v cache je. Navíc se probuzení za 2,5 s zopakuje a nepovedené se zkouší znovu
  (0,5 s, 2,5 s, 10 s, 30 s). Totéž platí pro lístky heartbeatu a spotřeby — starý token po výměně nic v cache nemá.
- **Jeden region funkcí**: generace jsou obyčejné klíče Runtime Cache a ta je po regionech. Kokpit běží v jednom
  regionu (`vercel.json`); kdo by funkce pustil ve více regionech, ať klid vypne (`KOKPIT_QUIET=0`), jinak závod hlídá
  jen značka a zopakované probuzení.
- **Heartbeat**: po jednom, který prošel databází (první nastavení hotové, stejný agent), se další jen zapíšou do
  cache (`live:<projekt>`); do `projects.heartbeat_at` je dopíše `loadDashboard`, když se majitel dívá. Hodinu po
  posledním zápisu jde heartbeat zase přes databázi, takže sloupec není nikdy starší.
- **Spotřeba**: stejně — poslední platné měření čeká v cache a zapíše se při načtení stránky.
- Chyba cache, vypnutá cache nebo nic uloženého = stará cesta přes databázi. Na Vercelu se použije jen skutečná
  Runtime Cache (`platformCache()`), nikdy náhradní paměť instance, kterou by zápis jinde neprobudil.

- **Stránka na pozadí** (záložka, na kterou se majitel nedívá, 17. 12. 2026): ptá se po 30 s jen `GET /novinky` —
  jeden řetězec z cache (`newsStamp`: část „všichni“ + klíč `news`, který posune každé `wake`), žádná databáze. Počty
  čte (`/novinky?cist=1`), jen když se řetězec pohnul, tedy když do databáze právě někdo psal. Záložka zapomenutá
  přes noc tak databázi nebudí, a přesto se do minuty dozví o nové zprávě a rozbliká titulek (`docs/vzhled.md`).

- **Stránka na očích** (21. 12. 2026 — bezplatný Neon došel 21. den měsíce): i viditelná stránka se každým kolem ptá
  nejdřív `GET /novinky` a databáze (nastavení práce a průběh po 15 s, povolení po 3 s, Zprávy a vlákno po 20 s,
  obnovení dat po 2 min) jen tehdy, když se řetězec pohnul, nejméně však jednou za 12 minut (sezení, které zmlklo, se
  nezapíše) — `src/lib/newsGate.ts`. Dotazy jednoho okamžiku sdílí jednu otázku; okno bez fokusu se na povolení ptá jen
  po 15 s, čekající povolení se čte po 3 s jako dřív. Server to dovolí polem `gate` (na Vercelu, jinde
  `KOKPIT_PAGE_QUIET=1`; e2e běží s ním). Co stránka dělá na pokyn (návrat do okna, zpráva, kterou právě poslal a čeká
  na 👍), čte hned.
- **Ping „vidím Kokpit“** (`POST /push/videt` po 60 s, aby zařízení na očích nedostávalo upozornění) jde do cache
  (`vis:<id>`, 90 s), ne do databáze, a ověřuje jen podpis cookie (`signedIn`); cookie odhlášená všude by tak mohla
  nejvýš na 90 s utišit jedno zařízení, jehož id zná. `sendPush` čte obojí.

**Co to neřeší:** zápisy agentů (zpráva, průběh, příspěvek) databázi budí, a Neon pak běží ještě 5 minut. Při celodenní
práci agentů je databáze vzhůru většinu dne (21. 12. 2026: zápisy samy 4–10 h denně) — na takový provoz se 100
CU-hodin bezplatného Neonu nemusí vejít. A **zápis mimo Kokpit** (psql, skript nad databází)
uvidí hlídač nejpozději za hodinu; po takovém zásahu stačí cokoli udělat ve stránce (každá akce budí).

**Ověření na produkci:** druhý `GET /api/v1/pending` po sobě nese `x-kokpit-quiet: 1`; po zprávě napsané v Kokpitu
ji první další dotaz nenese a zprávu obsahuje. Testy: `test/unit/quiet.test.ts`, `test/unit/actions.test.ts`,
`e2e/klid.spec.ts` (celá sada e2e běží s `KOKPIT_QUIET=1`).

**Stropy bezplatných tarifů** (prosinec 2026): Vercel Hobby 1 000 000 volání funkcí měsíčně — jeden stále zapnutý
hlídač jich udělá asi 160 000 (3 dotazy za minutu, heartbeat po 2 a spotřeba po 5 minutách), tedy **zhruba 6 projektů hlídaných nonstop**;
Runtime Cache na Hobby 1 000 000 čtení a 200 000 zápisů měsíčně (podobný strop; po vyčerpání se cache míjí a jede se
přes databázi). Neon Free: 100 CU-hodin na projekt měsíčně.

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
DATABASE_URL_UNPOOLED='postgres://…' node scripts/set-sound.ts /cesta/ke/zvuku.wav   # zvuk nové zprávy
```

Nepoužívané obrázky (na které žádná položka neodkazuje, starší než den) se mažou samy při stažení položky a když by se nový obrázek nevešel do stropu; ručně:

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
