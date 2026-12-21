# Upozornění (web push)

Zakladatel 2. 12. 2026: upozornění na telefon, jen když na Martina něco čeká; zapnout v Nastavení, u každého projektu
vypínač.

## Co se posílá a kdy

Posílá server, když relace zapíše přes API (`PUT /items`, `POST /items/{key}/set`, `POST /messages`) — po odpovědi
(`after()`), relaci nic nezdrží. Klient `kokpit.py` se nemění. Výběr je čistá funkce `src/lib/push/events.ts`:

| co | kdy | titulek | klepnutí otevře |
|---|---|---|---|
| rozhodnutí | nové otevřené, nebo znovu otevřené (z answered/done/dropped) | „<Projekt>: nové rozhodnutí“ (+ „, spěchá“ s prioritou 2) | detail položky `/p/<slug>?d=<id>` |
| otázka | zpráva od relace s `odpovedi` | „<Projekt>: Claude se ptá“ | `/p/<slug>/zpravy` |
| zpráva | každá jiná zpráva od relace, když je v Nastavení zapnuto „Zprávy od Clauda“ (`settings.push_messages`, migrace `029`, výchozí zapnuto) | „<Projekt>: zpráva od Clauda“ | `/p/<slug>/zpravy` |
| spěchá | položka, která čeká na Martina (rozhodnutí, jeho úkol, termín), nově s `priority = 2` | „<Projekt>: spěchá“ | detail položky |
| povolení | hook Claude Code poslal žádost o povolení (`POST /api/v1/permits`) | „<Projekt>: Claude čeká na povolení“ — nikdy příkaz | `/p/<slug>` (karta nahoře v Teď; i ve Zprávách nad polem) |
| povolení jen v terminálu | hook založil dotaz, který smí povolit jen terminál (`terminal`, migrace 033) | „<Projekt>: Claude čeká v terminálu“ — nikdy příkaz | `/p/<slug>` (karta s důvodem a tlačítkem „Zamítnout“) |

Nic jiného: úkoly Clauda, dlaždice, plán, čísla, záznamy, návrhy. **Text je jen projekt a druh**,
nikdy obsah položky (jde přes servery Applu/Googlu). Tělo je `{title, url, tag}` šifrované (aes128gcm, VAPID).

- **Brzda**: na zařízení a projekt nejvýš jedno upozornění za 2 minuty (`push_throttle`). Co přijde mezitím, se jen
  započítá a odejde **na konci okna**: `pushAfter` po zadržení počká do konce okna a zavolá `flushHeld` — jedna
  zadržená věc se ohlásí svým titulkem, víc jako „<Projekt>: 3 nové věci“ (otevře projekt). Přijde-li mezitím další
  zápis po konci okna, vezme zadržené s sebou on. Zařízení, které má v tu chvíli Kokpit otevřený, nedostane nic a
  zadržené se mu smažou. Do 12. 12. 2026 se zadržené samo neohlásilo; se zprávami by tak zapadla ta poslední
  („Jdu na to“ → za minutu „Hotovo“). `Topic` = slug, takže push služba nedoručené starší upozornění téhož projektu nahradí.
- **Kokpit otevřený na zařízení = nic**: zařízení se zapnutými upozorněními hlásí `/push/videt` při zobrazení
  a každou minutu, dokud je stránka vidět (`visible_until` = teď + 90 s), při skrytí to zruší. Ostatní zařízení
  upozornění dostanou.
- **Vypínač projektu** (`projects.push`, výchozí zapnuto) platí pro všechna zařízení; odebraný (archivovaný) projekt neposílá.
- Odběr, který push služba odmítne jako zaniklý (404/410), se smaže. Nejvýš 10 zařízení (nejdéle neozvané vypadne).

## Nastavení

