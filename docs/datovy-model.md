# Datový model

Schéma: `db/migrations/001_init.sql`.

## `projects`

`slug` (adresa `/p/<slug>`), `name`, `color` (akcent projektu, jen jako značka — nikdy plocha; nový projekt dostane tu z deseti barev `PROJECT_COLORS`, kterou má nejméně projektů, a s logem si vezme jeho hlavní barvu, dokud majitel nevybral vlastní — `src/lib/projcolor.ts`, 22. 12. 2026), `color2`
(nepovinná druhá barva), `description`, `sort`, `areas` jsonb `[{code, label, flag}]` (oblasti — např. země;
dvoupísmenný `flag` dostane kreslenou vlajku; prázdné = projekt bez oblastí, jeden plán), `links` jsonb
`[{label, href}]` (jen `https://` nebo vlastní cesta), `primary_metric` (číslo v Přehledu), `token_hash`
(sha256 tokenu, token sám se neukládá), `token_hint` (poslední 4 znaky), `heartbeat_at` (známka života relace),
`archived_at`, `work_model` / `work_effort` / `work_settings_at` (nastavení práce projektu — čím relace zadává práci pomocníkům; trvalý stav, `null` = auto; migrace `013`), `push` (upozornění, `docs/upozorneni.md`), `now_tickets` (panel Jira na Teď, výchozí vypnuto; migrace `009`), `tabs` text[] — karty, které projekt ukazuje (Martinova
volba v Nastavení nebo volba relace při prvním nastavení, `PATCH /api/v1/project`; `null` = výchozí: všechny kromě Jiry a Příspěvků, Jira jen s otevřenými tickety, Příspěvky jen s příspěvkem, který není stažený, karty sociálních sítí (`fb`, `skupiny`, `komentare`, `poptavky`) jen s položkou svého druhu a `rust` s příspěvkem; Teď vždy; migrace `008`, `034`, `039`).

`setup_done_at` timestamptz (migrace `026`) — **první nastavení** projektu jeho relací (ikona, karty, první stav),
čte se proti současnému času, žádný plánovač (`setupOf` v `src/lib/model.ts`):

| hodnota | stav | stránka |
|---|---|---|
| `null` | čeká na relaci (žádná se zatím neozvala) — jakkoli dlouho | přesýpací hodiny místo značky, na Teď jeden panel, karty jen Teď a Zprávy |
| čas v budoucnu | relace je u toho; nejpozději v ten čas hotovo samo (první heartbeat + 30 min) | totéž |
| čas v minulosti | hotovo | projekt celý |

Výchozí hodnota sloupce je `now()`: každý dřívější projekt, seed i vlastní projekt Kokpitu jsou hotové. `null` vkládají
jen cesty, kudy projekt přidává majitel (`createProject` — výběr složky i ruční založení — a potvrzený `connect`).
Konec: relace `PATCH /project {setup_done: true}` (`kokpit.py setup-done`); první obsah relace (`PUT /items`, `POST /log`,
`PUT /metrics`, `PUT /board` — ne zpráva, průběh ani heartbeat), aby starý klient projekt nenechal viset; majitel
„Zobrazit projekt i tak“ (`finishSetupAction`); uplynutí času. Audit `project.setup_done` s `{by: session | content | martin}`.
Vlastní projekt Kokpitu a odebraný projekt nejsou v nastavení nikdy.

`agent` text (migrace `028`) — **agent projektu**, jak ho klient hlásí s každým heartbeatem (`POST /heartbeat {agent}`,
očištěno v `src/lib/agent.ts`, nejvýš 24 znaků). Neprázdné = to jméno („Claude“, „Codex“, …); `""` = klient to nepoznal,
texty jsou obecné („agent“); `null` = nikdy nehlášeno — projekt, který kdy poslal heartbeat, je Claude (starší klienti
byli všichni Claude Code), jinak zatím neznámý (návody vyjmenují „Claude, Codex nebo jiný agent, kterého používáš“).
Heartbeat bez klíče hodnotu nemění.

## `items`

