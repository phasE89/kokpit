# API pro relace (`/api/v1`)

`Authorization: Bearer kk_…` (token projektu). Token vidí a mění **jen svůj projekt** — projekt určuje token, nikdy tělo
požadavku. JSON tam i zpět, `Cache-Control: no-store`. Chyby:

```json
{"error": {"code": "invalid_item", "message": "Některé položky nejsou v pořádku — nic se nezapsalo.",
           "details": [{"path": "items[1].body.options[0].id", "message": "krátký řetězec …"}]}}
```

Kódy: 400 (`invalid_*`, `invalid_json`, `looks_secret` — text vypadá jako tajemství, nic se neuloží; `docs/bezpecnost.md`), 401 `unauthorized`, 404 `not_found`, 409 (`conflict`, `not_claimed`,
`not_working`, `already_closed`, `locked`, `invalid_transition`, `martin_item`, `unknown_asset`, `owner_logo`), 413 (`too_large` — tělo > 2 MB,
`limit_*` — stropy projektu), 429 `rate_limited`
(+ `Retry-After`), 500 `server_error`.

**Upozornění:** nové nebo znovu otevřené rozhodnutí, zpráva s `odpovedi` a položka čekající na Martina nově
s `priority: 2` pošlou po zápisu Martinovi na telefon upozornění („<Projekt>: nové rozhodnutí“ / „Claude se ptá“ /
„spěchá“, bez obsahu; nejvýš jedno za 2 minuty na projekt) — `docs/upozorneni.md`. Prioritu 2 proto dávej jen tomu,
co opravdu spěchá.

Brzda: 300 požadavků za minutu na projekt; bez platného tokenu 20 za minutu na IP.

Stropy na projekt (413): 300 neuzavřených položek a 5 MB jejich `body` (`limit_items`, `limit_bytes`), 200 čísel a
200 řad historie (`limit_metrics`); záznam se ořezává na 2 000 řádků, historie starší ~3 let se maže.

Položky, které zadal Martin (`created_by = martin`, klíče `m-…`): API smí měnit jen `status` (`open`/`working`/`done`)
a `result`, cokoli jiného 409 `martin_item` / `conflict` a z požadavku neprojde nic; nové klíče `m-…` relace zakládat
nesmí. Hlídá to i databáze (`docs/bezpecnost.md`).

| metoda a cesta | tělo | vrací |
|---|---|---|
| `GET /project` | — | `{slug, name, areas, heartbeat_at, lang, setup, setup_done_at, tabs, tabs_all, logo, logo_by, icon}` — `setup` `waiting` \| `running` \| `done` (první nastavení, níž), `tabs` zvolené karty (`null` = výchozí), `tabs_all` všechny názvy karet, `logo` true/false, `logo_by` `owner` \| `folder` \| `session` \| `null` (kdo logo nahrál), `icon` emoji projektu nebo `null` |
| `PATCH /project` | `{tabs?: [...], icon?: "🏺" \| null, setup_done?: true}` (aspoň jedno, nic jiného) | totéž co `GET /project` — první nastavení projektu (níž) |
| `POST /project/logo` | soubor loga (surové bajty, PNG/JPEG/WebP ≤ 3,9 MB, SVG ne) | 201, totéž co `GET /project` — logo projektu (níž); 409 `owner_logo`, když logo nahrál majitel |
| `GET /items?kind=&status=` | — | `{items: [...]}` (záznamy jen 30 dní) |
| `PUT /items` | seznam položek nebo `{items: [...]}`, nejvýš 200 | `{results: [{key, action: created|updated|reopened|unchanged, id, status}]}` |
| `GET /pending` | — | `{pending: [...]}` — zodpovězená rozhodnutí, návrhy s volbou **Udělat** (`type: "idea"`) (`answer`, `answer_label`, `answer_note`, `answered_at`) a Martinovy otevřené úkoly pro Clauda; u každého `model`, jen když ho Martin zvolil (níž „Kdo to udělá“) |
| `POST /messages` | `{text, obrazky?, odkaz?, souvisi?, odpovedi?, odpoved_na?}` | 201 `{id, created_at, otazky?}` — zpráva Martinovi (karta Zprávy); `otazky` = otázky relace, které pořád čekají, i když majitel od nich už něco napsal (viz Otázka) |
| `POST /messages/{id}/seen` | — | `{id, seen: true}` — Martinova zpráva přečtená, z `/pending` zmizí (opakovaně 200) |
| `POST /messages/{id}/answered` | — | `{id, answered: true}` — na vlastní otázku (zprávu s `odpovedi`) má relace odpověď: majiteli přestane čekat (opakovaně 200). 409 `not_answered`, dokud majitel od otázky nic nenapsal; 404, když to není otázka tohoto projektu |
| `GET /assets/{id}` | — | 200 uložený obrázek (WebP) projektu; cizí/neexistující id = 404. Takhle `watch` stahuje obrázky z Martinových zpráv |
| `POST /assets` | soubor obrázku (surové bajty, PNG/JPEG/WebP ≤ 4 MB) | 201 `{asset, width, height, bytes}` |
| `POST /items/{key}/claim` | `{answered_at}` | odpověď k provedení (`answer`, `answer_label`, `answer_note`; u rozhodnutí i `co` a `text`, pokud je má — co majitel při volbě viděl, pro relaci, která rozhodnutí sama nepsala); 409 `not_claimed` = **nic neprovádět** |
| `POST /items/{key}/done` | `{result}` | `{key, status: "done"}`; rozhodnutí jen ze `working` |
| `POST /items/{key}/set` | podmnožina `status, result, priority, due, title, sort, owner, area, grp` | `{item}` |
| `POST /log` | `{title, result?, area?}` | 201 `{id}` |
| `POST /heartbeat` | nepovinně `{agent}` — jméno agenta (`"Claude"`, `"Codex"`, …, `""` = neví) | `{heartbeat_at, setup}` — první heartbeat nového projektu spustí 30 minut prvního nastavení. `agent` se uloží očištěný (písmena, číslice, mezera a `.-_+`, nejvýš 24 znaků; jiná hodnota = `""`); bez klíče, bez těla nebo s neplatným JSON zůstane uložené jméno beze změny (starý klient) |
| `POST /usage` | `{five_hour?, week?, limits?, others?, account?, email?, measured_at, source?}` — limit `{used_pct, resets_at}`, `limits` `[{group, label, used_pct, resets_at, active}]` | `{stored, measured_at}` — spotřeba Claude (společná pro celý Kokpit, níž) |
| `GET /usage` | — | `{usage: {five_hour, week, limits?, account, source, measured_at, received_at} \| null}` (bez `email` — ten jen na stránku majiteli) |
| `PUT /metrics` | `{metrics?: [...], points?: [...], delete_missing?: bool}`; číslo `{key, area?, label, value, unit?, good?, grp?, sort?, cumulative?}` | `{metrics, points, removed}` |