Nastavení → Upozornění: „Upozornění na tomto zařízení“ Zapnout (žádost o povolení až po klepnutí) / Vypnout;
pod tím vypínač „Zprávy od Clauda“ (majitel 12. 12. 2026: pracuje přes Zprávy a telefon mlčel, když Claude odpověděl;
vypnuto = jen to, co na něj čeká) a přepínač u každého projektu. Na iPhonu v Safari (ne z plochy) místo tlačítka návod „Sdílet → Přidat na
plochu“ — web push na iPhonu funguje jen z webu na ploše (iOS 16.4+). Zakázané v systému = věta, kde je povolit.

## Technika

- Service worker `public/sw.js` jen na push (bez cache a bez `fetch`), veřejný v proxy (žádná data).
- Odběry jen se session Martina a ze stejného původu: `POST/DELETE /push/odber`, `POST /push/videt`
  (`src/lib/push/route.ts`); token projektu k nim nemá přístup a žádná cesta nepošle upozornění bez zápisu relace.
- Klíče: `KOKPIT_VAPID_PUBLIC` (jde do stránky), `KOKPIT_VAPID_PRIVATE` (jen server), volitelně `KOKPIT_VAPID_SUBJECT`
  (výchozí adresa Kokpitu) — na Vercelu jen Production. Bez nich se nic neposílá a Nastavení to řekne.
  Nové klíče = všechna zařízení musí upozornění zapnout znovu.
- Tabulky `push_subscriptions`, `push_throttle`, sloupec `projects.push` (`db/migrations/007_push.sql`).
- Testy: `test/unit/push.test.ts` (výběr, texty, brzda, podpora zařízení), `test/int/push.test.ts` (odběry, šifrované
  doručení na falešnou push službu, brzda, viditelnost, vypínač, 410; `KOKPIT_PUSH_ALLOW_LOCAL=1` povolí http na
  localhost jen v testech), `e2e/upozorneni.spec.ts` (přepínače, návod na iPhonu).

## Zvuk nové zprávy (20. 12. 2026, majitel: „ten zvuk mít v Kokpitu, kdykoliv mi přijde zpráva do jednoho z projektů“)

Hraje ho otevřená stránka (i na pozadí), ne push: zvuk systémového upozornění si web na iPhonu vybrat nemůže.

- **Kdy:** přibyla zpráva od agenta v kterémkoli nearchivovaném projektu — i ta, kterou má zrovna před sebou (`newest`
  z `unreadByProject`, dotaz po 15 s; na pozadí `/novinky` po 30 s). Když na zařízení dorazí push, `public/sw.js` to
  oknu řekne (`kokpit-push`) a to se zeptá hned. Co tu bylo při načtení stránky, nehraje; dvě záložky zahrají jednou
  (`localStorage` `kokpit-sound-played`). Pravidla: `src/lib/sound.ts`, přehrání: `src/components/app/sound.ts`.
- **Zapnout / vypnout:** tlačítko s reproduktorem (levý panel; na telefonu hlavička) a Nastavení. Volí si každé zařízení
  samo (`localStorage` `kokpit-sound`); bez volby hraje, jen když má majitel nahraný vlastní zvuk.
- **Když se čeká na něj** (20. 12. 2026, „nějaký speciální zvuk, pokud mi pošleš zprávu, na kterou musím reagovat“): otázka
  s `odpovedi`, nové otevřené rozhodnutí (`newestAsk`) nebo žádost o povolení hrají jiný zvuk — zvonek (výchozí),
  zaťukání, naléhavé pípnutí (`settings.ask_tone`), nebo druhý vlastní soubor (`settings.ask_sound*`, migrace `036`).
  Přijde-li zároveň i běžná zpráva, zahraje jen tenhle. Zpráva bez tlačítek, i když se ptá textem, se pozná jako běžná.
- **Pauza** (21. 12. 2026, „když přijdou dvě zprávy skoro ve stejnou chvíli, ozve se nepříjemný useknutý zvuk“): po
  zvuku další nejdřív za 4 s, a ne dřív, než ten první dohraje a uplyne vteřina (`SOUND_GAP_MS`); platí pro všechny
  záložky prohlížeče (`localStorage` `kokpit-sound-quiet`). Ukázka v Nastavení a zapnutí hrají vždy.