| sloupec | význam |
|---|---|
| `kind` | `decision` · `idea` · `todo` · `plan` · `event` · `tile` · `log` · `msg` · `ticket` · `post` · `thread` · `group` · `comment` · `lead` |
| `key` | stálý klíč v rámci projektu (unikátní `(project_id, key)`), relace podle něj dělá upsert; Martinovy úkoly dostanou `m-…` |
| `owner` | `martin` / `claude`; u `todo` povinné |
| `area` | kód oblasti projektu nebo null (celý projekt) |
| `grp` | skupina dlaždic |
| `title` | 1–300 znaků, bez řídicích a směrových znaků |
| `body` | jsonb objekt ≤ 300 kB — tvar podle druhu níž |
| `status` | `open` · `answered` (jen rozhodnutí a návrh) · `working` · `done` · `dropped` |
| `priority` | 0 běžné · 1 důležité (amber) · 2 spěchá (červeně) |
| `due` | den (pražský), termín |
| `answer`, `answer_note`, `answered_at` | Martinova odpověď (`answer` = `id` volby nebo `other`) |
| `effort` | jak důkladně (úsilí pomocníka): `low` · `medium` · `high` · `xhigh` · `max`, `null` = Auto (migrace `012`); stejná pravidla jako `model` |
| `model` | kdo to má udělat: `sonnet` · `opus` · `fable`, `null` = Auto (migrace `011`). U Martinovy zprávy a jeho úkolu pro Clauda patří položce; u rozhodnutí a návrhu odpovědi (smaže se s ní, u návrhu jen s Udělat). Jen druhy `msg`, `todo`, `decision`, `idea`; zapisuje jen Martin |
| `result`, `done_at` | co relace provedla a kdy |
| `created_by` | `martin` / `claude` |
| `updated_at` | posune ho trigger při **každém** zápisu; stránka ho posílá s odpovědí (zastaralá stránka = odmítnutí) |

Triggery (`002_actor_guard.sql`, `004`, naposledy `011_message_model.sql`): změní-li se `title`/`body` rozhodnutí ve stavu `answered`, odpověď se smaže
a položka je zase `open`; ve stavu `working`/`done` se změna znění odmítne; odpověď se smaže vždy, když rozhodnutí
opustí `answered` jinam než do `working`, nebo se vrátí do `open`. Pro aktéra `token:<projekt>` (zápisy API) navíc
hlídají Martinovy položky, autora a odpovědi (`docs/bezpecnost.md`). API totéž kontroluje předem a vrací srozumitelnou
409; triggery jsou pojistka. Od `011` a `012` totéž pro `model` a `effort`: relace ho nezapíše (ani při insertu), na Martinově položce
je nezmění; když rozhodnutí nebo návrh ztratí odpověď, ztratí i `model` a `effort` (u úkolu zůstávají).

### `body` podle druhu

- **decision** `{druh?, co?, navrh?, proc?, dopad?, text?, mail?, obrazky?: [{popis, src}], options: [{id, label, tone?}]}` —
  `mail` = návrh e-mailu `{od?, komu, predmet, text ≤ 20 000, pocet? 1–100 000}` vykreslený jako karta e-mailu (i u `msg`);
  `dopad` jedna věta pod názvem; `text` přesné znění k odeslání; `obrazky` ≤ 2, jen `data:image/png|jpeg|webp|gif;base64`
  ≤ 40 kB (obrázek z cizího serveru by prozradil IP); `options[].id` krátký řetězec `[A-Za-z0-9][A-Za-z0-9_.:-]{0,39}`, ne
  `other`; první `tone: "primary"` je hlavní tlačítko v řádku, `danger` červený obrys.
- **ticket** `{jira: "WEB-1234", stav: rozdelane|review|moje|volne, priorita?: ≤ 30, odkaz?: https ≤ 500, poznamka?: ≤ 4 000,
  pr?: https, zmeneno?: YYYY-MM-DD[Thh:mm…]}` — stavy `open`/`done`/`dropped` (zavřený z karty Jira zmizí); migrace `008_tickets_tabs.sql`.
- **post** (příspěvek na sociální síť, karta Příspěvky) `{stav: navrh|ceka|naplanovano|zverejneno, sit?: ≤ 30, autor?: ≤ 60, video?: https, text?: ≤ 5 000,
  obrazky?: [{popis, asset}] ≤ 6, cas?: HH:MM, odkaz?: https, schvaleni?: klíč rozhodnutí, cisla?: [{label, value, note?}] ≤ 6,
  zmereno?: YYYY-MM-DD[Thh:mm…], poznamka?: ≤ 1 000}` + `due` = den — stavy `open`/`done`/`dropped`; do Teď ani do
  upozornění nejde (schválení je rozhodnutí `schvaleni`); v prvním načtení text zkrácený na 600 znaků (`_textCut`), obrázky s rozměry (`_w`, `_h`);
  migrace `034_posts.sql` (18. 12. 2026).