## Nová pole (kolo 2)

Termín a úkol: `co`, `proc`, `kroky` (≤ 20), `odkaz` `{label, href}`, `cas` `HH:MM`, `souvisi` (klíč). Dlaždice,
termín, úkol a plán: `detail` `{souhrn ≤ 6, serie ≤ 3 × 120 dní, pasma, radky ≤ 60 × 6, text ≤ 2 000, odkaz}` ≤ 40 kB.
Den řady smí mít `popis` ≤ 40 znaků (událost); `pasma` `{okno_dni 7–371, label, max? 0–50 za týden, min? 1–52 týdnů}`.
`href` všude jen `https://…` nebo vlastní cesta. Úvodní načtení stránky tyhle části nenese; přijdou s detailem.

## Návrhy a obrázky (kolo 3)

`kind: "idea"` — zásobník nápadů projektu (karta Návrhy). Martin volí **Udělat / Později / Nedělat** (`answer`
`udelat` | `pozdeji` | `nedelat`, poznámka nepovinná) stejně jako u rozhodnutí: `updated_at` ze stránky, „Vzít zpět“,
přeformulování zodpovězeného návrhu odpověď smaže. `/pending` vrací **jen `udelat`**; Později a Nedělat relaci nebudí
a Martin je může kdykoli změnit. Postup relace: `claim` → `working` → `done {result}`. Návrh, který už je hotový, jde
založit rovnou se `status: "done"`. Změna jen `body.stav_poznamka` není přeformulování (jde i u rozpracovaného). `body.volby` (vlastní popisky tří tlačítek) a `body.stitek` (čip stavu) jsou jen popisky v rozhraní; hodnoty odpovědí se nemění, ale pro databázi jsou součástí znění (trigger `items_before_update`).
Návrhy nejsou v „Čeká na tebe“, v Teď ani v Přehledu.

`POST /api/v1/assets` (tělo = soubor): typ podle prvních bajtů (PNG, JPEG, WebP; SVG, HTML ani přejmenovaný soubor ne),
přečte se s limitem pixelů, zmenší na ≤ 1 600 px delší strany a znovu zakóduje do WebP ≤ 400 kB, náhled 480 px.
Stropy: 2 000 obrázků a 160 MB na projekt, 300 MB na všechny projekty dohromady (413 `limit_assets`; `ASSET_LIMITS`). Vrácené `asset` patří do `body.obrazky[].asset` návrhu
(≤ 6) i rozhodnutí; id cizího projektu nebo neexistující = 409 `unknown_asset` a nezapíše se nic. Obrázek, na který
žádná nestažená položka neodkazuje, se smaže po dni (při stažení položky, když by se nový obrázek nevešel, nebo `scripts/prune-assets.ts`).

## Zprávy (kolo 4)

`kind: "msg"`, ale jen přes `POST /messages` (`PUT /items` s `kind: "msg"` = 400). `text` ≤ 4 000 znaků (odstavce,
odrážky `- `, číslování, `**tučně**`, žádné HTML), `obrazky` ≤ 4 `{popis, asset}` (jen obrázky svého projektu, jinak 409
`unknown_asset`), `odkaz` `{label, href}`, `souvisi` (klíč položky **téhož projektu**, jinak 400 `unknown_item`; zpráva se pak ukáže i ve vlákně položky), `odpovedi` ≤ 4 rychlé odpovědi ≤ 40 znaků. Autor je
vždy relace; zprávu „za Martina“ relace nezaloží a jeho zprávu nezmění ani nesmaže (hlídá i databáze, `005_messages.sql`).
Martinovy zprávy (karta Zprávy, ≤ 2 000 znaků) chodí v `/pending` jako `{type: "msg", id, text, created_at}`, dokud je relace
neoznačí `POST /messages/{id}/seen` (klient: hlídač sám, jinak `kokpit.py seen ID`) **nebo na ně neodpoví** — zpráva
relace s `odpoved_na` = id Martinovy zprávy ji označí za přečtenou sama (12. 12. 2026: relace bez hlídače čte přes
`pending`, které nic neoznačuje, a dostávala tutéž zprávu každý tah).