- **Čekání má přednost** (21. 12. 2026, na mobilu zazněly oba zvuky naráz): přijde-li v pauze po zvuku zprávy zvuk
  čekání, zvuk zprávy se zastaví (nebo vůbec nezačne) a hraje čekání; naopak nikdy (`soundTurn`). Zvuk, který čekal na
  probuzení stránky déle než 2,5 s (aplikace na pozadí), se zahodí (`SOUND_STALE_MS`): jinak by po návratu zazněl
  spolu s dalším.
- **Vlastní zvuk:** Nastavení → Zvuk zpráv (WAV, MP3, OGG ≤ 1 MB, typ podle obsahu), nebo `scripts/set-sound.ts`.
  `settings.sound*` (migrace `035`), podává ho `/media/zvuk` jen přihlášenému. Bez něj dva krátké tóny. Soubor se zvukem
  nikdy nepatří do repozitáře.
- Prohlížeč dovolí zvuk až po prvním klepnutí nebo klávese na stránce.

## Limit Claude vyčerpán / obnoven (4. 12. 2026, zakladatel: „poslat info, že jsme vyčerpali limit, a kdy se obnoví“)

- Hlídač (`kokpit.py watch`) měří spotřebu účtu každých 5 minut, **od 90 % každou minutu**; `say`, `done`, `upsert` a
  `claim` navíc pošlou čerstvé číslo, je-li poslední starší než minutu (bez tokenů Claude) — levý panel tak neukazuje
  93 %, když už je vyčerpáno.
- Když 5h nebo týdenní limit dojde na 100 %, hlídač pošle `POST /api/v1/limit {kind: "exhausted", window, resets_at}`;
  když spadne pod 100 % (nové okno), `{kind: "restored"}`. Sdílený stav `~/.kokpit/usage.state.json`: dva hlídače
  (dva projekty) ani restart uprostřed okna nepošlou totéž dvakrát; server navíc ukládá každou událost jednou
  (tabulka `limit_events`, migrace `015`).
- **Jedno okno = jedna událost, ať přijde čas obnovení jakkoli přesně** (10. 12. 2026: řádek „vyčerpán“ šestkrát za
  osm minut). Zdroje dávají tentýž okamžik různě — odpověď `/usage` s mikrosekundami, které se liší odpověď od odpovědi,
  stavový řádek zaokrouhleně. Hlídač proto čas obnovení posílá na celé minuty a za stejné okno má časy do deseti minut
  od sebe; server totéž (`reportLimit`): dokud má okno otevřené „vyčerpán“ (neobnovené a čas obnovení ještě nenastal,
  nebo se liší nejvýš o deset minut), další hlášení je opakování — neuloží se a neposílá push. Otevřené, jehož čas
  obnovení už minul bez „obnoven“ (hlídač neběžel), uzavře první hlášení dalšího okna. Dřív uložená opakování se při
  čtení slučují do jednoho řádku (`withoutRepeats`), nic se nemaže.
- **Zobrazení — globálně, ve Zprávách všech projektů**: tichý řádek mezi zprávami (ne bublina od Clauda): „Limit Claude
  vyčerpán (5 h) · obnoví se v 18:00“, po obnovení „… · už obnoven“ a druhý řádek „Limit Claude obnoven (5 h)“. Limit
  patří účtu, ne projektu, proto ve všech. Ukazatel spotřeby v levém panelu při 100 % píše „5 h · vyčerpáno · obnoví se
  v 18:00“.
- **Push** jen při vyčerpání, jednou, přes projekt, jehož hlídač to nahlásil (platí jeho vypínač upozornění a brzda
  2 minut). Obnovení push neposílá (stačí řádek). **90 %**: hlídač ho hlásí vždy, Kokpit ho ukáže a pošle jen se
  zapnutým „Limit Claude už na 90 %“ (Nastavení → Upozornění, výchozí vypnuto — žádný spam).