- **thread · group · comment · lead** (sociální sítě vedle Příspěvků, `src/lib/social.ts`, migrace `039_social.sql`, 22. 12. 2026) — stavy
  `open`/`done`/`dropped`; do Teď ani do upozornění nejdou. `kdy` = `YYYY-MM-DD` nebo s časem a zónou.
  - **thread** (karta Zprávy ze sítí; `title` = kdo píše, jen role, nikdy jméno) `{stav: ceka|odpovezeno|uzavreno, sit?: ≤ 30, odkaz?: https,
    zpravy: [{kdo: oni|my, kdy, text ≤ 4 000}] ≤ 80, poznamka?: ≤ 1 000}`. Texty zpráv tu majitel 22. 12. 2026 povolil („Ano, i s texty
    zpráv“) — bez jmen a kontaktů.
  - **group** (Skupiny; `title` = název) `{odkaz?: https, zeme?: 2 písmena, clenu?, prispevky?: [{kdy, text ≤ 3 000, stav: plan|vyslo|smazano,
    odkaz?, reakce?, komentare?, poznamka? ≤ 300}] ≤ 80, poznamka?}`.
  - **comment** (Komentáře; `title` = u čího příspěvku) `{kdy, text ≤ 4 000, odkaz?, reakce?, odpovedi?, odpoved? ≤ 2 000, sit?, poznamka?}`.
  - **lead** (Poptávky; `title` = co hledá) `{stav: nove|predano|vyrizeno, u_nas?: boolean, kdy, skupina? ≤ 120, text? ≤ 3 000, odkaz?, poznamka?}`.
  - Karta **Růst** (`rust`) nemá položky: sledující po dnech z čísla, jehož klíč nebo název obsahuje „sleduj“ / „follow“, výkon z `cisla` příspěvků.
- **idea** `{skore?: 1–10, pracnost?: "S"|"S–M"|"M"|"L"… (≤ 12 znaků), prinos?: věta ≤ 300, oddily?: [{nadpis ≤ 80, text ≤ 6 000}] ≤ 12,
  cisla?: [{label, value, note?}] ≤ 8, metrika?: {label, ted, cil}, obrazky?: [{popis, asset}] ≤ 6, stav_poznamka?, souvisi?, volby?: {udelat?, pozdeji?, nedelat?} (popisky tlačítek, 1–24 znaků), stitek?: 1–24 znaků}` —
  `text` oddílu: odstavce oddělené prázdným řádkem, odrážky `- `, číslování `1. `, `**tučně**`; žádné HTML (stránka nic
  nevkládá jako HTML). Odpověď `answer` = `udelat` | `pozdeji` | `nedelat`. Stav pro stránku: hotovo (`done`), dělá se
  (`working`), udělat / později / nedělat (`answered` + odpověď), návrh (`open`).
- **plan** `{stav?, milnik?, milnik_datum?, hotovo?: [text], poznamka?}` — jeden na oblast (nebo jeden pro projekt).
- **event**, **todo** `{poznamka?, co?, proc?, kroky?: [text], odkaz?: {label, href}, cas?: "HH:MM", souvisi?: klíč, detail?}`.
- **tile** `{value, tone?: ok|warn|bad|info, note?, href?, detail?}` — zvýrazní se jen `warn` a `bad`.
- `detail` (tile, event, todo, plan): `{souhrn?: [{label, value, note?, tone?}], serie?: [{label, unit?, body: [{den, value, plan?, popis?}]}],
  pasma?: {okno_dni, label, max?, min?}, radky?: {sloupce, radky}, text?, odkaz?}` — obsah panelu detailu, ≤ 40 kB.
  `popis` = událost toho dne (popisek u sloupce); `pasma` = pás týdnů nad grafem (`src/lib/pasma.ts`).

Obrázky: tabulka `assets (id, project_id, mime = image/webp, data ≤ 400 kB, thumb ≤ 64 kB, width, height, bytes,
hash, created_at)` — migrace `004_ideas_assets.sql` (ta také přidává druh `idea`, odpověď u návrhu a hlídání znění
v triggeru `items_before_update`: u návrhu se nepočítá změna `stav_poznamka`).