`GET /pending`, `POST /heartbeat` a `POST /usage` nečinného hlídače odpovídá Kokpit na Vercelu bez databáze (hlavička
`x-kokpit-quiet: 1`; `docs/vyvoj.md`, „Klid“): tělo i stavový kód jsou stejné, jakýkoli zápis odpověď zneplatní. Drží se posledních 1 000 zpráv od každé strany.

### Odpověď na konkrétní zprávu — `odpoved_na` (8. 12. 2026)

Zpráva (relace přes `POST /messages`, Martin ze Zpráv nebo z vlákna položky) může odpovídat na jednu určitou zprávu:
`odpoved_na` = její `id` (UUID, velká písmena se převedou na malá). Musí to být zpráva **téhož projektu**:

- špatný tvar (ne UUID, ne řetězec) = 400 `invalid_message`, `details: [{path: "odpoved_na", …}]`;
- id zprávy jiného projektu, položky, která není zpráva, nebo neexistující zprávy = 400 `unknown_message`
  („Zpráva „…“ v projektu není — odpovědět jde jen na zprávu téhož projektu.“) — nezapíše se nic a cizí projekt se
  od neexistující zprávy nedá rozlišit.

Při čtení jde s odpovědí malý náhled, ať čtenář původní zprávu načtenou mít nemusí:
`odpoved_na: {id, created_by: "martin" | "claude", text}` — `text` je prostý úryvek ≤ 140 znaků (první řádky jako jeden,
bez Markdownu, obrázek bez textu = „Obrázek“ / „2 obrázky“, konec „…“). V `GET /pending` je u Martinovy zprávy, která
odpovídá (jinak pole chybí — starší klient ho ignoruje); stránka ho má v `body._odpoved_na`. Zpráva, na kterou se
odpovídalo, mezitím zmizela (drží se posledních 1 000) = `{id, created_by: null, text: null}`. Rychlá odpověď
(`odpovedi`) se pošle jako odpověď na zprávu, která ji nabídla. Klient: `kokpit.py say "…" --reply-to ID`
(`--odpoved-na`); hlídač u takové zprávy vypíše řádek `odpověď na: <id> — tvoje zpráva | zpráva majitele: „…“`.

### Otázka — zpráva s `odpovedi` (15. 12. 2026)

**Zpráva s `odpovedi` je otázka:** v kartě Zprávy zůstane zvýrazněná i s odpověďmi, dokud na ni není odpověď. Další
zprávy relace ji nezavřou a majitelova zpráva o něčem jiném taky ne. Zavře ji:

- majitel — rychlou odpovědí nebo vlastní zprávou poslanou jako odpověď na ni (přijde s `odpoved_na` = ta otázka);
- **relace, která se ptala** — `POST /messages/{id}/answered`, když vyhodnotí, že majitel na otázku zareagoval
  vlastní zprávou bez vazby na ni. Stránka sama nehádá, jestli zpráva odpovědí je (zakladatel: „má u té zprávy viset,
  dokud agent nevyhodnotí, že jsem mu odpověděl, ať už zprávou, nebo tlačítkem“). Jde to až poté, co majitel od otázky
  v projektu něco napsal (jinak 409 `not_answered` — otázku nejde vzít zpět bez jeho slova); do auditu jde
  `msg.question_answered` bez textu.

**Kdy ji relace zavřít má:** jakmile na ni majitel zareagoval — odpověděl po svém, chce nejdřív změny, odkládá to,
nebo otázka ztratila smysl. Potřebuje-li relace jeho slovo později znovu, zeptá se novou otázkou; starou kvůli tomu
otevřenou nenechává. Čekat ji nechá, jen když je jeho zpráva o něčem jiném. (15. 12. 2026 večer relace na otázku
„můžu nasadit?“ dostala „nejdřív tohle předělej“, odpověděla, že to předělá a zeptá se znovu — a starou otázku nechala
čekat; majitel: „pořád to tam visí“. Pravidlo do té doby znělo jen „odpovídá-li na ni“.)

Aby relace věděla, co čeká: Martinova zpráva v `GET /pending` nese `otazky: [{id, text}]` — otázky relace položené
před tou zprávou, které pořád čekají (nejstarší první, nejvýš tři nejnovější; `text` úryvek jako u `odpoved_na`; žádná
nečeká = pole chybí, starší klient ho ignoruje). Hlídač je vypíše u zprávy řádkem `čeká tvoje otázka: <id> — „…“`
s pravidlem; klient: `kokpit.py answered ID [ID…]`. Posílej `odpovedi` jen tam, kde na odpověď opravdu čekáš.

Druhá připomínka: odpověď na `POST /messages` nese `otazky: [{id, text}]` — otázky relace, které pořád čekají,
**i když majitel od nich už něco napsal** (tytéž, které smí zavřít; nejstarší první, nejvýš tři nejnovější; žádná =
pole chybí). Klient je po každém `say` vypíše (`TVOJE OTÁZKA POŘÁD ČEKÁ (n) — …`), dokud je relace nezavře nebo na ně
majitel neodpoví. Relace, která majiteli odpověděla a otázku nechala otevřenou, se tak ptá sama sebe znovu.

## Pravidla `PUT /items`