Projekt: `logo` (bytea ≤ 64 kB, WebP/PNG, zpracované `src/lib/images.ts`), `logo_type`, `logo_hash` (verze; stránka
dostane jen ji a logo si stáhne z `/media/logo/<slug>?v=<hash>`). Migrace `003_logo.sql`.
`logo_by` (migrace `027_icon.sql`) — kdo současné logo nahrál: `owner` (Nastavení, `scripts/set-logo.ts`), `folder`
(stránka ho našla ve vybrané složce), `session` (`POST /api/v1/project/logo`); `null` = žádné logo. Logo majitele
vyhrává — relace logo nahraje, jen když žádné není nebo je `folder` / `session`. Dřívější loga jsou `owner`; logo bez
`logo_by` se čte jako majitelovo. `icon` text (migrace `027`) — **ikona projektu**: jeden emoji (`src/lib/icon.ts`:
jeden grafém ≤ 16 jednotek UTF-16, piktogram, vlajka nebo číslo v rámečku), ukáže se na barvě projektu místo písmene,
když projekt nemá logo. Nastavuje ji relace (`PATCH /api/v1/project {icon}`, hlavně při prvním nastavení) nebo majitel
(Nastavení → Upravit projekt → Ikona); `null` = žádná. Kontrola `check` v databázi je jen hrubá pojistka (žádná
písmena, mezery, řídicí znaky ani `<>&"'`); řádek s neplatnou ikonou se čte jako bez ikony.
- **log** `{}`.
- **msg** `{text, obrazky?, odkaz?, souvisi?, odpovedi?, odpoved_na?}` — zpráva v kartě Zprávy; autor = `created_by`, `title` = první
  řádek (jen pro výpisy). Claudovy zprávy se ukládají rovnou `done` (nikdy nejsou otevřená práce), Martinovy `open`, dokud
  je relace nepřečte (`/seen` → `done`). Claudova zpráva s `odpovedi` je **otázka**: `answered_at` = kdy přestala čekat —
  majitel na ni odpověděl (odpovědí na ni), nebo relace, která se ptala, vyhodnotila jeho vlastní zprávu jako odpověď
  (`POST /messages/{id}/answered`); `null` = pořád čeká (migrace `031_open_questions.sql`, index
  `items_open_questions`; `032_session_closes_question.sql`: stráž aktéra dovolí relaci zapsat `answered_at` jen na
  vlastní čekající otázku a nic jiného na ní nezměnit). `projects.messages_seen_at` = čas nejnovější zprávy, kterou Martinova stránka ukázala
  (od 15. 12. 2026; dřív „teď“ ve chvíli volání — zpožděné volání tak spolklo zprávu, která mezitím přišla), po
  odeslání vlastní zprávy čas odeslání; nepřečtené = Claudovy zprávy po něm (počet jde s úvodním načtením a pak každých
  15 s s dotazem na nastavení práce, zprávy samy ne). Migrace `005_messages.sql` (druh, index,
  sloupec, trigger `items_before_delete`: relace nesmaže Martinovu položku).
  `odpoved_na` (8. 12. 2026) = id zprávy, na kterou tahle odpovídá — jen zpráva **téhož projektu** (kontroluje se při
  zápisu; jinak 400), uložené malými písmeny. Žádná migrace: je to pole v JSON `body`, ne sloupec ani cizí klíč, takže
  smazání staré zprávy (drží se posledních 1 000) odpověď nerozbije. Při čtení (`listMessages`, `itemThread`, odpověď
  `postMartinMessage`, `/pending`) se doplní náhled `{id, created_by, text}` — kdo ji psal a úryvek ≤ 140 znaků
  (`src/lib/msgreply.ts` `replySnippet`: první řádky jako jeden, bez Markdownu, obrázek slovem); stránka ho dostane
  v `body._odpoved_na`, `/pending` v poli `odpoved_na`. Zmizelá zpráva = `{id, created_by: null, text: null}`.

Neznámá pole v `body` API odmítne (překlep by jinak tiše zmizel).

## Čísla: `metrics` a `metric_points`

`metrics (project_id, key, area, label, grp, value, unit, good, sort, cumulative, updated_at)` — aktuální hodnota;
`area = ''` je celý projekt. Chybí-li celek, Kokpit sečte oblasti. `good`: `up` / `down` / `none` (barva změny).
`cumulative` (migrace 006, výchozí `false`) = průběžný součet (uživatelé, trasy, výlety…): jen takové číslo dostane v Číslech
denní přírůstky (přírůstek dne = hodnota dne − hodnota předchozího dne; chybějící den = 0, záporný rozdíl se kreslí jako
0 se skutečnou hodnotou v detailu; den = pražský). Požadavek bez `cumulative` uložený příznak nemění.
`metric_points (project_id, key, area, day, value)` — jeden bod na den; graf a změny za 7/30 dní se počítají z historie
(hodnota k dni = poslední bod nejpozději ten den).

## Přihlášení a záznam

- `settings.appearance` — vzhled u účtu `{look?, theme?, icon?, lang?, menuName?, menuRow?}` (migrace `014`, `019`,
  `src/lib/appearance.ts`); chybějící klíč = zatím nezvoleno. `menuName` / `menuRow` = karta (`TABS`), kterou v levém
  panelu otevře klepnutí na název projektu / jinam do jeho řádku (výchozí `ted` / `zpravy`); server přijme jen známou
  kartu, neznámou uloženou hodnotu při čtení zahodí. Bez migrace (klíče JSON).
- `settings.sound`, `sound_type`, `sound_hash` (migrace `035`) — majitelův vlastní zvuk nové zprávy (≤ 1 MB), `null` = výchozí
  tóny; `ask_tone`, `ask_sound*` (migrace `036`) — totéž pro to, co čeká na něj; `docs/upozorneni.md`.
- `settings.session_epoch` — „odhlásit všude“ ho zvýší; cookie nese epochu, server ji porovnává.
- `settings.totp_secret`, `totp_pending`, `totp_on_at`, `totp_last_step` a tabulka `second_factor_codes (code_hash,
  used_at)` (migrace `030`) — druhý faktor při přihlášení: zašifrované tajemství aplikace, poslední přijatý krok,
  otisky záložních kódů (`docs/bezpecnost.md`).
- `settings.visit_mark` (migrace `024`) — hranice bloku „Od tvé poslední návštěvy“ v Přehledu: posune ji jen Martinovo
  „Mám přečteno“ (`markVisitAction`, na čas dat, která stránka ukazovala; nikdy dozadu ani do budoucna), načtení stránky
  ne; `null` = první načtení ji nastaví na teď (`src/lib/data/visit.ts`).
- `login_attempts (at, ip, ok)` — brzda přihlášení (`docs/bezpecnost.md`), starší 30 dní se mažou.
- `rate_buckets` — pevná okna pro brzdu API.
- `audit_log (at, actor, project_id, action, item_key, detail, ip)` — `actor` = `martin` / `anon` / `project:<slug>`.
  Zapisuje se: odpověď, vzetí zpět, převzetí, dokončení, změna stavu relací, přeformulování zodpovězeného rozhodnutí,
  přihlášení (i neúspěšné a zablokované), odhlášení všude, projekt (založení, úprava, archivace, pořadí), token.
  V UI: Nastavení → Záznam auditu (načte se až po rozbalení).

## Co stránka načítá

`src/lib/data/load.ts`: všechny projekty, u nearchivovaných lehká verze položek otevřených / zodpovězených /
rozpracovaných a uzavřených za 14 dní, všechna čísla a 31 dní historie — jedním načtením; přepínání projektů a karet
pak nic nestahuje. Na vyžádání (server actions, ověřují přihlášení): podrobnosti položky po „Víc“, záznam (200
nejnovějších) při otevření karty Záznam, 400 dní historie při otevření Čísel.

Zprávy (`msg`) úvodní načtení nenese (jen počet nepřečtených u projektu); karta Zprávy si stáhne posledních 50
(`messagesAction`), starší po stránkách a při otevřené kartě a viditelném okně se každých 20 s ptá jen na novější.

Návrhy (`idea`) úvodní načtení nenese vůbec — karta Návrhy si je stáhne (`ideasAction`, lehce: bez `oddily`, `cisla`,
`metrika`; s `obrazky` (id a popisky — náhled na kartě a „Projít“) a `_thumb`), detail pak celé `body` a u obrázků
`_w`/`_h` (rozměr, aby se místo nepřeskládalo). Obrázky jdou z `/media/asset/<id>`; `?t=2` = náhled na kartu, 480 px na
šířku (vysoký snímek telefonu zůstane úzký a ostrý), `?t=1` je starší adresa téhož. Detail a „Projít“ berou vždy plnou
velikost. Náhledy nahrané před 29. 11. 2026 přegeneruje `scripts/rebuild-thumbs.ts`.

Úvodní načtení neobsahuje: u rozhodnutí `co`/`navrh`/`proc`/`text`/`obrazky` (jen počet obrázků `_imgs` — miniaturu
dává `/media/item/<id>/<n>?w=96`), u termínů a úkolů `co`/`proc`/`kroky` a poznámky nad 300 znaků, `detail` nikde (jen
`_detail` a u dlaždice `_spark` = posledních ~10 dní pro malé sloupečky). Detail položky (`itemFullAction`) vrátí celé
`body` a průběh z auditu.