- Celý požadavek se nejdřív zkontroluje; jediná chyba = 400 a nezapíše se nic. Konflikty (409) také ruší celý požadavek.
- Nová položka potřebuje `kind` a `title`, úkol i `owner`. U existující se mění jen poslaná pole; `kind` změnit nejde.
- Stejné znění znovu = `unchanged`, žádný zápis (zodpovězené rozhodnutí zůstane zodpovězené, `updated_at` se nehne).
- Rozhodnutí a návrh: jiné znění ve stavu `answered` → `reopened` (odpověď smazána, Martin odpovídá znovu); ve stavu
  `working`/`done` → 409. Stav přes upsert jen `open`/`dropped` (převzetí a hotovo přes `/claim` a `/done`).
- `area` musí být kód oblasti projektu; `href` dlaždice jen `https://…` nebo vlastní cesta (`/\evil.com` neprojde);
  obrázky rozhodnutí data URI do 40 kB nebo `{asset}`, nejvýš 2; návrh jen `{asset}`, nejvýš 6; `id` voleb bez mezer na kraji, ne `other`.

## Převzetí odpovědi

`claim` je jeden příkaz `UPDATE … SET status = 'working' WHERE key = … AND status = 'answered' AND answered_at = $čas`.
Když Martin mezitím odpověď změnil nebo vzal zpět, nesedí čas → 409 a relace nesmí nic provést. Dva souběžné claimy:
právě jeden vyhraje. Vzdát převzetí: `/set {"status": "answered"}` (odpověď zůstane) nebo `{"status": "open"}`
(odpověď se smaže).

## Strana Martina (server actions, ne API)

Odpověď posílá `updated_at`, který stránka viděla; liší-li se → „Rozhodnutí se mezitím změnilo — obnov stránku.“
a stránka se sama obnoví. „Napsat jinak…“ = `other` s povinnou poznámkou. „Vzít zpět“ jen dokud relace nepřevzala.
Úkoly: přidat (komu, oblast, termín v rozsahu −1 rok … +3 roky, poznámka), upravit, odškrtnout, vrátit, zrušit;
termíny odškrtnout. Každá akce znovu ověří přihlášení.


## Obrázky v Martinových zprávách

Martin může ke zprávě přiložit až 4 obrázky (PNG, JPEG, WebP, GIF — typ se ověřuje podle obsahu, ne přípony; prohlížeč velké obrázky nejdřív zmenší, strop souboru 40 MB). Ukládají se do stejné tabulky `assets` jako obrázky relace. `GET /pending` u takové zprávy přidá pole `images` (seznam id; starší klient pole ignoruje). `kokpit.py watch` je stáhne do složky obrázků (`--obrazky-slozka`, jinak `KOKPIT_OBRAZKY`, jinak výchozí složka klienta pod `~/.kokpit/`) jako `<id>.webp` a vypíše `obrázek: <absolutní cesta>`; při chybě `obrázek: nepodařilo se stáhnout (…)`.

Úvodní adresa `/` otevře naposledy otevřený projekt (cookie `kokpit-posledni`, jen slug) nebo jediný projekt; přehled projektů je na `/?vyber=1`.

## Spotřeba Claude (3. 12. 2026)

`POST /api/v1/usage` — 5hodinový a týdenní limit Claude pro levý panel. Posílá ji `kokpit.py` z Martinova počítače
(`client/NAPOJENI.md` „Spotřeba Claude“). **Token kteréhokoli projektu** — údaj není projektu, Kokpit drží jeden
poslední stav (`settings.claude_usage`, migrace `010`). Tělo: `five_hour` a `week` (aspoň jeden) `{used_pct: 0–1000,
resets_at: ISO s pásmem | null}` (obnovení nejvýš týden dopředu), `account` krátký otisk účtu `^[0-9a-f]{8,16}$` (nikdy
e-mail; Kokpit si pamatuje nejvýš 4 a stránka ukáže „účet 2“), `measured_at` (ISO, nejvýš 5 min dopředu — posune se na
teď — a 2 dny zpátky), `source` `usage` | `statusline`, `email` přihlášeného účtu (jen na stránku majiteli, `GET` ho
nevrací). Volitelné `limits` (8. 12. 2026) — limity po modelech z téže odpovědi Anthropicu, jak je ukazuje stránka
spotřeby na claude.ai: nejvýš 12 položek `{group: ^[a-z0-9_]{1,24}$ ("weekly", 5hodinová skupina…), label: prostý text
1–40 znaků bez řídicích znaků a bez mezer na krajích | null (= všechny modely), used_pct: 0–100, resets_at: ISO s
pásmem | null (nejvýš 35 dní dopředu), active?: boolean}`; jiné klíče, typy, delší seznam nebo popisek = 400 a nezapíše se
nic. `label` je nedůvěryhodný text — stránka ho vypisuje jen jako text. Starší klient pole neposílá a uložený údaj
bez něj funguje dál (žádná migrace: celý údaj je JSON v `settings.claude_usage`). Jiná pole = 400 `invalid_usage`. Starší měření novější
nepřepíše (`stored: false`) — posílat může víc hlídačů najednou. Nejde do auditu (chodí každých 5 minut).

Volitelné `others` (21. 12. 2026) — spotřeba jiných nástrojů AI na témž počítači: nejvýš 3 položky, každý nástroj
jednou, `{tool: codex | antigravity | gemini, plan: ^[A-Za-z0-9][A-Za-z0-9 _.+-]{0,23}$ | null, windows: 1–4 ×
{minutes: 1–44640 | null, used_pct: 0–1000, resets_at: ISO | null (nejvýš 35 dní dopředu), group?: skupina modelů
^[A-Za-z0-9][A-Za-z0-9 _.+/-]{0,23}$}, resets_free?: 0–99, measured_at}` (každý se
svým časem měření). Jiné klíče nebo tvar = 400 `invalid_usage`. Údaj bez `others` poslední údaj nástroje nesmaže;
ten zmizí, když nepřišel 24 h. `GET /usage` ho vrací taky (nic soukromého v něm není). Tělo smí mít jen `others` bez
`five_hour` i `week` (počítač bez Claude Code): přidá se k uloženému údaji a část Claude zůstane, jak byla.

## Kdo to udělá — `model` (4. 12. 2026)

Martin může u zprávy (Zprávy i vlákno u položky), u odpovědi na rozhodnutí, u **Udělat** návrhu a u úkolu pro Clauda
zvolit, kdo to má udělat: `sonnet` | `opus` | `fable`; bez volby (Auto) pole chybí. Je to **pokyn orchestrátorovi**,
jakému modelu má práci zadat (`fable` = výslovné svolení pustit na to Fable) — relace si model sama nepřepíná.

- `GET /pending`: zpráva, rozhodnutí, návrh i úkol nesou `model` **jen když je nastaven** (Auto = pole chybí — starší
  klient ho ignoruje, starší server ho neposílá). `POST /items/{key}/claim` ho vrací s odpovědí. `GET /items` má u každé
  položky `model` (`null` = Auto).
- U návrhu se ukládá jen s **Udělat** (Později / Nedělat relaci nic nezadají), u rozhodnutí a návrhu patří k odpovědi:
  „Vzít zpět“ i přeformulování zodpovězeného rozhodnutí ho smažou spolu s odpovědí, `claim` → `working` → `done` ho nechá.
- **Relace ho nikdy nepošle ani nenastaví**: `POST /messages` s `model` = 400 `invalid_message`, `PUT /items` s `model` =
  400 `invalid_item`, `/set` s `model` = 400 `invalid_field`; hlídá i databáze (migrace `011`, `docs/bezpecnost.md`).
- Strana Martina (server akce `sendMessageAction` — poslední argument `odpovedNa` je id zprávy, na kterou odpovídá —, `answerAction`, `answerIdeaAction`, `addTodoAction`, `editTodoAction`)
  bere objekt nastavení zprávy `{model?}` (`src/lib/msgsettings.ts`, `parseSettings`): chybí / `null` / `""` / `"auto"` =
  Auto, jiná hodnota než tři modely nebo neznámý klíč = 400 `invalid_model` a nezapíše se nic. Další nastavení zprávy
  (úsilí, spěch) přibude jako další klíč téhož objektu.

## Jak důkladně — `effort` (4. 12. 2026)

Vedle modelu může Martin zvolit i **úsilí** pomocníka (parametr `effort` v Claude Code): `low` | `medium` | `high` |
`xhigh` | `max`; bez volby (Auto) pole chybí. Pravidla jsou stejná jako u `model`: jde se zprávou, s odpovědí na
rozhodnutí, s **Udělat** návrhu a s úkolem pro Clauda; `/pending`, `claim` i `GET /items` ho nesou (`/pending` a `claim`
jen když je nastaven); smaže se s odpovědí; relace ho nepošle ani nenastaví (`POST /messages`, `PUT /items`, `/set` =
400; trigger, migrace `012`); server akce berou `{model?, effort?}` a jinou hodnotu odmítnou (`invalid_model`, zpráva
„Effort: …“). Stránka nabízí všech pět slovy Claude Code (níž „Nastavení práce projektu“).

## Nastavení práce projektu — trvalý stav (4. 12. 2026, večer)

Model a effort už nejsou volba jedné zprávy, ale **trvalé nastavení projektu** (`projects.work_model`, `work_effort`,
`work_settings_at`, migrace `013`): co Martin zvolí, platí na všech zařízeních pro veškerou další práci, dokud to
nepřepne zpátky (i Fable a max — „jen jednou“ zrušeno).

| metoda a cesta | vrací |
|---|---|
| `GET /settings` | `{settings: {model, effort, changed_at}}` — `model` `auto`/`sonnet`/`opus`/`fable`, `effort` `auto`/`low`/`medium`/`high`/`xhigh`/`max`, `changed_at` = kdy to Martin naposled změnil (`null` = nikdy) |
| `GET /pending` | navíc vedle seznamu `settings` (stejný tvar) — **mimo** pole `pending`, takže starší klient nic nového nevidí |

Relace nastavení měnit nemůže (žádná zapisovací cesta; `POST`/`PUT /settings` = 405). Mění ho jen Martin (server
akce `setWorkSettingsAction`, hodnoty mimo výčet = 400, stejná hodnota znovu čas změny neposune — hlídač by hlásil
změnu, která není). Každá zpráva / odpověď / úkol dál nese `model` a `effort` platné v okamžiku odeslání (řádky výš).
Stránka se na nastavení všech projektů ptá každých 15 s, dokud je vidět, a hned po návratu na kartu
(`workSettingsAction`) — změna z jiného zařízení se tak ukáže do pár vteřin.

## Limit Claude — `POST /limit` (4. 12. 2026)

`{kind: "exhausted" | "restored" | "warning", window: "five_hour" | "week", resets_at?: ISO s pásmem, nejvýš týden od
teď}` → `{stored}`. Token kteréhokoli projektu (limit patří účtu). Jiná pole = 400 `invalid_limit` — **žádný text**:
znění skládá Kokpit (`src/lib/limits.ts`). Opakování téže události = `stored: false`; `restored` jen po neuzavřeném
`exhausted`. Posílá ho jen `kokpit.py` (`docs/upozorneni.md` „Limit Claude“).