`login_attempts.ok`: `null` = právě se ověřuje (počítá se proti IP), `false` špatně, `true` přihlášen.
`login_attempts.code_fail` (migrace `030`): heslo sedělo, kód druhého faktoru ne — počítá brzda druhého faktoru.

## `settings.claude_usage` (migrace `010`)

Jeden poslední stav spotřeby Claude pro celý Kokpit: `{five_hour: {used_pct, resets_at} | null, week: … | null,
account, source, measured_at, received_at, accounts: [otisky], limits?, others?}` (≤ 16 kB od migrace `038`; `others` =
spotřeba Codexu / Antigravity, jeden údaj na nástroj se svým časem, drží se 24 h). `account`/`accounts` jsou krátké neutrální
otisky účtu (sha256 id účtu, 8 znaků), nikdy e-mail ani token. Zapisuje `POST /api/v1/usage`, čte `loadDashboard()`
(stránka dostane místo otisku jen pořadové číslo účtu).

## `limit_events` (migrace `015`)

`(id, kind exhausted|restored|warning, win five_hour|week, resets_at, created_at, resolved_at)` — vyčerpání a obnovení
limitu Claude (účet, ne projekt). Unikátní `(kind, win, resets_at)` mimo `restored`; `restored` uzavře otevřené
`exhausted`/`warning` téhož okna (`resolved_at`). `settings.limit_warn` = ukazovat i 90 % (výchozí ne).

## `progress` (migrace `016`)

Jak jde práce na Martinově zprávě (nebo rozhodnutí, úkolu, návrhu): jeden řádek na `(item_id, slot)` — `stav`, `veta`
(≤ 120), `pct` (odhad, nullable), `kroky` (jsonb pole `{nazev, hotovo}`, ≤ 12), `updated_at`. Mazání s položkou i projektem
(`on delete cascade`). Stránka načítá aktivní a změněné za 7 dní napříč projekty (`listProgress`, nejvýš 300).
`ceka-na-tebe` přepíná na `hotovo` i Kokpit sám (`settleWaiting`: majitelova zpráva v projektu, odpověď na položku)
a majitelovo „Vyřízeno“ (`closeWaiting`, audit `progress.close`). Obojí zapíše `settled_at` (migrace `024`): takové `hotovo`
vyřídil majitel, ne Claude (blok „Od tvé poslední návštěvy“ ho mezi „Claude dokončil“ nebere); další hlášení relace ho smaže.

## `number_boards` (migrace `017`)

Jeden řádek na projekt: `body` jsonb (přehled karty Čísla, ≤ 256 kB, jen součty), `updated_at`. Přepisuje se celý.

## `number_analyses` (migrace `037`)

Rozbor dne v kartě Čísla: klíč (`project_id`, `den`), `body` jsonb (`{den, nadpis, body, doporuceni?, cisla?}`, ≤ 16 kB),
`updated_at`. Týž den se přepíše; starší než 60 dní maže každý zápis.

## `permit_requests` (migrace `022`, `023`, `033`)

Otázky Claude Code „smí se spustit …?“ poslané hookem `kokpit.py permit`: `project_id`, `nonce` (klientovo náhodné,
vrací se zpátky), `tool`, `summary` (co majitel vidí, ≤ 8 000 znaků, prostý text), `kind` `command`/`edit`/`other`,
`status` `pending` → `answered` (majitel) → `consumed` (hook převzal), nebo `withdrawn` / `expired`; `answer`
`allow`/`deny`, `created_at`, `seen_at` (023: poslední dotaz hooku — čekající žádost bez dotazu 45 s se neukazuje a nejde
na ni odpovědět), `expires_at` (od 023 jen pojistka +7 dní; dřív +120 s), `answered_at`, `consumed_at`. Index
`(project_id, status)`. Řádky starší 7 dní se mažou při další žádosti projektu. `settings.remote_permits` (výchozí `true`) = přepínač v Nastavení;
`connect_requests.permits` = zaškrtávátko při potvrzení připojení (jde klientovi v odpovědi `poll`).
`terminal` (033, jinak `null`): dotaz, který smí povolit jen terminál, a proč — `secret`/`hidden`/`long`/`sensitive`/
`local`/`rm`/`other`; taková žádost jde z Kokpitu jen zamítnout (`check`: s `terminal` nikdy `answer = 'allow'`).