## Průběh práce — `POST /progress` (4. 12. 2026)

`{item, prace?, nazev?, stav?, veta?, pct?, kroky?, krok?, krok_hotovo?}` — token projektu; `nazev` (≤ 80, migrace 018)
krátký název práce, drží se, dokud nepřijde jiný; `item` = id zprávy (hlídač ho vypíše
řádkem `id:`) nebo id/klíč vlastní položky (ne záznam ani dlaždice; cizí projekt = 404). `prace` (výchozí `1`, `a–z0–9-`)
rozliší víc prací u jedné zprávy (nejvýš 8). `stav`: `ceka | dela | hotovo | ceka-na-tebe | odlozeno` (výchozí `dela`),
`veta` 1–120 znaků (první hlášení ji musí mít), `pct` 0–100 nebo `null`, `kroky` celý seznam `{nazev, hotovo}` (≤ 12),
`krok` / `krok_hotovo` název nebo pole názvů — přidá / odškrtne. Další hlášení mění jen poslaná pole. Odpověď
`{progress: {item, prace, stav, veta, pct, kroky, updated_at}}`; špatný vstup 400 `invalid_progress`. Bez pushe.
Stránka ho čte s 15s dotazem na nastavení práce (`workSettingsAction` → `progress`). Klient `kokpit.py prubeh`.

`GET /progress` (12. 12. 2026) → `{progress: [{item, key, kind, prace, stav, nazev, veta, pct, updated_at, minutes}]}`:
řádky projektu, které jsou ještě otevřené (`ceka`, `dela`, `ceka-na-tebe`), nejdéle neohlášený první; `minutes` = minut
od posledního hlášení. Jen vlastní projekt. Slouží relaci, aby zavřela, co zapomněla (zapomenutý řádek dva dny tvrdil
„dělá se“): `kokpit.py prubeh` bez argumentů ho vypíše, po `say` a `done` klient připomene řádky, které se ještě
dělají, a Stop hook `guard` nenechá skončit tah s řádkem `dela` bez hlášení déle než 30 minut (z poznámky klienta
v `~/.kokpit/<projekt>.progress.state.json`, bez sítě).
`ceka-na-tebe` se zavírá samo (→ `hotovo`, věta, kroky a název zůstanou): když majitel napíše v projektu zprávu
(všechny takové řádky projektu), nebo odpoví na rozhodnutí či návrh (jen řádky té položky); ručně tlačítkem
„Vyřízeno“ v panelu (`closeWaitingAction`, jen z `ceka-na-tebe`). Relace může čekání ohlásit znovu.

## Čísla · Přehled — `PUT /board` (5. 12. 2026)

Celý přehled karty Čísla jedním voláním (token projektu, jen vlastní projekt): `{stav_k, prirustky?, denne?,
navstevnost?, pokryti?, domluvy?, rust?, stranky?}` — tvar a meze v `client/NAPOJENI.md` „Čísla · Přehled“ a `src/lib/board.ts`
(`validateBoard`: neznámé pole = 400 `invalid_board`). Odpověď `{stored: true, updated_at}`. Ukládá se celý
(`number_boards`, migrace 017), stránka ho čte s kartou (`numbersBoardAction`). Klient `kokpit.py board SOUBOR.json`.

`denne` (16. 12. 2026) — počet za den pod názvy, které dá relace: `{nazev, rady: [1–4 názvy], dny: [{den, n: [...]}]}`.
`dny` nejvýš 60, vzestupně a bez mezer (jinak 400: „dny jdou po sobě, žádný nechybí“), `n` jedno celé číslo ≥ 0 ke
každému názvu. Co z toho panel kreslí, počítá `dailyView` (`src/lib/board.ts`): posledních 30 dní první řady s týmž
dnem o týden dřív a u každé řady součet 7 dní proti 7 dnům předtím. Bez migrace — `body` je jsonb.


## Rozbor dne — `PUT /rozbor` (21. 12. 2026)

Krátký psaný rozbor nahoře v kartě Čísla, jeden za den (token projektu): `{den: YYYY-MM-DD (nejvýš zítřek), nadpis (1–160),
body?: [0–6 textů ≤ 400], doporuceni? (≤ 400), cisla?: [≤ 6 {label ≤ 40, value ≤ 24, note? ≤ 60}]}` — `validateAnalysis`
v `src/lib/board.ts`, neznámé pole = 400 `invalid_board`. Týž den znovu ho nahradí. Odpověď `{stored: true, den, updated_at}`.
Ukládá se do `number_analyses` (migrace 037), drží se 60 dní, stránka ukazuje posledních 14 (nejnovější celý, starší
sbalené). Nikdy jména lidí ani kontakty. Klient `kokpit.py rozbor SOUBOR.json` (anglicky `analysis`).

## Připojení projektu ze složky — `POST /api/connect` (7. 12. 2026)

Bez přihlášení, pro `kokpit.py connect`. Klient si token projektu vyrobí sám a pošle jen otisky:

- `POST /api/connect` `{name (1–80), token_hash (sha256 hex celého tokenu kk_…), token_hint (poslední 4 znaky), poll_hash (sha256 hex
  druhého, dotazovacího tajemství)}` → 201 `{id, code, expires_at}`. Nejvýš 10 za hodinu z jedné adresy; žádost platí 15 minut.
  `code` (8 znaků) je jen k porovnání očima, nic neopravňuje.
- Majitel otevře `/novy-projekt?pripojit=<id>` (přihlášený), vidí název a kód a potvrdí → teprve tím vznikne projekt
  s adresou podle názvu (`muj-projekt`, při shodě `-2`…) a s otiskem tokenu ze žádosti. Odmítnutí nic nezaloží.
- `POST /api/connect/poll` `{id, secret}` → `{status: pending | approved (+ slug) | refused | expired}`; bez správného
  tajemství 404. Po `approved` klient uloží `~/.kokpit/<slug>.json` a token začne platit v `/api/v1`.
- Má-li Kokpit nenapojený projekt (`isUnconnected`: žádný heartbeat, první nastavení nezačalo; stejné jméno jako
  žádost, tedy složka), potvrzovací stránka nabídne „Připojit k projektu „…““: token žádosti pak dostane ten
  projekt (`approveConnect(…, into)`, jinak 409 `project_connected`) a klient dostane jeho `slug`. Nový projekt nevznikne.

## Návod a klient pro agenty — `GET /napojeni`, `GET /kokpit.py` (9. 12. 2026)

Bez přihlášení a bez tokenu, pro každého stejné (`src/lib/agentfiles.ts`): soubory repozitáře, jak je nasazení
přibalilo (`next.config.ts` `outputFileTracingIncludes`). Nic o instalaci v nich není.

- `GET /napojeni?lang=cs|en` → `client/NAPOJENI.md` / `client/CONNECT.md` jako `text/markdown; charset=utf-8`; bez
  `lang` jazyk instalace. Odkazy mezi nimi vedou na `napojeni?lang=…`.
- `GET /kokpit.py` → `client/kokpit.py` jako `text/x-python; charset=utf-8`, `ETag` = `"<sha256>"`, totéž v hlavičce
  `X-Kokpit-Client-Sha256`. Obojí `Cache-Control: no-cache` (s `If-None-Match` → 304), `CSP: default-src 'none';
  sandbox`, `X-Robots-Tag: noindex`.
- `.kokpit.json` (stránka i `kokpit.py connect`) nese `navod` = `<url>/napojeni` a `klient` = `<url>/kokpit.py` —
  vždy na původu `url`; klient (`kokpit.py guide`) hodnoty na jiném původu nebo jiné cestě ignoruje.

## Povolení příkazů — `/permits` (8. 12. 2026)

Hook `PermissionRequest` Claude Code (`kokpit.py permit`) se ptá majitele, jestli smí relace spustit jeden nástroj
(`docs/bezpecnost.md` „Povolení příkazů z Kokpitu“, migrace `022`, `023`). Token projektu, jen vlastní projekt; **odpovědět token
nemůže** (odpověď je server akce `answerPermitAction` přihlášeného majitele; `PUT`/`POST /permits/{id}` = 405).

| metoda a cesta | tělo | vrací |
|---|---|---|
| `POST /permits` | `{nonce, tool, kind, summary}` — `nonce` 22–64 znaků `[A-Za-z0-9_-]` (náhodné, ≥ 128 bitů), `tool` název nástroje ≤ 80, `kind` `command` \| `edit` \| `other`, `summary` 1–8000 znaků bez řídicích (kromě LF a TAB), směrových a neviditelných znaků | 201 `{id, status: "pending"}` — **bez lhůty na odpověď** (od 9. 12. 2026; dřív `{id, expires_at}` + 120 s). 400 `invalid_permit`, 403 `permits_off` (majitel to v Nastavení vypnul), 429 `too_many_permits` (10 živých čekajících v projektu) |
| `GET /permits/{id}` | — | `{id, status, nonce, answer?}` — `status` `pending` \| `answered` \| `consumed` \| `withdrawn` \| `expired`. Každé volání čekající žádosti je **známka života** (`seen_at = now()`). Zodpovězenou a neprošlou žádost tohle volání **převezme** (jeden podmíněný `UPDATE … WHERE status = 'answered' AND expires_at > now() RETURNING`) a vrátí `status: "answered"` s `answer` `allow` \| `deny` — **jen jednou**; každé další volání vrátí `consumed` bez odpovědi |
| `DELETE /permits/{id}` | — | `{id, status}` — stažení (`pending`/`answered` → `withdrawn`; převzatou nikdy). Cizí nebo neznámé id = 404 |

Žádost čeká, dokud na ni majitel neodpoví nebo ji hook nestáhne — **žádná lhůta**. Místo ní **živost**: čekající žádost,
na kterou se hook 45 s nezeptal (`seen_at`; odpověď v terminálu, Claude skončil, počítač spí), se na stránce neukáže
a odpovědět na ni nejde (`answerPermitAction` → `took: false`, „Claude už na odpověď nečeká.“); není to stav — jakmile
se hook zeptá znovu, je zase živá. Hook se ptá v první minutě každé 2 s, pak každých 5 s. Když
dotaz někdo zodpověděl u počítače a hook se to nedozvěděl (Claude Code ve Windows, hook ve WSL: proces běží dál), pozná to
z přepisu relace (`PermitMoved`: volání, na které se ptá, už má výsledek) a žádost stáhne. `expires_at` je jen pojistka
(7 dní, jako mazání řádků); po ní platí žádost všude za prošlou (`expired`). Vypnutí přepínače stáhne všechny čekající.
Nová žádost pošle upozornění „<Projekt>: Claude čeká na povolení“ (bez obsahu, brzda 2 min jako vždy). Stránka se na
živé čekající ptá každé 3 s, dokud je vidět (`permitsAction`), a ukazuje je v Přehledu, v Teď a ve Zprávách projektu
(nad polem pro zprávu); bublina Zpráv projektu je pak červená. Po odpovědi z karty zbude jen krátké potvrzení (projekt
a „Povoleno — předáno do terminálu“ / „Zamítnuto“, bez příkazu), které samo zmizí za 4 s a klepnutím hned (od
17. 12. 2026; dřív celá karta 10 s — na telefonu ležela přes vlákno).

**Dotaz, který smí povolit jen terminál** (17. 12. 2026, migrace 033): `POST /permits` bere i nepovinné pole
`terminal` — proč hook dotaz k povolení z Kokpitu nepustil: `secret` (vypadá jako tajemství), `hidden` (skryté znaky),
`long` (moc dlouhý), `sensitive` (soubory s tajemstvím), `local` (sudo, git push …), `rm` (mazání mimo složku nebo
přes proměnnou), `other`. S `local` a `rm` nese `summary` příkaz (prošel kontrolou tajemství a skrytých znaků), s
ostatními musí být `summary` přesně `"-"` (jinak 400). Taková žádost se chová jako každá jiná (živost, strop, stažení),
jen **povolit ji nejde**: odpověď `allow` server nepřijme (podmínka v `UPDATE` i `check` v tabulce) a karta má jen
„Zamítnout“. Upozornění říká „<Projekt>: Claude čeká v terminálu“. Smysl: relace nikdy nečeká nepovšimnutě (dřív hook
u takového dotazu mlčel a majitel o něm nevěděl). Starší server pole odmítne (400) — klient pak mlčí jako dřív.

## První nastavení projektu — `PATCH /project` (9. 12. 2026)

Projekt, který majitel právě přidal (výběr složky, ruční založení, potvrzený `connect`), čeká na první nastavení svou
relací: Kokpit u něj ukazuje přesýpací hodiny místo značky a na Teď jeden panel; karty jen Teď a Zprávy (migrace `026`,
`docs/datovy-model.md` „`setup_done_at`“). Relace ho projde a pak:

- `PATCH /project {tabs: ["zpravy", "ukoly", "stav"]}` — karty, které dávají smysl. Jen známé názvy (`tabs_all`:
  `ted zpravy ukoly jira plan navrhy cisla terminy stav zaznam`); neznámý → 400 `invalid_tabs` se seznamem (nic se
  nezmění), Teď vždy, pořadí podle Kokpitu. Audit `project.tabs` s aktérem `project:<slug>`. Jen při prvním nastavení
  nebo na pokyn majitele (Nastavení → Upravit projekt → Karty je jeho volba).
- `PATCH /project {setup_done: true}` — hotovo; podruhé nic nezmění.
- `PATCH /project {icon: "🏺"}` — ikona projektu (migrace `027`): **jeden emoji**, který říká, o čem projekt je; ukáže se
  na barvě projektu, když projekt nemá logo. Přesně jeden grafém, nejvýš 16 jednotek UTF-16, piktogram
  (`\p{Extended_Pictographic}`, i s odstínem pleti, variačním selektorem a spojením ZWJ — 👨‍🌾), vlajka (🇨🇿, 🏴󠁧󠁢󠁥󠁮󠁧󠁿)
  nebo číslo v rámečku (1️⃣); nic jiného (písmena, číslice, text, dva emoji, mezery, značky) → 400 `invalid_icon`, nic se
  nezmění. Bere se přesně, jak přišla (žádné ořezání). `{icon: null}` ji smaže. Audit `project.icon`, aktér `project:<slug>`.
- `PATCH /project {setup_done: true}` — hotovo; podruhé nic nezmění.
- víc polí jde v jednom požadavku; všechno se zkontroluje dřív, než se cokoli zapíše. Jiná pole (název, jiný projekt)
  → 400; token mění jen svůj projekt.

**Logo relací** — `POST /project/logo`, tělo = soubor loga (jako `POST /assets`): stejné zpracování a stropy jako nahrání
majitelem v Nastavení (`processLogo` v `src/lib/images.ts`: typ podle prvních bajtů — PNG, JPEG nebo WebP, **SVG ani ICO
ne** (server SVG nerasterizuje), vstup ≤ 3,9 MB, ořez na čtverec, ≤ 256 px, znovu zakódované do WebP/PNG ≤ 64 kB).
Nejvýš 20 nahrání za hodinu na projekt (429). **Logo majitele vyhrává**: relace logo nastaví, jen když projekt žádné
nemá nebo je současné ze složky či od relace (`logo_by` `folder` / `session`); logo, které nahrál majitel (`owner`), nezmění
→ 409 `owner_logo`. Audit `project.logo` s `{by: "session"}`.

Konec i bez `setup_done`: první obsah relace (`PUT /items`, `POST /log`, `PUT /metrics`, `PUT /board`), 30 minut po
prvním heartbeatu, nebo majitel „Zobrazit projekt i tak“. Při výběru složky stránka najde logo ve složce sama (`logo.*`,
`icon.*`, `favicon.*`, `public/…`, `app/icon.*` — SVG a ICO převede na PNG) a nahraje ho stejnou cestou jako Nastavení
s `logo_by = folder`, takže ho relace smí vyměnit za lepší.
