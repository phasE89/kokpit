# Vzhled a uspořádání

## Koncept

Provozní tabule ve stylu letových proužků řízení letového provozu: husté řádky s pruhem naléhavosti na náběžné hraně,
tabulkové číslice u časů a čísel, tmavý „rám“ (levý panel) kolem klidné pracovní plochy. Kokpit má vlastní identitu
(indigo `oklch(0.5 0.165 268)`), projekty se poznají jen svou barvou jako malá značka — nikdy jako plocha.

Zásady (Stephen Few): nejdůležitější na první obrazovce; ukazovat výjimky — sytá barva jen pro to, co hoří; málo
rámečků; stejné věci vypadají stejně; přehled je odrazový můstek k podrobnostem.

## Logo (2. 12. 2026, zakladatel vybral variantu H)

Přístroj z palubní desky: mosazný lem, tmavý ciferník, krémové rysky, oranžová zóna a ručička. Podklady a zdroj kresby
mimo repo. `Logo` v `src/components/Icons.tsx`:
do 29 px zjednodušená kresba v plných barvách (lem, světlejší ciferník `#2a3a58`, aby na tmavém panelu nesplýval,
ručička) — levý panel 26 px, pruh telefonu 22 px; od 30 px plná kresba s přechody (přihlášení 34 px), jejichž `id`
dává `useId()`, takže dvě loga na stránce nesdílí jeden přechod. `public/icon.svg` (favicon) = malá kresba;
`apple-icon.png` (180), `icon-192.png`, `icon-512.png` = plná kresba na tmavém dřevě až do rohů (zaoblení dělá
telefon), přístroj má průměr 76 % (uvnitř bezpečné zóny maskable ikony 80 %). Manifest `background_color` = dřevo ikony.

## Barvy (tokeny v `src/app/globals.css`, světlý i tmavý režim)

- **červená** jen „spěchá“ a „po termínu“ (pruh, štítek slovem, počet na kartě/v panelu);
- **amber** „dnes“ a „důležité“ (pruh, štítek „dnes“), dlaždice v tónu „pozor“;
- **zelená** jen „Claude je u toho“, „Odesláno Claudovi“, dobrá změna čísla;
- **indigo** výběr a hlavní akce (jedna plná výplň na řádek);
- barva nikdy sama nenese význam — vždy i slovo (štítek, popisek).

Tmavý režim podle systému, přepínač jen v Nastavení → Vzhled (`localStorage`, jen volba vzhledu; z levého panelu zmizel
3. 12. 2026).

## Uspořádání

- **Počítač**: levý panel (Přehled s počtem čekajících, projekty se značkou (na jejím rohu jantarová tečka, když otázka čeká na odpověď) a tečkou stavu relace, Přidat
  projekt; dole spotřeba Claude, Nastavení, Odhlásit — „Spotřeba Claude“ níž). Projekt: hlavička + karty Teď · Zprávy · Úkoly · Plán · Návrhy · Čísla · Termíny ·
  Stav · Záznam (lepivé).
- **Telefon**: nahoře přepínač projektu (list „Kam“) — uvnitř projektu je to **pruh hlavičky projektu** (logo, název ▾,
  tečka relace, Obnovit; klepnutí kamkoli kromě tečky a Obnovit otevře „Kam“; lepivý, ≤ 64 px + výřez iPhonu), mimo projekt
  tmavá horní lišta (Přehled, Nastavení, Nový projekt) — dřív byla nad hlavičkou projektu i lišta se stejným jménem; uvnitř projektu dole lišta Teď · Zprávy · Úkoly · Čísla · Víc
  (Plán, Návrhy, Termíny, Stav, Záznam) — Zprávy hned za Teď, protože od počítače jsou jediným kanálem k relaci; Plán se
  mění zřídka — palcem dosažitelné. Cíle ≥ 44 px, bezpečná zóna iPhonu, žádné vodorovné posouvání.
- **Přehled**: věta „Čeká na tebe N věcí, M spěchá.“, jeden seznam podle naléhavosti napříč projekty (značka projektu
  u řádku), „Čeká na Clauda“ sbaleně, řádek na projekt (co čeká, relace, hlavní číslo s jiskrovým grafem a změnou za
  7 dní), 14 dní: pás dnů (hustota, barva projektu, červený kroužek = spěchá) a pod ním seznam po dnech.
- Adresy: `/`, `/p/<projekt>`, `/p/<projekt>/<karta>`, `/nastaveni`, `/novy-projekt` — přepínání přes `pushState`
  bez dotazu na server, Zpět/Vpřed fungují, odkaz s kartou jde poslat.

## Detail — jedna cesta k podrobnostem (kolo 2)

Klepnutí na cokoli (řádek, den v pásu 14 dní, den v mřížce termínů, dlaždici, kartu plánu, řádek záznamu, „Čeká na
Clauda“, „Souvisí“) **otevře detail té věci** — nikdy nepřeskočí jinam. Počítač: panel zprava, telefon: list zdola.
Detail je v adrese (`?d=<id>`, `?d=den-YYYY-MM-DD`, `?d=plan-<oblast>`): Zpět ho zavře (vnořený detail se vrátí
o úroveň), odkaz ho otevře, stránka pod ním se neposune. Nativní `<dialog>` (modální): fokus uvnitř, Esc, klepnutí
mimo a křížek zavřou, fokus se vrátí na řádek. „Otevřít v projektu X · Karta →“ je jediný odkaz, který přejde jinam,
a říká kam. Rozbalování „Víc“ v řádku zmizelo: dvě různé cesty k podrobnostem (rozbalit vs. panel) by stejné gesto
dělaly nepředvídatelné; rychlé akce (hlavní volba, zaškrtávátko) zůstaly v řádku.

Detail: ikona a slovo druhu, projekt s logem, oblast s vlajkou, stav (jen když něco říká), naléhavost slovem, velké
datum („st 2. 12. v 8:32 · za 5 dní“), akce (odpovědět, napsat jinak, vzít zpět, hotovo, upravit, smazat vlastní),
celý text po oddílech, strukturovaná data `body.detail` (velká čísla, sloupce po dnech se šrafovaným plánem, tabulka
sbalená), související položky a průběh (kdy vzniklo, odpověď, převzetí, hotovo — z auditu).

## Méně textu (kolo 2, zakladatel)

Řádek: ikona druhu, název, (logo projektu jen v seznamech napříč projekty, vlajka oblasti), datum jednou (do týdne
relativně „za 3 dny“, jinak „st 2. 12.“; „dnes“ a „po termínu“ říká štítek nebo nadpis skupiny), u rozhodnutí věta
`dopad`. Žádné řetězy popisků. Stav relace = tečka (zelená / šedá), slova v tooltipu (najetí, fokus, klepnutí); viditelně
jen výjimka „Claude neběží · čeká N“. Hlavička projektu jen logo + název + tečka; popis projektu jen v Nastavení.
Karta Teď bez řádku čísel. Přidání úkolu = jedno pole a Enter (komu = podle karty, ostatní v detailu úkolu).
Počet slov v `<main>` (telefon, ukázková data): Přehled 353 → 236, Teď 184 → 134, Úkoly 253 → 126, Plán 102 → 89,
Čísla 138 → 125, Stav 139 → 77, Záznam 88 → 73, Nastavení 46 → 30; Termíny 134 → 140 (přibyla mřížka 5 týdnů — čísla dnů).

## Vizualizace (kolo 2) — co zůstalo a co ne

- Ikona druhu u každého řádku (rozhodnutí = kosočtverec s otazníkem, krok pro tebe, odpověď ke schválení, úkol,
  termín) — druhy se dřív lišily jen tlačítkem nebo zaškrtávátkem.
- Přehled: projekty jako karty (logo, počet čekajících — červený, když něco spěchá —, tečka relace, hlavní číslo se
  změnou za 7 dní a jiskrou); pás 14 dní s tečkami v barvě projektu, „+N“, dnešek a víkendy; den = detail dne; pod
  pásem nejbližších 5 věcí (místo dřívějšího dlouhého seznamu po dnech).
- Plán: všechny oblasti vedle sebe (na telefonu 2 × 2): vlajka, stav jedním slovem, segmentovaný pruh hotovo / zbývá,
  další krok s datem na ose 60 dní, klíčové číslo oblasti s jiskrou.
- Čísla: k čáře vývoje sloupce denních přírůstků s 7denním průměrem (kumulativní čára neukáže zrychlení), podíl oblastí
  jako jeden segmentovaný pruh, v tabulce jiskra 30 dní u každé oblasti. KPI jen změna za 7 dní (30 dní v tooltipu).
  Od kola 5 je tohle pohled **Celkem**; výchozí je **Za den** (níž).

## Čísla — Za den (kolo 5, zakladatel: „chybí mi denní přírůstky“)

- Přepínač **Za den · Celkem** a rozsah **14 dní · 6 týdnů · Vše** v jednom řádku. Za den jen u čísel s `cumulative`;
  projekt bez nich ukáže rovnou Celkem.
- Dlaždice na číslo v pořadí `sort`, skupiny podle `grp` (název skupiny jen když jsou aspoň dvě). Telefon jeden sloupec,
  od 720 px dva; sloupce grafů v řadě zarovnané dolů.
- Dlaždice: název, celkem v rohu (malé), velké **„+N dnes“**, vpravo „včera +N“ a šipka posledních 7 celých dní (do
  včerejška — rozdělaný dnešek by ráno vždycky vypadal jako pokles) proti 7 předtím: procento, bez základu rozdíl; barva
  podle `good`; obě sumy v tooltipu.
- Oblasti jako čipy s vlajkou a dnešním přírůstkem; čip přepne celou dlaždici na oblast (klepnutí znovu nebo „Vše“ zpět).
- Graf: sloupce po dnech, dnešek amber (barva „dnes“ v celém Kokpitu), víkendy jemný pás, jedna linka s hodnotou na vrcholu
  stupnice, na ose jen první a poslední den. Najetí / klepnutí / šipky: den, skutečný rozdíl (i záporný — sloupec je 0)
  a rozpad po oblastech. Na dotyku popisek zůstane, dokud se neklepne jinam. U delšího rozsahu sloupce jen zúží.
- Úkoly a Termíny: skupiny Po termínu / Dnes / Tento týden / Později / Bez termínu (nadpisy jen když je skupin víc);
  Termíny navíc mřížka 5 týdnů od tohoto pondělí s tečkami (červená = po termínu).
- Stav: ikona skupiny, ukazatel u „X z Y“, malé sloupečky posledních ~10 dní ze `body.detail.serie` přímo na dlaždici,
  tón jen u výjimek.
- Záznam: osa po dnech s ikonou druhu (hotové rozhodnutí zeleně).
- Miniatura obrázku rozhodnutí ve sbaleném řádku (WebP ze serveru).
- **Zavrženo:** kalendářová mřížka u Úkolů (většina úkolů termín nemá — mřížka by byla prázdná a skupiny stačí);
  dvě měsíční mřížky u Termínů (zabraly na telefonu celou obrazovku — nahradila je jedna mřížka 5 týdnů); 30denní
  změna u KPI na očích (dvě čísla vedle sebe zdvojovala čtení); osa dnů jako svislá časová čára v Přehledu (pás + 5
  nejbližších je kratší); koláče a „gauge“ nikde.

## Řádek (proužek)

Stejná kostra pro rozhodnutí, úkol i termín: pruh naléhavosti, případně zaškrtávátko, název (nejvýš 2 řádky) se štítkem
slovem, jedna věta pod ním (projekt · oblast · termín · dopad), hlavní akce v řádku, „Víc“ rozbalí podrobnosti na místě.
Pruh je vědomá výjimka z pravidla „žádný barevný levý okraj“ (Impeccable craft-floor): zadání ho výslovně chce a nese
informaci (naléhavost), ne dekoraci.

## Grafy (metoda skillu `dataviz`)

- Dlaždice KPI: popisek, hodnota (proporcionální číslice), změna za 7 a 30 dní (barva podle `good`), jiskrový graf
  30 dní v utlumené barvě s tečkou současnosti.
- Hlavní graf: čára 2 px, mřížka 1 px plná, osa od nuly, jedna osa Y, přímé popisky konců (u úzkého displeje kódy
  oblastí; kolidující se vynechají), legenda pro ≥ 2 řady, záměrný kříž s jedním popiskem pro všechny řady, šipky
  klávesnice, období 30/90/vše v jednom řádku nad grafem, „Celkem / Po oblastech“.
- Barvy řad: referenční kategorická paleta dataviz, pevné pořadí podle oblastí projektu (barva sleduje oblast).
  Validátor: světlý režim PASS + WARN kontrastu u aqua/žluté → přímé popisky a tabulka (ulevení podle pravidla);
  tmavý režim vše PASS.
- Tabulka po oblastech = tabulkový dvojník grafu (tabulkové číslice, nuly šedě).

## Písmo

Geist (variabilní, self-hosted z balíčku `geist`), jedna rodina: produktové UI s hustými čísly, kvalitní tabulkové
číslice, česká diakritika kreslená. Pevná škála 12 · 13,5 · 15 · 17 · 21/26 · 28 px.

## Co ze skillu zakladatele (`profi_web/web-builder`)

Použito: `taste.md` (směr; pro admin/app obrazovku podle pravidla skillu režim Impeccable *Operate* místo marketingových
pravidel Taste), `craft.md` (koncept z materiálu, škála, barvy v OKLCH s rampami, hustota, zákaz vycpávek a eyebrow),
`czech.md` (nedělitelné mezery u předložek, čísel a dat, „“ uvozovky, `lang="cs"`), `review.md` (tři průchody nad
snímky obou šířek a režimů), Impeccable `mode-operate.md`, `operate.md`, `craft-floor.md` (stavy, fokus, prohlížečové
plochy, zákazy), `typeset.md`. Vynecháno: landing-page (nabídka, konverze, CTA), generování komp a obrázků.

## Návrhy (kolo 3)

- Karta **Návrhy** v projektu (počítač mezi Plánem a Čísly; telefon pod „Víc“ — lišta má pět míst a návrhy jsou zásobník,
  ne každodenní práce). Načtou se až s kartou.
- Nahoře **pruh stavů a jeden řádek ovládání** (2. 12. 2026, zakladatel: „není těch filtrů moc?“). Pruh je souhrn,
  legenda i filtr: segmenty jsou tlačítka (`aria-pressed`, popisek „Návrh · 9“, cíl 44 px, kreslených 30 px) s ikonou
  stavu (jako v rohu karty) a počtem, název jen kde se vejde (`@container`), jinak v tooltipu; klepnutí = jen ten stav,
  znovu = vše; stavy s nulou se nekreslí. Pod ním skupina jako jeden nativní `<select>` („Skupina Vše · 14 ▾“, počet
  u každé) a **Projít**. Samostatná legenda a řada čipů skupin zmizely (na telefonu zabíraly půl obrazovky — první návrh
  byl na 412 px, teď na 182 px).
- **Výchozí skupina** = ta, kde nejvíc návrhů čeká na verdikt: otevřený návrh s vlastními popisky tlačítek (`body.volby`,
  např. Nasadit / Upravit / Zahodit — `reviewGroup()`); není-li žádná, „Vše“. Určí se jednou při otevření karty (po
  odpovědi neskočí pod rukou jinam). Ve skupině s čekajícími je Projít plné (hlavní akce).
- Filtr je v adrese: `?skupina=<název>` (`vse` = všechny skupiny) a `?stav=hotovo|dela-se|udelat|navrh|pozdeji|nedelat`;
  mění se `replaceState` (Zpět nevrací filtry). Adresa detailu (`?d=`) nebo Projít bez filtru mřížku pod sebou nemění.
  Odkazy relace `?skupina=…` a `?projit=<klíč>&skupina=<grp>` fungují dál.
- **Karty** seřazené podle skóre: náhled obrázku, název, věta přínosu (na telefonu jen název — dvě karty vedle sebe),
  skóre jako kroužek s číslem (oblouk = skóre z 10, 9–10 akcentem), pracnost malým štítkem, stav ikonou v rohu obrázku.
  Hotové a Nedělat jsou ve výchozím stavu sbalené pod mřížkou.
- **Přínos × pracnost** (skóre svisle, S/M/L vodorovně, „sladké místo“ 8–10 × S zvýrazněné) jen od 720 px: na telefonu
  by tři sloupce měly ~110 px a názvy by byly useknuté na dvě slova — nečitelné, takže se přepínač neukáže.
- **Detail**: velký obrázek (klepnutí = celá obrazovka, na telefonu běžné roztažení prsty, na počítači klik = 2×,
  šipky mezi obrázky), skóre + přínos + pracnost, tři tlačítka Udělat / Později / Nedělat (+ poznámka), řada čísel,
  metrika „dnes → cíl“ (u procent i s ukazatelem a značkou cíle), oddíly jako rozbalovací části (první otevřený),
  poznámka ke stavu a výsledek.
- **Obrázky v detailu** jsou vodorovný pás (posun s přichycením, jeden obrázek a kraj dalšího, tečky a „1 / 4“, na
  počítači šipky), výška nejvýš 45 % okna, obrázek celý (`contain`, zarovnaný nahoru), vždy plná velikost — tlačítka
  Udělat / Později / Nedělat jsou na telefonu vidět bez posouvání.
- **Projít** (tlačítko na kartě Návrhy, „Projít odsud“ v detailu; adresa `?projit=<klíč>`, Zpět zavře): celá obrazovka,
  jeden návrh, jako „stories“ — nahoře segmenty obrázků návrhu a „3 / 25“, svajp / šipky / okraje obrazovky = další
  obrázek, po posledním další návrh; dole název, skóre, pracnost, věta přínosu a tři volby (klávesy 1/2/3); po volbě
  „Uloženo: Udělat · Zpět“ a za chvíli další návrh. Název nebo „i“ vysune podrobnosti. Dvojklep přiblíží (pak prst
  obrázek posouvá), roztažení prsty funguje taky; svajp dolů, × nebo Esc zavře. Pořadí se zmrazí při otevření
  (návrh, kterému dáš Nedělat, nezmizí pod prstem). Další dva obrázky se načítají dopředu.
- **Karta s víc obrázky**: tečky dole na obrázku; myší se další obrázky ukazují podle polohy kurzoru, prstem vodorovným
  tahem po obrázku (`touch-action: pan-y` — svislé posouvání zůstává prohlížeči, klepnutí dál otevře detail).
- Zamítnuto: ikony skóre jako hvězdičky (čtou se jako hodnocení, ne priorita); barevné karty podle stavu (šest barev
  plochy = šum; stav nese pruh nahoře a ikona); matice na telefonu (viz výš); vlastní zoom gesty v JavaScriptu (prohlížeč
  to umí sám a lépe).

## Události na ose a rytmus (kolo 3b)

- Sloupce po dnech (`detail.serie`) mohou nést `popis`: svislý popisek nad sloupcem (zkrácený tak, aby se vešel nad
  graf), pod grafem řádek s dnem, hodnotou a celým popisem — mění se najetím, klepnutím nebo šipkami na grafu.
  Popisky dat na ose nejsou blíž než tři sloupce (řídké dny stojí vedle sebe).
- `detail.pasma` přidá nad graf pás týdnů: čtvereček na týden, tečky = události (prázdná tečka = plán), červený obrys =
  víc než `max` za týden, čárkovaná žlutá = úsek bez události delší než `min` týdnů. Nad 20 týdnů místo teček sytost
  barvy. Klepnutí na týden vypíše jeho události. Zamítnuto: počítání „v pořádku / ne“ proti cíli — stačí obraz rytmu.

## Zprávy (kolo 4)

- Bubliny jako v běžném chatu: Claude vlevo (karta s rámečkem), Martin vpravo (akcent), dny jako oddělovač, čas malý
  pod bublinou. Pod Martinovou zprávou „odesláno · čeká na Clauda“ (relace neběží: „odesláno · Claude teď neběží“),
  jakmile ji relace převezme, sedne na spodní hranu bubliny (ke středu) čip 👍 jako reakce v chatu — hned po přečtení (dokud čerstvá zpráva čeká, ptá se seznam každé 3 s místo 20 s, nejdéle
  90 s; do 12. 12. 2026 palec čekal 45 s a majitel minutu neviděl nic); odpoví-li Claude do 45 s od přečtení, palec zase
  zmizí — odpověď je sama potvrzením — „Claude přečetl
  12:51“ pro čtečku a při najetí, při příchodu naživo malé „pop“ (ne při omezeném pohybu), nic pod ním neposune. Obrázky jako miniatury (klepnutí = celá
  obrazovka jako u návrhů), odkaz, „↗ položka“ otevře detail související položky. Rychlé odpovědi jako čipy přímo
  v bublině otázky, dokud na ni Martin neodpoví („Otázka, která čeká“ níž; do 15. 12. 2026 jen pod Claudovou poslední
  zprávou). Pole na psaní pod zprávami (na počítači Enter odešle, Shift+Enter nový řádek).
- Nepřečtené: číslo na kartě Zprávy, bublinka s číslem u projektu v levém panelu, v přepínači a na kartě projektu
  v Přehledu; nahoře v Přehledu jeden řádek „Nová zpráva od Clauda · Projekt ›“, nikdy text zprávy.
- Zamítnuto: plovoucí pole přilepené k liště (na telefonu by s klávesnicí a spodní lištou ubíralo místo zprávám),
  živé spojení (WebSocket) — dotaz po 20 s jen při otevřené kartě stačí a nic nestojí, když je karta zavřená.

### Otázka, která čeká (15. 12. 2026, zakladatel: „stává se mi, že přehlédnu, že po mě něco chceš“)

- **Otázka** = Claudova zpráva s rychlými odpověďmi (`odpovedi`). Čeká na Martina, dokud na ni neodpoví — ať po ní
  přijde zpráv kolik chce (dřív se čipy kreslily jen pod poslední zprávou vlákna: jedna další zpráva relace a otázka
  byla obyčejná bublina mezi ostatními). Stav drží server (`items.answered_at`, migrace 031), takže platí na všech
  zařízeních; stránka se ho dozví s každým dotazem na nové zprávy (`asks`).
- **Bublina otázky** (`.msg.ask`): podklad a rámeček v barvě „čeká na tebe“ (`--amber-soft`, `--amber` — stejná barva
  jako jinde v Kokpitu), nahoře štítek s ikonou „Čeká na tvou odpověď“ (`.msg-ask-tag`, `--amber-text`), dole pod
  linkou čipy odpovědí a jako poslední tichý čip **„Jinak…“** (čárkovaný, bez výplně). Noční stůl: žlutý lístek na
  stránce, odpovědi mosazné štítky, „Jinak…“ psané inkoustem s tečkovaným podtržením; Tabulka: buňka s výplní
  zvýraznění a silným okrajem. Text na podkladu drží kontrast ≥ 4,5 : 1 ve všech vzhledech.
- **Co otázku zavře** (zakladatel 15. 12. 2026 večer: „má u té zprávy viset, dokud agent nevyhodnotí, že jsem mu
  odpověděl, ať už zprávou, nebo tlačítkem“):
  1. klepnutí na rychlou odpověď (pošle se jako odpověď na ni);
  2. vlastní zpráva poslaná jako odpověď na ni — „Odpovědět“ u bubliny, nebo čip **„Jinak…“**, který jen zamíří pole
     na tu otázku (fokus, lišta „Odpověď na: …“). Otázka čeká dál, dokud se ta odpověď neodešle; zrušená lišta =
     pořád čeká. (Pár hodin „Jinak…“ zavíralo otázku už klepnutím — tedy i bez odpovědi.)
  3. **relace, která se ptala**, jakmile vyhodnotí, že na otázku zareagoval vlastní zprávou bez vazby na ni
     (`POST /api/v1/messages/{id}/answered`, klient `kokpit.py answered <id>`; migrace 032). Stránka se to dozví
     s dalším dotazem na nové zprávy (`asks`) a bublina zešedne v obyčejnou. Jde to až poté, co od otázky něco
     napsal — relace otázku nevezme zpět bez jeho slova. Reakce je víc než výběr tlačítka: odpověď po svém,
     „nejdřív tohle změň“, „teď ne“. Relace, která by jeho slovo potřebovala později znovu, se zeptá novou otázkou
     a starou zavře (zakladatel téhož večera nad otázkou, na kterou reagoval přáním změn a relace ji nechala čekat:
     „pořád to tam visí“). Relaci to připomíná hlídač u každé jeho zprávy a klient po každém `say` (`docs/api.md`).
  Další zprávy relace ji nezavřou.
- **Co ji nezavře: zpráva napsaná do pole bez vybrané otázky**, ani když je otázka poslední zprávou vlákna. Pár hodin
  (15. 12. 2026) se taková zpráva posílala jako odpověď na otázku nad polem; zakladatel téhož dne: „když to ignoruju
  a nezodpovím, tak se otázka změní na normální zprávu — chci, aby mě to otravovalo, dokud neodpovím“. V datech to
  bylo vidět: otázku zavřel text o něčem jiném, jednou odeslaný 8 vteřin po jejím příchodu (psal ho dřív, než přišla).
  Stránka proto nikdy sama nerozhoduje, že zpráva je odpověď: buď to řekne on (bod 1 a 2), nebo relace (bod 3).
- **Upozornění při skrolování**: čeká-li otázka a žádná z čekajících není na obrazovce (mezi horními lištami a polem,
  aspoň 28 px z ní), svítí nad polem jantarová pilulka „↑ Čeká na tebe otázka“ / „Čekají na tebe 3 otázky“ (`.msgs-ask`,
  vedle „↓ Nová zpráva“; šipka ukazuje směr k nejbližší). Klepnutí posune nejbližší doprostřed obrazovky a krátce ji
  orámuje (`.msg.flash`); starší než načtená stránka = donačtou se starší. Je-li některá čekající vidět, pilulka
  zmizí — její bublina mluví sama.
- **Tečka u projektu** (majitel 17. 12. 2026: „v menu vlevo je vidět upozornění na nové zprávy, ale nevidím
  upozornění na zprávy, co čekají na moji odpověď… nechci, aby tam byla dvě čísla“; ze dvou návrhů — žlutý odznak
  s otazníkem a jedním číslem, nebo tečka — vybral tečku): dokud v projektu čeká otázka, má **značka projektu na rohu
  jantarovou tečku** (`.proj-mark > .proj-ask`, prsten v barvě podkladu, bez čísla). Nejdřív byla na rohu bublinky
  zpráv; týž den ji majitel nechal přesunout na značku, místo čísla, které tam stálo („tyhle čísla v kolečkách odstraň,
  upozornění na Teď nepotřebujeme. Místo toho tam dej ty oranžový kolečka, ať nejsou u těch zpráv“). Bublinka zpráv
  tak znamená zase jen nepřečtené (a červená = čeká povolení). Tečka je v levém panelu (i sbaleném) a v menu na
  telefonu, na značce karty projektu v Přehledu (`.pcard-mark`) a za názvem listu v přepínači Tabulky (`.xl-ask`);
  slovy ji říká řádek projektu („1 zpráva čeká na tvoji odpověď“, `asksLabel`). Počet nese stránka
  (`project.waitingAsks`) a 15s dotaz (`workSettingsAction` → `asks`, jen projekty s otázkou); otevřená karta Zprávy
  ho stavu hlásí sama (`noteAsks`), takže tečka zmizí hned s poslední zodpovězenou otázkou, ne až s dalším dotazem.
  Přečtení zpráv tečku nezhasne — zhasne ji jen odpověď.
- Vlákno v detailu položky otázky neznačí (stejná zpráva je značená ve Zprávách).

### Zpráva v projektu, ze kterého odešel (15. 12. 2026, zakladatel: „neupozorní mě to na novou zprávu v předchozím — jako by se ty nové zprávy hned přečetly“)

Tři příčiny, tři opravy:

- **Počty nepřečtených chodily jen s daty stránky** — jednou za 2 minuty, a vůbec ne, dokud má fokus textové pole.
  Kdo se do projektu vrátil dřív, našel zprávu bez bubliny i bez čáry „Nové“. Teď je nese 15s dotaz, kterým se stránka
  ptá na nastavení práce a průběh (`workSettingsAction` → `unread`, `unreadAt` = čas databáze): bublina u projektu,
  číslo na kartě i v titulku okna se objeví do pár vteřin. Platí novější z obou zdrojů (data stránky / dotaz);
  „přečteno tady“ drží přesně do příchodu novějšího počtu a počet vyžádaný před přečtením se nebere.
- **Karta Zprávy se při přechodu mezi projekty nevytvářela znovu** (stejné místo ve stromu, směrování přes
  `pushState`): na okamžik ukázala zprávy předchozího projektu a nesla si jeho „kolik bylo nepřečtených při
  otevření“ — nové zprávy se pak označily za přečtené hned a bez čáry. Teď má každý projekt kartu vlastní (`key`),
  první stránka zpráv nese `unread` (server je spočítá s tím samým seznamem), takže čára „Nové“ stojí, i když
  bublina ještě nestihla přijít, a odpověď dotazu, která dorazí po opuštění karty, nic neukáže ani neoznačí.
- **„Přečteno“ znamenalo „teď“ na serveru.** Volání ale může dorazit pozdě (požadavky stránky jdou za sebou, pomalá
  síť) a zpráva, která mezitím přišla, se spolkla, aniž byla na obrazovce. Stránka teď posílá id nejnovější zprávy,
  kterou ukázala (`messagesReadAction(projekt, id)`), a `messages_seen_at` se posune jen k ní a nikdy zpět.

Vedlejší účinek: číslo na kartě Zprávy teď přijde i tomu, kdo ve Zprávách čte starší zprávy. V úzkém okně s mnoha
kartami zalomí řadu karet na dva řádky (to dělalo vždy, jen později); čtená zpráva na obrazovce zůstane na místě
(`e2e/posun.spec.ts` měří ji, ne `scrollY`).

### Odpověď na konkrétní zprávu (8. 12. 2026, zakladatel: „nenápadné tlačítko odpovědět jako v Messengeru“)

- **Tlačítko** (šipka zpět, `IconReplyTo`) stojí vedle bubliny ve volném okraji — u Claudovy vpravo, u vlastní vlevo,
  svisle uprostřed; je umístěné absolutně, takže jeho objevení nic neposune (`.msg-list.can-reply .msg` má
  `max-width: min(560px, 88%, 100% − 44px)`, ať se do okraje vejde). **Počítač** (`hover: hover` a `pointer: fine`):
  neviditelné, objeví se při najetí na zprávu a při fokusu z klávesnice (Tab na něj vždy dojde, `aria-label`
  „Odpovědět“, popsané textem bubliny). **Telefon**: je tam pořád, ale bledé (průhlednost 0,62, bez kroužku; v Klubovně
  tmavý kroužek na dřevě), cíl 40 × 40 px. Navíc **potažení bubliny ke středu** (Claudovy doprava, vlastní doleva)
  o 56 px vybere zprávu k odpovědi — jako Messenger / WhatsApp; bublina jde za prstem nejvýš 72 px a vrátí se. Počítá
  jen jasně vodorovný tah dotykem (`touch-action: pan-y`, svislý začátek tah zahodí, nic nezačne do 24 px od okraje
  obrazovky — tam je systémové „zpět“), myš ani pero netáhnou, a tah, který vybral, už neklikne na obrázek pod prstem.
  Dlouhé podržení záměrně ne: na telefonu patří výběru a kopírování textu. Bledé tlačítko je hlavní cesta (najde se
  samo, funguje se čtečkou obrazovky), tah je zkratka.
- **Lišta nad polem**: „Odpověď na: Claude / Ty“ a pod tím úryvek, vlevo pruh v barvě akcentu, ✕ (40 px) ji zruší, Esc
  v poli taky (a v detailu položky přitom detail nezavře). Výběr zprávy dá fokus poli (na telefonu vyjede
  klávesnice). Cíl odpovědi se drží jako koncept (`useReplyTo`, `localStorage` `kokpit-odpoved:<projekt>:<pole>[:<položka>]`):
  přežije obnovení stránky i přemontování, po odeslání zmizí. Pole má `aria-describedby` na text lišty.
- **Citace v bublině**: malý tichý blok nahoře v bublině (12,5 px, jméno tučně, úryvek na jeden řádek, dlouhé slovo
  či adresa končí „…“), v Claudově bublině na `--surface-2` s pruhem akcentu, ve vlastní bublině pruh a text barvou
  `--accent-ink` na ztmaveném (světlý režim) / zesvětleném (tmavý režim, Klubovna) podkladu — tón *proti* barvě textu,
  jinak kontrast padal pod 4,5 : 1 (změřeno: nejhůř 7,7 : 1). Klepnutí na citaci posune na původní zprávu doprostřed
  obrazovky a krátce ji orámuje (`.msg.flash`, jako skok z průběhu práce); starší než načtená stránka = Zprávy
  donačtou starší (nejvýš 10 × 50), ve vlákně položky se nestane nic. Zmizelá zpráva = kurzívou „Původní zpráva už
  není k dispozici.“ (nejde kliknout).
- **Rychlá odpověď** (čip v bublině otázky) se pošle jako odpověď na tu zprávu sama.
- Vlákno v detailu položky má totéž (stejné komponenty `MessageList` / `Composer`, vlastní cíl odpovědi pro vlákno).
- E2E `zpravy.spec.ts` (počítač: najetí → odpovědět → lišta → odeslat → citace → skok; telefon: bledé tlačítko a tah;
  Esc / ✕; obnovení; rychlá odpověď; starší než načtená stránka), `vlakno.spec.ts` (odpověď ve vlákně, Esc nezavře detail).

## Klubovna — druhý vzhled (2. 12. 2026, zakladatel: „nechceme mít kokpit v tomhle stylu?“)

Přepínatelný styl vedle výchozího **Klasického**: Nastavení → Vzhled → „Klasický · Klubovna“ (jen tam — řádek
„Styl: …“ v levém panelu zakladatel 2. 12. 2026 zrušil). Volba platí pro zařízení (cookie `kokpit-look`, rok); server ji čte v `layout.tsx`
(`<html data-look="klubovna">`) i ve stránce (`App look`), takže první vykreslení je už správné, bez probliknutí.
Přepnutí přepíše cookie a `data-look` hned, bez dotazu na server. Světlý/tmavý režim patří jen Klasickému — Klubovna
má jednu pevnou paletu, proto se v ní přepínač světlý/tmavý neukazuje.

Inspirace atmosférou klubové obrazovky fotbalového manažeru, ne kopie: žádná převzatá loga, grafika, písma ani
rozvržení, žádné obrázky — dřevo, papír a šum jsou jen CSS (gradienty a SVG `feTurbulence` jako data URI).

- **Stůl**: tmavé dřevo (svislá kresba ze dvou šumů roztažená na celou výšku, spáry prken, vinětace) na jedné pevné
  vrstvě `body::before` — maluje se jednou, při rolování se nepřekresluje.
- **Panely** (`.kp`, `Panel` v `Desk.tsx`): tmavě břidlicová plocha se stínem na stole, nadpis velkými písmeny v pruhu,
  vpravo v pruhu hlavní údaj (počet, „5 spěchá“, datum, „+2“).
- **Hlavička projektu** v barvě projektu (`color`) s linkou v druhé barvě (`color2`, např. tmavá zelená + oranžová),
  logo na bílé destičce, název velkými písmeny; barvu textu volí `inkOn()` podle kontrastu.
- **Papír**: tytéž komponenty, jen s tokeny přepsanými na prvku (`--surface`, `--ink`, `--mut`… → krémový papír
  s tmavě hnědým inkoustem) — karty návrhů (sběratelské kartičky s rámečkem), karty plánu, Claudovy bubliny ve Zprávách.

**Teď jako stůl** (jen v Klubovně; Klasický má Teď beze změny): první a největší panel je „Čeká na tebe“ (stejný seznam
řádků), kolem něj předměty — každý otevře to, co zastupuje:

| předmět | co ukazuje | proč |
|---|---|---|
| **vstupenka** (Příští termín) | nejbližší datovaná věc od dneška (termín přednostně), útržek s dnem, časem a „dnes / zítra / za 3 dny“; pod ní 4 řádky dalších jako rozpis zápasů | datum je to, co se z termínu čte první — útržek ho dá velké a stranou |
| **hromádka kartiček** (K rozhodnutí) | otevřená rozhodnutí; pod horní kartou jedna kreslená karta za každé další (nejvýš 5), velké číslo vedle | výška hromádky = kolik toho čeká, bez čtení |
| **výstřižek** (Od Clauda) | poslední Claudova zpráva: titulek = první věta, pod ním začátek, razítko „nové“ | zprávy od Clauda jsou novinky; titulek dá smysl za vteřinu |
| **tabule** (Čísla dnes) | až 4 čísla: „+N dnes“ velkými číslicemi, celkem a šipka 7 dní | čísla se čtou jako výsledková tabule — jedno velké, zbytek malý |
| **kartičky zemí** (Země) | vlajka, stav slovem, pruh hotovo/zbývá, datum milníku; zlatý rámeček = naostro, stříbrný = zatím ne | stav všech zemí naráz tvarem a barvou rámečku |

Přehled (`/?vyber=1`) v Klubovně: věta nahoře zůstává, pod ní panel „Všechny projekty“ (seznam), vstupenka a hromádka
napříč projekty, projekty a pás 14 dní jako panely.

Uspořádání: **počítač** 2 sloupce (seznam + čísla a země vlevo, vstupenka, hromádka, výstřižek vpravo), od 1700 px tři;
to hlavní bez rolování. **Telefon** jeden sloupec v pořadí důležitosti: „Čeká na tebe“ rozbalené nahoře, ostatní panely
složené do pruhu, který i složený říká hlavní údaj (datum, počet, +N); klepnutí rozbalí, zařízení si to pamatuje
(`localStorage` `kokpit-klubovna-otevrene`). Pruh ≥ 48 px, žádné vodorovné posouvání.

Výstřižek se jako jediný načítá zvlášť (`messagesAction`, jen v Klubovně na Teď) — zprávy nejsou v prvním načtení.
Nic neoznačí za přečtené.

**Vědomě nepřeneseno z předlohy:** sestava hráčů na hřišti a tabulka ligy (Kokpit žádné takové údaje nemá — vymyšlená
mřížka by byla šum), fotky a dresy (žádné cizí ani generované obrázky, rychlost), ozdobné písmo (jen titulek výstřižku je
patkový, Georgia ze systému; delší text vždy Geist), modrá horní lišta s menu (navigace zůstává Kokpitu: levý panel
a spodní lišta), cedule s legendami a sběratelské trofeje (k ničemu by se nevázaly), pohyb a animace (jen jemné
nadzvednutí předmětu při najetí; `prefers-reduced-motion` platí jako všude).

Kontrast: text na panelech i na dřevě ≥ 4,5 : 1 (inkoust 0,965 / popisky 0,76 L na ploše ~0,22 L; na papíře inkoust
0,24 L a popisky 0,47 L na 0,96 L). E2E: `e2e/vzhled.spec.ts` (přepnutí, cookie, vykreslení serverem, předměty otevírají
detail, složené panely na telefonu) a celá sada znovu s `E2E_LOOK=klubovna npm run e2e`.

## Nová verze bez zavírání aplikace (2. 12. 2026)

Web přidaný na plochu telefonu běží dny bez zavření, takže po nasazení ukazoval starou verzi. Sestavení má identitu
(`process.env.KOKPIT_BUILD` z `next.config.ts`: krátký otisk `VERCEL_DEPLOYMENT_ID`, lokálně git commitu, jinak „dev“ =
nic se nehlídá), zapečenou do stránky i do `/verze` (statický soubor za přihlášením, tělo jen `{"build": "…"}`).
Stránka se ptá při odchodu na pozadí, při návratu (nejvýš jednou za 15 s), s dvouminutovým obnovením dat, jednou po
načtení a při „Obnovit“. Rozhodnutí je čistá funkce `versionVerdict()` (`src/lib/version.ts`, testy `test/unit/version.test.ts`):

- **na pozadí / po návratu a nic se nepíše** → stránka se rovnou znovu načte;
- **píše se** (fokus v textovém poli), **je otevřené okno** (`dialog[open]`) **nebo je na obrazovce rozepsaný koncept**
  (`useDraft` s textem) → nenápadný proužek „Je tu nová verze · Načíst“, načte se až po klepnutí; koncepty jsou
  v `localStorage`, takže se po načtení vrátí;
- během prohlížení (dvouminutový krok, první načtení) → jen proužek, nic se nenačte pod rukou;
- **něco by se načtením ztratilo** (prvek s `data-unsaved`: obrázky přiložené ke zprávě, formulář projektu, token ukázaný
  jednou; nebo právě běží zápis) → jen proužek, i po „Obnovit“. Kdo přidá stav, který žije jen v paměti, dá mu `data-unsaved`;
- **Obnovit** při rozdílu → celé načtení (jinak jen data jako dřív);
- dokud je nasazené jiné sestavení, stránka si **neobnovuje data** (`router.refresh()`): Next na neshodu sestavení odpoví
  tvrdým přesměrováním a načetl by stránku i pod rukou;
- **bez smyčky**: před načtením se do `sessionStorage` zapíše, pro kterou verzi; když je stránka po načtení pořád
  stará, ukáže už jen proužek. Bez `sessionStorage` se samo nenačítá nikdy.

E2E `e2e/verze.spec.ts` podvrhne `/verze` v prohlížeči (`page.route`) a viditelnost stránky.

## Karty po projektech a karta Jira (2. 12. 2026, zakladatel přes relaci jiného projektu)

- Projekt si volí karty (Nastavení → Upravit projekt → Karty projektu; zaškrtávátka, Teď vždy, ukládá se hned na
  server — `projects.tabs`). Bez volby: všechny kromě Jiry, Jira jen s otevřenými tickety. Skrytá karta zmizí z horní
  lišty i ze spodní lišty / „Víc“; její adresa se přepíše na Teď. Spodní lišta: Teď + další tři podle pořadí Zprávy,
  Úkoly, Jira, Čísla, Termíny… (`barTabs`), zbytek pod „Víc“; když nic nezbývá, „Víc“ zmizí.
- **Jira**: skupiny Rozdělané · V review · Moje k udělání · Volné (Selected for Development), každá sbalitelná
  s počtem (na počítači od 1100 px dvě vedle sebe). Řádek: tečka priority (Highest červená, High amber, Medium šedá,
  nižší světlá), klíč, název, priorita slovem, vpravo šipka do Jiry (nová karta). Klepnutí = detail (stav, priorita,
  „Otevřít v Jiře“, „Pull request“, poznámka, kdy se změnil). Do Teď ticket nepatří, leda s prioritou 2.

## Karta Příspěvky (18. 12. 2026, majitel: „tab FB, kde budou všechny plánovaný příspěvky a čísla“)

- Obecná karta pro kteroukoli síť (`kind: post`, `src/lib/posts.ts`, `Prispevky.tsx`). Od 21. 12. 2026 po dnech
  (`postDays`): Čas už prošel · Dnes · Zítra · každý další den („Středa 24. 12.“) · Bez data, nakonec Zveřejněné
  (nejnovější nahoře); čekající na schválení stojí na svém dni. Nahoře filtr Vše · Naplánované · Dnes (i prošlé) ·
  Zítra · Později · Zveřejněné s počty, volba zůstane v zařízení (`localStorage` `kokpit-prispevky`). Jeden sloupec
  uprostřed, nejvýš 590 px; každá mřížka uvnitř má sloupec `minmax(0, 1fr)`, aby dlouhý text nic neroztáhl. Pod každým
  příspěvkem „Napiš komentář relaci…“: odejde jako zpráva relaci se `souvisi` = klíč příspěvku, dál se to řeší ve Zprávách. Od 20. 12. 2026 jako feed
  Facebooku („ať to vypadá přesně jak na FB“): bílá karta v barvách a písmu Facebooku v každém vzhledu — kulaté logo
  projektu, jméno (`autor`, jinak jméno projektu; „Tvůj profil“, má-li titulek „tvůj profil“), „kdy · síť · 🌐“,
  „•••“ (= detail s historií); text na tři řádky a „… Zobrazit víc“ (zkrácený se dočte), adresy a #hashtagy modře;
  obrázky od kraje ke kraji — jeden ve svém tvaru (4 : 5 až 1,91 : 1), 2 vedle sebe, 3 jako velký + dva, 4 jako 2 × 2,
  5–6 jako 2 + 3 s „+N“, klepnutí zvětší; `video` = první obrázek s tlačítkem přehrát, otevře odkaz; dole palec,
  komentář, sdílení s čísly (`cisla` podle popisku), zbytek čísel menším řádkem. Kokpitova část nad kartou, malá:
  stav, titulek relace, poznámka, „Schválit…“ (rozhodnutí `schvaleni`), „Otevřít příspěvek“. Čekající má amber
  obrys, prošlý čas bez zveřejnění červený a štítek „čas už prošel“.
- Počet na záložce = kolik čeká na schválení. Sledující a dosah v čase jsou v Číslech; karta na ně odkazuje dole.

## Karty sociálních sítí (22. 12. 2026): Zprávy ze sítí, Skupiny, Komentáře, Poptávky, Růst

- Majitel: „hlavně ať to není jeden dlouhý feed … první sloupec seznam kontaktů a když na ně kliknu, vpravo se otevře
  zpráva“ a „respektuj motiv Kokpitu, ať mi to nevypálí zorničky“. Proto na rozdíl od Příspěvků **žádná bílá karta**:
  jen tokeny vzhledu (`--surface`, `--surface-2/3`, `--accent`), test hlídá tmavý panel v Klubovně (Noční stůl má plochy z papíru, tam je panel papírový).
- Čtyři karty jsou jedno rozložení (`Site.tsx` `Split`, třídy `.sd-*`): na počítači jeden panel vysoký jako okno, vlevo
  seznam (260–360 px, vlastní posun), vpravo otevřená věc; první řádek je otevřený. Na telefonu (< 1024 px) seznam,
  klepnutí otevře věc místo něj a „‹ zpět“ vrátí. Nad seznamem přepínač (Vše · Čeká · Odpovězeno; země u skupin;
  Nové · Předáno · Vyřízeno), jen když má smysl.
- Řádek: kolečko s písmenem (skupina čtverec), název, jedna řádka pod ním, vpravo čas a tečka stavu (červená = čeká
  na nás, zelená = vyřízeno, modrá = plán, šedá = uzavřeno/smazáno). Zprávy jako bubliny: jejich vlevo
  (`--surface-3`), naše vpravo (`--accent`). Pod otevřenou věcí pole „Napiš relaci…“ — zpráva relaci se `souvisi` =
  klíč položky.
- **Číslo na záložce** („když je v kartě nový příspěvek, vizuálně indikovat na tabu, s číslem v kolečku“): kolik
  položek karty se změnilo od jeho poslední návštěvy karty na tomhle zařízení (`localStorage`
  `kokpit-seen-<projekt>-<karta>`, `useSocialNews`); červené, je-li mezi nimi konverzace bez odpovědi nebo nová
  poptávka. Otevřením karty zmizí. Na telefonu je i na „Víc“ (součet karet pod ním).
- **Přepínač sítě** Vše · Facebook · Instagram (majitel 22. 12. 2026: „nepřidávej další taby, ale do tabu přidej
  možnost zobrazit FB věci a IG věci a defaultně asi oboje“): nad kartami Příspěvky, Zprávy ze sítí, Komentáře a Růst,
  jen když má projekt věci z obou sítí (`bothNets`); síť podle pole `sit` (bez něj Facebook). Jedna volba pro všechny
  karty projektu, drží se v zařízení (`localStorage` `kokpit-sit-<projekt>`). Skupiny a Poptávky přepínač nemají.
- Růst: jedna obrazovka — sledující každé sítě velkým číslem, změna za týden, čára po dnech; pod tím tabulka zveřejněných
  příspěvků podle dosahu s tenkým proužkem.

## Zprávy k položce a sbalitelný levý panel (2. 12. 2026, zakladatel přes relaci jiného projektu)

- **Detail kterékoli položky** (kromě záznamu) má dole „Napsat Claudovi k tomuhle“: nad polem vlákno — všechny zprávy
  s `souvisi` = klíč položky (Martinovy i Claudovy, nejnovější dole, každých 20 s se doptá), pod ním stejné pole jako
  ve Zprávách (text, obrázky, koncept v `localStorage` zvlášť pro každou položku). Odejde běžná zpráva s `souvisi`;
  hlídač u ní vypíše `k položce: <klíč> — <název>`, relace odpovídá `say --souvisi <klíč>`.
- **Ve Zprávách** má navázaná zpráva nahoře v bublině štítek položky (ikona druhu + Jira klíč u ticketu, jinak název
  zkrácený na 32 znaků); klepnutí otevře detail. Data k štítku přidává server (`body._rel`), takže funguje i pro návrhy
  a položky mimo první načtení.
- **Levý panel** (jen počítač) jde sbalit nenápadnou ikonou vedle loga nebo klávesou `[` (ne v textovém poli, ne
  s otevřeným oknem): zůstane proužek 64 px s ikonami (Přehled, projekty s počtem, dole spotřeba/Nastavení/Odhlásit),
  jména v tooltipu (od 3. 12. 2026 bez Obnovit); obsah se roztáhne (`.wrap` až 1 320 px). Volba platí pro zařízení — cookie `kokpit-panel`, server ji
  čte v `layout.tsx` (`<html data-rail="sbaleny">`), takže se vykreslí bez probliknutí. Telefon beze změny.

## Tickety na Teď a bublina zpráv v menu (2. 12. 2026, zakladatel přes relaci jiného projektu)

- **„Tickety na kartě Teď“** (Nastavení → Upravit projekt, výchozí vypnuto; `projects.now_tickets`, migrace `009`):
  Teď pak ukáže samostatný panel **Jira** — nikdy uvnitř „Čeká na tebe“ (desítky ticketů by ho zaplavily). Skupiny
  Rozdělané · V review · Moje k udělání · Nezařazené ze Selected (`volne`), v každé podle priority z Jiry, nejvýš
  8 řádků (`nowTicketGroups`), pod nimi „Všechny (N) ›“ na kartu Jira. Klasický: sbalitelný oddíl pod seznamem;
  Klubovna: panel jako ostatní (pruh s nadpisem a počtem, na telefonu složený ukazuje počet). Řádek = detail s vláknem.
  Upozornění to nemění (ticket upozorní jen s prioritou 2).
- **Bublina nepřečtených zpráv** u projektu (levý panel, sbalený proužek, přepínač „Kam“ na telefonu) je vlastní odkaz
  rovnou na Zprávy projektu („Zprávy: N nepřečtené“); zbytek řádku otevře projekt jako dřív (od 9. 12. 2026 řádek
  vede do Zpráv a název do Teď — oddíl „Dva cíle v řádku projektu“ níž). Technicky: odkaz projektu se roztáhne přes
  celý řádek (`.proj-link::after`), bublina leží nad ním — žádné vnořené odkazy.
- **Kdy to vyšlo** (Teď, všechny projekty): u rozhodnutí, úkolů a ticketů v „Čeká na tebe“ i v panelu Jira malý tichý
  čas (`postedAt`: „právě teď“, „před 5 min“ do hodiny, pak „dnes 22:47“, „včera 9:30“, starší jen „út 1. 12.“;
  pražský čas) — podle `updated_at` (kdy to relace naposledy změnila), v tooltipu kdy vzniklo a kdy se změnilo. Termín
  má dál jen svoje datum. V řádku je čas první kousek věty pod názvem (zalomí se, nepřeteče); v řádku ticketu vpravo.

## Levý panel bez Obnovit a Vzhledu; spotřeba Claude (3. 12. 2026, zakladatel)

- **Obnovit a přepínač světlý/tmavý z levého panelu zmizely** (i ze sbaleného proužku). Nic nechybí: data se obnovují
  sama (každé 2 minuty, při návratu na kartu), nová verze se načte sama nebo nabídne proužek „Je tu nová verze · Načíst“
  (oddíl „Nová verze“ výš); světlý/tmavý je jen v Nastavení → Vzhled vedle Klasický · Klubovna. Na telefonu ikona Obnovit
  v horním pruhu zůstává (web na ploše jiný způsob nemá).
- **Spotřeba Claude** (`Usage.tsx`, `src/lib/usage.ts`): dole v panelu nad Nastavením dva tenké ukazatele „5 h · 42 %“
  a „týden · 61 %“ s „do 22:00“ vpravo nad čárou; od 80 % amber, od 95 % červeně (slovo i barva — procento je vždy
  napsané, 100 % = „vyčerpáno“). Pod nimi tichý řádek **který účet**: e-mail přihlášeného účtu Claude (od 8. 12. 2026
  místo „účet 2“ i místo samostatného řádku pod Odhlásit — e-mail je tak v panelu jen jednou), bez e-mailu „účet 2“ po
  přepnutí účtu; dlouhý e-mail se zkrátí „…“ a panel 264 px nikdy nepřeteče. Údaj starší než 20 minut zešedne
  a dostane „před 35 min“ (za e-mailem, ten se zkracuje první); okno, které se mezitím obnovilo, ukáže „–“ místo starého
  procenta. Když žádný údaj není, není tam nic. Sbalený ukazatel zůstává takhle malý — víc se do něj nedává.
  **Více nástrojů = lišta na nástroj za týden** (21. 12. 2026): přijde-li i spotřeba Codexu nebo Antigravity
  (`others`, Antigravity se jmenuje „Gemini“ a jen jeho vlastní skupina modelů), ukazatel má lištu na nástroj:
  jméno vlevo, procenta týdenního okna vpravo, pod nimi pruh, od 80 % amber, od 95 % červeně; nástroj bez týdenního
  okna ukáže to své. Pod lištami „Využito za týden“ a šipka. Při 100 % je vedle jména čas obnovení. 5 h, účet, časy
  obnovení a stáří údaje jsou v podrobnostech; starý údaj zešedne jen u svého nástroje. Majitel odmítl tři bohatší
  verze: jméno nad pruhy na každé okno („není kompaktní“), tabulku s pruhy, podřádky a e-mailem („hrozně
  nepřehledný“) a tabulku 5 h / týden bez lišt („jen týdenní spotřebu s lištou, jak předtím, 3 lišty pod sebou“).
  Sbalený proužek: svislá čárka na nástroj. Noční stůl: menší ciferník na nástroj vedle sebe. Tabulka (vzhled):
  ve stavovém řádku jméno, pruh a procenta. Bez dalších nástrojů zůstává vše jako dřív. V podrobnostech je pod
  Claude oddíl na nástroj: „Codex Pro Lite“ s řádkem na okno a „↻ 1× obnovení limitu zdarma k dispozici“, „Gemini“
  s 5hodinovým a týdenním limitem, každý se svým „Změřeno před …“.
  **Podrobnosti** (klepnutí, klik, Enter; stránka spotřeby na claude.ai v malém): nadpis „Spotřeba Claude“, řádek na
  limit — „5 h“, „Týden · všechny modely“, pak limity po modelech „Týden · Fable“ (z `limits`; limit všech modelů, který
  jen opakuje horní údaj, se nevypisuje) — vlevo jméno (dlouhé se zkrátí „…“), vpravo procento / „vyčerpáno“ v tónu,
  tenká čára a „obnoví se v pátek v 10:00“ (do 6 dní den v týdnu, dál datum); dole „Změřeno před 3 min“ a e-mail.
  Počítač: **popover v horní vrstvě** (Popover API) nad ukazatelem zarovnaný k jeho levé hraně (288 px, smí přesahovat
  panel), ve sbaleném proužku vedle proužku — panel ho neořízne; zavře ho Esc (fokus zpět na ukazatel), klik mimo,
  odchod Tabem a nový klik. Telefon (panel jako šuplík): podrobnosti se **rozbalí na místě** pod ukazatelem a tichý
  řádek s e-mailem se mezitím schová (je dole v podrobnostech — ne dvakrát pod sebou); klepnutí mimo nebo Esc je složí.
  Sbalený proužek: dvě svislé čárky 5 × 22 px, slova v nativním tooltipu (i limity po modelech a e-mail). Barvy jsou
  tokeny panelu `--shell-*` (panel je tmavý ve světlém i tmavém režimu i v Klubovně), kontrast textu ≥ 5,9 : 1.
  Odkud údaj je: `client/NAPOJENI.md` „Spotřeba Claude“, API `docs/api.md`. E2E `e2e/spotreba.spec.ts`.

## Nastavení zprávy — „kdo to udělá“ (4. 12. 2026, zakladatel: „aby kdekoliv kde mu odpovídám nějak elegantně šlo nastavit i přepínání modelu“)

Všude, kde Martin píše relaci, je u odeslání jeden malý ovladač (`MsgSettings.tsx`, logika `src/lib/msgsettings.ts`):
Zprávy a vlákno v detailu položky (vlevo od Odeslat; tlačítko obrázku je na telefonu jen ikona, ať je místo), detail
rozhodnutí (řádek pod volbami: „Napsat jinak…“ vlevo, ovladač vpravo; po „Napsat jinak…“ vedle „Odeslat Claudovi“),
detail návrhu (řádek pod volbami: „+ poznámka“ / „Poznámka k volbě“ vlevo, ovladač vpravo; „Projít odsud“ až pod tím),
Projít (pod volbami vedle „+ poznámka“), úkol pro Clauda (mezi polem a +) a úprava Martinova úkolu pro Clauda (vlastní
model úkolu). Rychlé odpovědi (čipy pod poslední Claudovou zprávou) berou, co ukazuje ovladač pod nimi.

- **Vzhled:** výchozí tichý štítek **„Auto ▾“** (obrys, šedý text, 44 px). Zvolený model = značka a jméno: Sonnet ●,
  Opus ●●, na indigo tónu (indigo = výběr). **Fable ◆** silným 2px rámečkem v barvě textu bez výplně — nepřehlédnutelný,
  ale nepřebije Odeslat (plná inverzní výplň v kole 1 byla podle Neonu hlavní věc obrazovky). Značky jsou kreslené (SVG),
  ne písmo — v kole 2 tečky splývaly a kroužek Auto seděl mimo osu.
- **Menu:** tlačítko menu (`aria-haspopup="menu"`, položky `menuitemradio`, šipky, Home/End, Enter, Esc vrací fokus na
  štítek, Tab menu zavře). Popover API (`popovertarget`, horní vrstva — funguje i nad modálním detailem, klepnutí mimo
  a Esc ho zavřou samy). Telefon (≤ 640 px): list zdola s úchytem a ztmavením, položky 56 px; počítač: nad štítkem,
  zarovnaný k jeho pravé hraně. Nadpis skupiny „Kdo to udělá“, položky Auto „Vybere Claude“, Sonnet „Drobnosti“, Opus
  „Běžná práce“, Fable „Nejtěžší věci · jen jednou · nejdražší“. Další nastavení zprávy (úsilí, spěch) = další skupina
  v tomtéž menu, ne další ikona.
- **Paměť:** jedna hodnota na projekt, sdílená všemi místy, v zařízení (`localStorage` `kokpit-nastaveni:<id projektu>`,
  try/catch — bez úložiště jen v paměti stránky). **Sonnet a Opus zůstanou předvolené**, dokud je Martin nezmění (jeho
  přání); **Fable je jednorázový** — po odeslání se vrátí na Auto a do úložiště se nezapíše nikdy (ani po obnovení
  stránky). Neon doporučoval vracet vše na Auto, případně Sonnet/Opus zapomínat po 60 minutách; nevzali jsme to: drahý
  je jen Fable a ten se nepamatuje, štítek je vždy vidět hned vedle Odeslat.
- **Co nevidíš, to se nepošle:** rychlá volba rozhodnutí v řádku seznamu (Teď, Přehled) jde vždy jako Auto. U návrhu
  jde model jen s Udělat (Později / Nedělat relaci nic nezadají).
- **Štítek u odeslaného:** pod Martinovou bublinou „11:51 · ●● Opus“ šedě jako čas (indigo by vypadalo jako odkaz),
  Fable jako obrysová pilulka (v historii dohledatelná); u Auto nic. Totéž v „Tvoje volba“ rozhodnutí a návrhu, u řádku
  úkolu pro Clauda a ve stavu úkolu v detailu.
- **Klávesnice telefonu:** ovladač je v řádku pod polem, takže s vysunutou klávesnicí zůstává vidět (e2e
  `e2e/model.spec.ts` ověřuje 390 × 470 px a že ho nic nepřekrývá). Konec Zpráv se posouvá nad spodní lištu
  (`scroll-margin-bottom`), ať řádek s polem nezajede pod ni.
- Návrh vznikl ve třech kolech s Gemini 4 Neon nad snímky obou šířek a vzhledů; zásady z UX skillů (WIG, ui-ux-pro-max,
  Impeccable): cíl ≥ 44 px a ≥ 8 px mezery, výchozí stav tichý (smart default), progresivní odhalení (jedna věc, volby za
  ní), viditelný ne-výchozí stav tvarem i slovem (ne jen barvou), platformní vzor menu/listu místo gesta (dlouhý stisk
  Odeslat zamítnut — neobjevitelné a riziko odeslání), fokus nezakrytý.

### Jak důkladně (úsilí) a co je nastavené (4. 12. 2026, zakladatel: „ovladač effortu a zobrazení toho co je aktuálně nastavený“)

- **Druhá skupina v tomtéž panelu** „Jak důkladně“: Auto (vybere Claude), **Nízké** (rychlé a úsporné, `low`),
  **Střední** (běžná důkladnost, `medium`), **Vysoké** (důkladnější · pomalejší, `high`), **Max** (naplno · jen jednou ·
  nejdražší, `max`). Čtyři stupně, ne pět — `xhigh` a `max` laik nerozliší (Neon); server `xhigh` dál přijme. Úsilí má
  jiný tvar než model: **sloupečky jako signál** (1–4 plné z 4; neaktivní tlumené), model tečky / kosočtverec.
- **Panel**: model zůstal svislý seznam, úsilí je **jeden segmentovaný řádek** (5 tlačítek ≥ 52 px) a pod ním věta
  zvolené úrovně (`aria-live`). Výběr panel nezavírá (dvě skupiny) — **Hotovo** vpravo nahoře, klepnutí mimo nebo Esc.
  Přístupnost: `role="dialog"` se dvěma `radiogroup` (šipky vybírají, Home/End, Tab mezi skupinami, Esc vrátí fokus na
  štítek). Na telefonu list zdola ~420 px bez posouvání, na počítači 352 px nad štítkem.
- **Štítek vždy ukazuje, co platí**: „Auto“, „●● Opus“, „Auto · ▮▮▮ Vysoké“, „●● Opus · ▮▮▮ Vysoké“. Úsilí Auto se
  nepíše; model Auto ano, když je úsilí zvolené — samotné „Vysoké“ by vedle Odeslat bylo useknuté („vysoké co?“, Neon).
  V úzkém řádku úkolu pro Clauda jen sloupečky bez slova (čtečka čte obojí), do 420 px menší vnitřní okraje — štítek
  nikdy nevytlačí Odeslat (e2e to měří na 390 px s nejdelší kombinací).
- **Drahé jednorázovky**: Fable **i Max** — 2px rámeček na štítku i v segmentu, po odeslání zpět na Auto (každá zvlášť:
  Opus + Max → zůstane Opus), nikdy do paměti. Nízké / Střední / Vysoké se pamatují pro projekt jako Sonnet / Opus.
- **Štítek u odeslaného** (šedý jako čas): jen co nebylo Auto, „●● Opus · ▮▮▮ vysoké“; jednorázovky v obrysové pilulce.
- **Hláška „Odesláno · Claude ji uvidí do půl minuty.“ (i „…teď neběží, přečte si ji, až poběží.“) zmizela** — zpráva se
  objeví ve vlákně; čtečce zůstalo skryté „Odesláno.“ (`role="status"`), chyba odeslání se ukazuje dál. Zelený proužek
  „Odesláno Claudovi · Vzít zpět“ po rychlé odpovědi v řádku zůstal (nese tlačítko Vzít zpět).

### Přestavba: trvalé nastavení, dva štítky (4. 12. 2026 večer, zakladatel: „když to zvolím, mělo by se to přepnout, dokud to nepřepnu zpátky; přepínač effortu v angličtině a vedle tlačítka modelu“)

Nahrazuje „Jak důkladně“ výš (skupinu v panelu, české stupně, jednorázový Fable/Max a paměť v zařízení).
- **Trvalý stav projektu na serveru** (migrace `013`): platí na všech zařízeních pro všechny další zprávy, odpovědi
  a úkoly, dokud ho Martin nepřepne. Žádné „jen jednou“, žádné zvláštní rámečky. Stránka se ptá každých 15 s, dokud je
  vidět, a hned po návratu na kartu — změna z jiného zařízení se ukáže do pár vteřin.
- **Dva samostatné štítky vedle sebe** u každého pole: **model** (○ Auto, ● Sonnet, ●● Opus, ◆ Fable; menu „Kdo to
  udělá“ s krátkými popisky Vybere Claude / Drobnosti / Běžná práce / Nejtěžší věci a „i“ s jedinou větou „Platí pro
  práci, kterou Claude zadává. Hlavní relaci přepneš v terminálu příkazem /model.“) a **effort** (slova Claude Code
  `auto`, `low`, `medium`, `high`, `xhigh`, `max`, menu „Effort“, bez překladů; tvar = sloupečky 1–5, `auto` kroužek
  jako u modelu). Oba vždy ukazují, co platí, Auto/auto včetně. Menu se po výběru zavře.
- **390 px**: obrázek (ikona) + oba štítky + Odeslat v jednom řádku (do 420 px užší okraje); v řádku úkolu pro Clauda
  jen tvary (slova čte čtečka).
- Jen u polí pro psaní. (Řádek „Claude · <projekt>“ se štítky v levém panelu a v „Kam“ zakladatel 4. 12. 2026 zrušil:
  „zbytečné info“.)
- Štítek u odeslaného: „●● Opus · high“ (co platilo při odeslání; nic, když Auto · auto). V úpravě úkolu štítky nejsou
  (úkol si nese hodnotu ze založení).

- **Auto = název ovladače** (zakladatel: „místo auto auto pojďme psát model a effort“): při Auto / auto štítky ukazují
  tiše „Model“ a „Effort“ (šedý obrys, stejná šířka jako s hodnotou, ať řádek neskáče); jakmile je něco zvoleno, hodnotu
  („◆ Fable“, „xhigh“). Čtečka dál „Model: Auto“ / „Effort: auto“; v nabídkách zůstává Auto / auto se zaškrtnutím.

## Zprávy: čtení starších se nepřeruší (4. 12. 2026, zakladatel: „nechci aby se focus vracel dolů, když něco přijde“)

- **Příčina skoků dolů:** efekt prvního načtení Zpráv závisel na funkci z kontextu stránky, která vzniká znovu při
  každém překreslení (hodiny každých 30 s, obnova dat) → efekt se spouštěl znovu a sjel na nejnovější zprávu. Teď efekty
  závisí jen na projektu (funkce přes `ref`).
- **Odscrollováno nahoru** (konec seznamu není vidět — `IntersectionObserver`, na telefonu bez pruhu 64 px pod spodní
  lištou): nová zpráva ani obnova pozicí nepohne; nad polem pluje štítek **„↓ Nová zpráva“ / „↓ 2 nové“** (akcent, 40 px,
  cíl 48 px). Klepnutí sjede dolů, štítek zmizí i sám, když člověk doscrolluje. **Přečteno** (odznak, `messages_seen_at`)
  až ve chvíli, kdy je konec vidět — ne už tím, že zpráva přišla.
- **Dole**: jako dřív — nová zpráva se ukáže a zůstane se dole. Po odeslání vlastní zprávy vždy dolů.
- Štítek je `position: sticky` těsně nad polem: když je pole vidět, sedí nad ním (nikdy ho nepřekryje), jinak pluje
  nad spodní lištou. Totéž ve vlákně v detailu položky (bez značení přečtení — to patří kartě Zprávy).
  E2E `e2e/posun.spec.ts`.

## Pole na zprávu přilepené dole (4. 12. 2026, zakladatel: „ať se můžu vyjádřit, když vidím, na co reaguju“)

Ve Zprávách i ve vlákně v detailu je pole s tlačítky (`.msgs-dock`) přilepené u spodního okraje (`position: sticky`):
na telefonu nad spodní lištou, s vysunutou klávesnicí těsně nad ní (`--kb` z `visualViewport`), na počítači dole ve
sloupci zpráv, v detailu dole v panelu. Starší zprávy se posouvají nad ním. Pole roste s textem jen do rozumné výšky
(telefon nejvýš 30 % výšky / 200 px, počítač 260 px), pak se posouvá uvnitř. „↓ Nová zpráva“ sedí těsně nad polem. Po
odeslání se vždy sjede dolů na vlastní zprávu (až po vykreslení — dřív posun občas skončil o zprávu výš).

**Lišta se nevrací pod stisknutým ukazatelem (15. 12. 2026).** Dokud má pole fokus, spodní lišta na telefonu ustoupí
(`html[data-kb]`) a pole sedí dole. Stisk myší na „Odeslat“ (dotykový notebook; každé `click()` v e2e) vezme poli
fokus hned při stisku — prst až po zvednutí. Lišta se vracela s dalším snímkem, pole i tlačítko uskočily o její výšku
(63 px) a puštění o pár snímků později tlačítko minulo: žádný klik, nic se neodeslalo. V e2e se to pod zátěží stroje
projevovalo jako náhodně „ztracený“ klik na telefonu. Teď návrat lišty počká na puštění ukazatele (`pointerup` /
`pointercancel`), nejdéle 800 ms — stisk, který se nikdy nepustí, lištu natrvalo neschová. Dotyk se nemění
(`e2e/nove.spec.ts`, „stisk na Odeslat“).

## Vzhled u účtu a ikona aplikace (4. 12. 2026, zakladatel: „při updatu se mi na mobilu vrátilo theme“)

- **Příčina:** styl (Klasický / Klubovna) žil jen v cookie, kterou zapisoval JavaScript. Safari (i aplikace na ploše
  iPhonu) takové cookie drží nejvýš 7 dní — pak vzhled spadl na Klasický, nezávisle na nasazení (shoda s aktualizací
  byla náhoda). Tmavý/světlý režim byl jen v `localStorage` zařízení (na jiném zařízení / po smazání dat pryč).
- **Teď:** `settings.appearance` (migrace `014`) `{look, theme, icon}` u účtu. Server ho vykreslí do `<html data-look
  data-theme>` už v první odpovědi (žádné probliknutí); cookie a `localStorage` zůstávají jen jako rychlá kopie. Dokud
  účet hodnotu nemá, platí kopie zařízení a stránka ji jednou nahraje. **Výchozí styl je Klubovna** (zakladatel 4. 12.
  2026) — pro účet bez uložené volby.
- **Ikona aplikace** (Nastavení → Vzhled): Noční (navy, výchozí), Kobalt, Stříbrná, Dřevo (dosavadní hnědá) — přístroj
  na čtverci až do rohů, 76 % (bezpečná zóna maskovatelné ikony). Barvy upravené podle Neonu (kontrast mosazi na
  světlé i tmavé ploše). Soubory `public/ikony/<id>-180|192|512.png` (veřejné jako dosavadní ikony), manifest
  (`src/app/manifest.ts`, dynamický) a `apple-touch-icon` podle volby; název souboru nese variantu, takže žádná stará
  mezipaměť. „i“ u volby: na iPhonu ikonu z plochy smazat a přidat znovu (pak se znovu přihlásit); Android ji vymění sám,
  obvykle do dne. Zdroj kreslení a náhledy: scratchpad `ikony/gen.mjs` z `kokpit-vzhled/logo/h-ikona.svg`.

## Klubovna: stůl podle skutečných výšek (4. 12. 2026, zakladatel: „vlevo místo a uprostřed toho je moc — dynamicky“)

- Teď i Přehled v Klubovně skládá `DeskGrid` (`src/components/app/DeskGrid.tsx`, výpočet `packColumns` v `src/lib/desk.ts`):
  panely se změří (`ResizeObserver`) a „Čeká na tebe“ jde vlevo nahoru, každý další do právě nejkratšího sloupce.
  Mřížka s řádky po 4 px, panel zabere tolik řádků, kolik je vysoký, `grid-auto-flow: dense`. V HTML zůstává pořadí
  čtení (klávesnice, čtečka); mění se jen místo na obrazovce. Sloupců: od šířky obsahu 1 080 px tři, od 680 px dva,
  jinak jeden (telefon beze změny — pořadí stránky, nic se neměří).
- **Bez poskakování:** rozložení se změní jen při jiném počtu sloupců, nebo když je nové aspoň o 60 px nižší.
- **Hustší:** vnitřní okraje panelů 10 px (hlavní 8), lístek termínu menší (čas 23 px, útržek 88 px), čísla na tabuli
  32 px, hromádka 38 px.

## Návrh e-mailu jako e-mail (4. 12. 2026, zakladatel: „mělo by to vypadat trochu jako mail“)

`MailCard`: řádky Od / Komu (+ „· 42 příjemců“) / Předmět v šedém záhlaví, pod tím text jako v poště (zalomený, nejvýš
72 znaků na řádek), nad 900 znaků sbaleno s „Celé znění“. V detailu rozhodnutí nad tlačítky, ve Zprávách v bublině.
V Klubovně na papíře.

## Termíny jako kalendář (4. 12. 2026, zakladatel: „procházet dny klikáním do kalendáře, vidět reminder maily, odškrtnuté
nesbalovat, když jich je málo“)

`Terminy.tsx` (výpočty `src/lib/calendar.ts`): měsíční mřížka (po–ne, celé týdny), den se vybere klepnutím, šipky po
měsících, „Dnes“. Den nese tvarem: tečka = termín (červená po termínu, amber dnes), ✓ = něco se ten den odškrtlo,
obálka s číslem = rozesláno (šedě = v plánu). Pod mřížkou (telefon) / vedle ní (počítač) obsah vybraného dne: jeho
termíny, rozesílky s počty, co se ten den odškrtlo. Pod tím seznam: Po termínu · Dnes · Tento týden · Příští týden ·
Týden od … ; „Dnes hotovo“ vždy vidět; ostatní odškrtnuté rozbalené, dokud jich je málo (sbalí se, když je otevřených
víc, nebo hotových víc než 5). Telefon: pás jednoho týdne, „Měsíc“ rozbalí mřížku. Rozesílky bere z dlaždic skupiny
`Maily` (`detail.serie`, body po dnech — tak je posílají rozesílací skripty projektu), načtou se
s kartou (`mailDaysAction`). E2E `e2e/terminy.spec.ts`.

## Jedna štíhlá lišta na počítači (4. 12. 2026, zakladatel: „minimalistickou lištu mít všude, projekt s logem vpravo“)

Na počítači velká hlavička projektu zmizela (zůstává v HTML pro čtečku jako `h1`); záložky jsou v jedné lepivé liště
a vpravo v ní znak projektu, název, tečka relace (a „Claude neběží · čeká N“, když platí) na jemném přechodu barvy
projektu do lišty (Klubovna: do plné barvy projektu s proužkem druhé barvy). Telefon beze změny.

## Nepřečtené v titulku a linka „Nové“ (4. 12. 2026)

Titulek záložky prohlížeče nese počet nepřečtených zpráv napříč projekty — `(3) Kokpit` (stejné číslo jako v levém
panelu; při nule jen „Kokpit“). Totéž číslo dostane ikona nainstalované aplikace (Badging API — Android/Chrome, iOS 16.4+
s povolenými oznámeními; jinde nic); service worker při příchodu pushe ikoně dá tečku, stránka ji pak přepíše přesným
číslem. Ve Zprávách se při otevření nad první zprávu, která byla nová, vloží tenká linka „N nové“ (barva akcentu, bez
výplně, jako WhatsApp); stránka odroluje tak, aby byla nahoře, a zprávy se označí za přečtené, až je vidět konec
(do té doby čeká „↓ N nové“ u pole). Linka zůstane, dokud se vlákno neopustí.

**Záložka volá** (17. 12. 2026, přání majitele: „když mi přijde zpráva na Kokpitu na desktopu, aby mi nahoře v tabu
blikalo, že mám novou zprávu“). Když zpráva od relace nebo dotaz na povolení přijde ve chvíli, kdy se na Kokpit
nedívá (jiná záložka, jiné okno — `document.visibilityState` není `visible` nebo okno nemá fokus), titulek záložky
se po vteřině střídá mezi `(3) Kokpit` a krátkou výzvou — `● Nová zpráva`, u povolení `● Čeká na povolení` (ta má
přednost: relace na ní stojí) — a ikona záložky dostane červenou tečku (nakreslenou do ikony na plátně; drží po
celou dobu volání, nebliká, aby byla vidět i v úzké záložce a při zpomalených časovačích prohlížeče). Končí to
návratem na stránku, nebo když si zprávu přečte jinde (počet klesne na nulu). Co přijde, když se dívá, jen zvedne
číslo. Ve vzhledu Tabulka záložka nevolá nikdy (tváří se jako dokument). Pravidla jsou v `src/lib/tabcall.ts`
(`tabCall`, test `test/unit/tabcall.test.ts`), stránková část v `UnreadBadge` (`App.tsx`).

Aby se záložka na pozadí o zprávě vůbec dozvěděla, ptá se každých 30 s `GET /novinky` (prohlížeč časovače schované
záložky zpomalí nejvýš na jednou za minutu): vrací jeden řetězec z Runtime Cache, který se pohne s každým zápisem
relace i majitele (`newsStamp` v `src/lib/quiet.ts`) — **bez dotazu do databáze**, takže záložka otevřená přes noc
ji nebudí (`docs/vyvoj.md`). Teprve když se řetězec pohne, přečte stránka počty (`GET /novinky?cist=1`: nepřečtené,
čekající otázky, dotazy na povolení — stejná čísla jako dotazy viditelné stránky). Kde cache není, čte počty jednou
za minutu; stejně tak dokud čeká dotaz na povolení (jeho hook databázi stejně budí a může skončit beze slova).
Dotazy viditelné stránky (15 s, 3 s) na pozadí dál stojí. E2E `e2e/zalozka.spec.ts`.

## Průběh práce u zprávy (4. 12. 2026)

`Work.tsx`: pod Martinovou zprávou tichý řádek na každou práci — kroužek (stav tvarem: čárkovaný = ve frontě, plnící se
oblouk = dělá se, amber „!“ = čeká na tebe, zelená fajfka = hotovo, šedá čárka = odloženo) + věta + „40 %“; klepnutí
rozbalí kroky a čas změny. Hotové se po hodině sbalí do „✓ hotovo“. Nad polem ve Zprávách štíhlý pruh „Právě se dělá“
(nejnovější, +N); klepnutí ukáže seznam a řádek odroluje na svou zprávu. Procenta jsou u běžící práce vidět vždy;
po půl hodině bez hlášení se jen malý šedý čas změní na „před 33 min“ — oranžové „bez zprávy N min“ místo procent
působilo jako zaseknutí (zakladatel 10. 12. 2026) a zmizelo, stejně jako tečka na tlačítku kvůli tichu.
V detailu položky stejné řádky pod stavem. Data `progress` (migrace 016), klient `kokpit.py prubeh`.

**Tlačítko s kroužkem u pole a jeho panel** (`WorkNow`, pravidla v `nowGroups`, `src/lib/progress.ts`): tlačítko je
vidět, dokud něco běží, čeká na majitele nebo je ve frontě, a dvě hodiny po dokončení (panel pak řekne, jak to
dopadlo). Ukazuje kroužek toho, co běží; jinak toho, co čeká na něj; jinak fronty; jinak čerstvě hotového. V panelu:
Čeká na tebe · Právě se dělá · Ve frontě · Nedávno hotovo (den, nejvýš 6) · **Odloženo** (den, nejvýš 6).

**Odložená práce tlačítko sama nikdy nepřivolá (15. 12. 2026).** Dřív stála pod „Nedávno hotovo“, i když hotová
nebyla, a dvě hodiny po odložení držela u pole tlačítko se šedou čárkou — nad prací odsunutou na leden se zakladatel
ptal: „chceme mít na ty dlouhodobý úkoly věčně v Kokpitu to mínus?“. Odložené je teď v panelu ve vlastní skupině
„Odloženo“ a je vidět, jen když je panel otevřený kvůli něčemu jinému; dlouhodobá věc sama žije jako úkol nebo termín.


## Vysouvací levý panel na telefonu (4. 12. 2026, zakladatel: „swipnutelnou lištu vlevo, ať je to podobné jako na desktopu“)

Na telefonu je levý panel z počítače vysouvací (`drawer.ts`, CSS „Phone: the left panel as a drawer“) a nahradil
nabídku „Kam“ — jedno místo, ne dvě. Obsah je týž: Přehled, projekty s odznaky a tečkou, Přidat projekt (malé „+“ vpravo od nadpisu „Projekty“, ne vlastní řádek — 22. 12. 2026), spotřeba,
Nastavení, Odhlásit (účet Claude je v řádku spotřeby). Otevře ho tlačítko v hlavičce (název projektu / „Přehled“) a tažení od levého okraje
(24 px; ne v Safari na iPhonu mimo nainstalovanou aplikaci — tam je okraj gesto „zpět“ prohlížeče); zavře ho ×, tažení
zpět, klepnutí vedle, Esc a přechod kamkoli. Otevřený je `role="dialog"`, zbytek stránky `inert`, fokus jde dovnitř
a po zavření zpět. Šířka `min(82vw, 312px)`, v Klubovně zlatá linka pod hlavičkou a zlatavá hrana; omezený pohyb =
prolnutí místo posuvu. Spodní lišta karet projektu zůstává; nabídka „Víc“ je dál list zdola. E2E v `kokpit.spec.ts`.

## Čísla · Přehled (5. 12. 2026, zakladatel: „Čísla do Kokpitu top“)

`NumbersBoard.tsx`: první pohled karty Čísla (vedle „Za den“ a „Celkem“), panely Kokpitu (`Panel`, v Klubovně deska,
v Klasickém karty): Přírůstky (celkem / dnes ▲ / 7 d / 30 d; rozpad po zemích se posílá, ale nekreslí — „drobné písmo je spam“), Návštěvnost (pruh
dnes / 7 dní ▲▼ / z telefonu / aplikace iPhone, graf lidí za den a čárkovaně týž den o týden dřív), Pokrytí (šestiúhelníky
22 km jako na mapě pokrytí v dashboardu projektu, 4 stupně, „Okresy s týmem“ po zemích, top 5, „N týmů bez okresu“), Domluvy (stavy
tvarem ● ■ × ○, po týdnech domluveno / čeká / zbytek), Růst · 30 dní, Stránky (top 6 s podílem). Na telefonu pod sebou.
Všechna pravidla pod `.nb` (žádné kolize s jinými třídami).

**Denní počet** (16. 12. 2026, pole `denne`; přání majitele: graf domluvených zápasů po dnech „opět s překryvem
předchozího týdne“): panel s nadpisem a názvy řad od relace, hned za Přírůstky. Pruh součtů za 7 dní — první řada
velkým číslem, další menší — a u každého šipka ▲▼ s **rozdílem v kusech** proti 7 dnům předtím (u malých počtů by
procenta křičela: 2 → 4 není „+100 %“); stejně = šedé „=“, bez 14 dní dat šipka není. Pod ním graf první řady po
dnech (30 dní) kreslený **stejně jako Návštěvnost**: čára s plochou, tečka u dneška a čárkovaně týž den o týden dřív.
Majitel si vybíral ze tří podob: krátká čárka „o týden dřív“ u každého sloupce („já myslel, že o týden předtím by to
byla nějaká čára, tohle je divný“), sloupce s čárkovanou čarou, dvě čáry — vybral dvě čáry. Osa má jen celá čísla
(krok 1, 2, 5, 10 …), pondělky mají datum, den má nápovědu `<title>` („14. 12.: 4 · o týden dřív 2“). Na počítači je
panelů s ním sedm: stojí vedle Přírůstků, další se párují za ním (`grid-auto-flow: dense`, třída `nb-seven`) a
Stránky zaberou celý řádek. Co se kreslí, počítá `dailyView` (`src/lib/board.ts`).


## Přehled, který zaplní obrazovku (8. 12. 2026, schválený návrh „Přehled, který zaplní obrazovku tím nejpodstatnějším“)

Pod tím, co čeká na Martina (beze změny a pořád první), si Kokpit sám vybírá z toho, co projekty už posílají
(`OverviewMore.tsx`, výběr a pořadí `src/lib/overview.ts`, žádné nové API pro relace):

| panel | co | pořadí |
|---|---|---|
| **Pozor** | dlaždice Stavu v tónu `bad` („hoří“, červeně) a `warn` („pozor“, amber) | hoří před pozor, pak pořadí projektů a dlaždic |
| **Od Clauda** | Claudovy zprávy (nikdy Martinovy): začátek textu na dva řádky, čas, „nové“ u nepřečtených | nejnovější nahoře |
| **Nápady k posouzení** | návrhy, které čekají na verdikt (`awaitsReview`), se skóre a větou přínosu; v pruhu počet všech | naposledy změněné nahoře |
| **Právě se dělá** | průběh práce (`progress`, 15s dotaz): název, věta, procento; „čeká na tebe“ amber | čekající na Martina, pak nejnovější změna |
| **Co se stalo** | poslední řádky záznamu (`log`) s časem | nejnovější nahoře |

- Prázdný panel se nekreslí. Nejvýš 5 řádků, na telefonu 3 (CSS); zbytek je tichý odkaz „Projekt · Karta ›“.
- Jen aktivní projekty. Druh vázaný na kartu, kterou projekt skrývá (Zprávy, Stav, Záznam, Návrhy), se nebere; odkazy
  nikdy nevedou na skrytou kartu (`projectHref` → Teď).
- Klepnutí: zpráva → Zprávy, dlaždice → Stav s jejím detailem, nápad → Návrhy s jeho detailem, záznam → Záznam,
  průběh → Zprávy (u zprávy) nebo detail věci na její kartě.
- Čísla zvlášť ne: hlavní číslo s jiskrou už nesou karty projektů.
- Data: `loadOverviewFeed()` v prvním načtení (obnoví se s ním) — tři dotazy, u každého projektu nejnovějších 6
  (laterálně přes indexy položek), dohromady nejvýš 12; tělo se skládá v dotazu jen z ukázaných polí (text zprávy
  zkrácený na 160 znaků bez Markdownu, žádné obrázky).
- Klubovna: panely na stole (`DeskGrid wide`); od 1900 px okna se stůl rozšíří a má čtyři sloupce místo holého dřeva
  po stranách. Na telefonu složené pruhy s hlavním údajem. Klasický: sekce ve dvou sloupcích pod 14 dny, lichá
  poslední přes celou šířku. E2E `e2e/prehled-plny.spec.ts`.

## Od tvé poslední návštěvy (9. 12. 2026, schválený nápad)

Nahoře v Přehledu (pod červenými kartami povolení a větou „Čeká na tebe…“, nad vším ostatním) blok **„Od tvé poslední
návštěvy“** s časem hranice („od včera 18:40“, „od 9:12“; po delší nepřítomnosti „za posledních 7 dní“). Tři krátké části,
každá jen když v ní něco je, celý blok jen když aspoň jedna (`VisitBlock` v `OverviewMore.tsx`, výběr `src/lib/visit.ts`,
data `src/lib/data/visit.ts`):

| část | co | barva počtu |
|---|---|---|
| **Nově čeká na tebe** | otevřená rozhodnutí, Martinovy úkoly od Clauda a nápady vzniklé po hranici (nápad k posouzení: změněný po ní), průběh `ceka-na-tebe` změněný po ní — jen co pořád čeká; „spěchá“ / „po termínu“ červeně a nahoře | amber |
| **Claude dokončil** | hotová rozhodnutí, nápady a Claudovy úkoly po hranici (druhý řádek = `result`), průběh, který Claude přepnul na `hotovo` (ne ten, který vyřídil Martin — `progress.settled_at`) | zelená |
| **Nové zprávy** | Claudovy zprávy po hranici, počet po projektech; klepnutí otevře Zprávy projektu | akcent |

- Hranice = `settings.visit_mark` (jedna pro celý Kokpit, telefon i počítač se shodnou). Posune ji **jen** „Mám přečteno“
  (na čas dat, která stránka ukazovala — co přišlo potom, zůstane nové; nikdy dozadu ani do budoucna). Načtení stránky
  ji nehýbe; poprvé (prázdná) ji nastaví na teď a nic neukáže. Zpět se dívá nejvýš 7 dní.
- Nejvýš 4 řádky v části, na telefonu 3, pak „a dalších N“. Řádky jako v panelech pod ním (čas · značka projektu ·
  název a druhý řádek), klepnutí otevře věc na její kartě. Zodpovězené na stránce zmizí hned.
- Klubovna: nesložený `Panel` nad stolem; Klasický: rámeček pod větou. Na telefonu části pod sebou a tlačítko přes celou
  šířku (44 px). E2E `e2e/navsteva.spec.ts`.

## Přidání projektu: výběr složky a první nastavení (9. 12. 2026, zakladatel: „musel jsem složku přetáhnout… a dokud se
to nenastaví, ať má projekt přesýpací hodiny“)

**Výběr složky** (`FolderPick` v `Settings.tsx`). Zavřený výběr (`AbortError`) je ticho; podruhé za sebou jen tichá
šedá věta, že složku jde i přetáhnout (s `AbortError` drobně). Každá jiná chyba = věta lidsky + technický název drobně
(`.err-tech`, např. `SecurityError: …`), aby šla nahlásit, a vždy cesta dál: přetáhnout složku, příkaz ve složce,
Založit ručně; když projekt už vznikl a soubor do složky zapsat nejde: Uložit soubor… / Ukázat token. Stav výběru žije
mimo komponentu (`flow`): nová stránka z akce (`refresh()`) aplikaci po přechodu přes `pushState` připojí znovu —
dřív tím zmizela vybraná složka, hlášení „Projekt je přidaný“ i token, když zápis selhal (projekt přitom vznikl).
Okno se otvírá jen ke čtení (`id: kokpit-projekt`, poprvé v Dokumentech); zápis se ptá až na „Připojit složku“.
**Nová verze a načtení stránky** (9. 12. 2026, zakladatel: „vybral jsem složku… a nic, stránka se jakoby obnovila“).
Dokud je okno výběru otevřené, složka vybraná nebo výsledek na obrazovce, panel nese `data-unsaved`: nová verze se
jen nabídne proužkem. Vybraná složka se drží v IndexedDB (`src/lib/folderkeep.ts`, jeden záznam, 15 min; smaže ho
úspěch, „Vybrat jinou“ a odchod z Nového projektu), takže po jakémkoli načtení stránky je zpátky „Vybraná složka“ a
zbývá jedno klepnutí. „Připojit složku“ se nejdřív zeptá na `/verze`: je-li stránka starší sestavení, akci nevolá (Next
by na ni odpověděl tvrdým načtením — projekt by vznikl a token by se ztratil), načte novou verzi a složka počká.
Načetla-li se stránka při otevřeném okně výběru, řekne to tichá věta (`reload`). Projekt téhož jména, ke kterému se
ještě žádná relace nepřipojila (přerušený pokus), se nabídne: „Připojit k „…““ (nový token do složky), nebo založit nový.
Soubor se po zápisu přečte zpátky (`lib/folderfile.ts`); „je přidaný“ jen tehdy, jinak okno pro uložení s větou
„Prohlížeč soubor do složky nezapsal…“. Potvrzení `kokpit.py connect` nabídne stejný nenapojený projekt (jméno složky): „Připojit k projektu „…“ (přidaný před N min, ještě nenapojený)“ vedle „Přidat nový projekt“.
Zjevné logo ve složce (`logo.*`, `icon.*`, `public/…`, `app/icon.*`, `favicon.*`; SVG a ICO prohlížeč převede na PNG
256 px) se po přidání nahraje jako logo projektu (`logo_by = folder`: relace ho smí vyměnit) — tiše, bez chyby, když
žádné není.

**Značka projektu** (`ProjectMark` v `src/components/app/common.tsx`, volba `markOf` v `src/lib/icon.ts`; levý panel,
vysouvací panel telefonu, hlavička, Přehled, řádky Nastavení, Povolení, Upozornění, Detail, Pracovna) v tomhle pořadí:
přesýpací hodiny prvního nastavení → klíč vlastního projektu Kokpitu (bez loga) → **logo** → **ikona** (jeden emoji
`projects.icon`, migrace `027`) → první písmeno názvu. Ikona leží uprostřed čtverce v barvě projektu jako monogram,
velikost ≈ 62 % čtverce (`.pmark-emoji`: `1.24em` z písma monogramu, takže vzhledy, které písmo monogramu pevně
nastavují — hlavička Klubovny 54 / 32 px —, ji zvětší s ním), barevné písmo emoji napřed (Apple / Segoe UI / Noto Color
Emoji), `line-height: 1`, nic se neořízne ani u 20px značky v menu. Je `aria-hidden` (jako monogram): popiskem je vždy
název projektu vedle ní. Vykresluje se jen jako text. Majitel ji mění v Nastavení → Upravit projekt → **Ikona** (pole
pro jeden emoji pod tlačítky loga, Uložit / Enter, Smazat; nápověda „Jeden emoji, který řekne, o čem projekt je…“);
relace ji volí při prvním nastavení (`kokpit.py icon 🏺`), když repozitář nemá opravdové logo. Upozornění na telefonu
nesou ikonu aplikace (`/icon-192.png`), ne značku projektu.

**První nastavení** (migrace `026`, `setupOf`). Dokud ho relace neudělá: místo značky projektu **přesýpací hodiny**
(`IconHourglass`, bílé na barvě projektu jako monogram) všude, kde je `ProjectMark` (levý panel, vysouvací panel
telefonu, hlavička, Přehled; náhled v Nahrát logo ukazuje logo, `real`). Hodiny se jednou za ~5 s otočí, jen při
`prefers-reduced-motion: no-preference`. Projekt má jen karty Teď a Zprávy (psát mu jde vždy), na Teď jeden klidný
panel `.setup-panel`: „Kokpit projekt nastavuje — pár minut to potrvá.“, co Claude udělá, a když neběží: „Spusť v té
složce Claude Code a řekni mu: Napoj se na Kokpit podle souboru .kokpit.json.“ (Kopírovat; `CONNECT_SAY`); tlačítka Napsat Claudovi a **Zobrazit projekt i tak**
(nikdy se nezasekne). Žádné prázdné karty ani nulové dlaždice. Neutrální barvy (žádná červená/amber/zelená — nic nehoří).

## Dva cíle v řádku projektu (9. 12. 2026, zakladatel: „klepnutí kamkoli do řádku projektu → Zprávy, přímo na název → Teď,
a ať jde nastavit, kam vede název“)

- **Počítač, rozbalený panel:** řádek projektu v levém panelu má dva odkazy vedle sebe, žádný v druhém. Odkaz řádku
  (`.proj-link`, se značkou projektu) se roztáhne přes celý řádek (`::after`) a vede na kartu řádku — výchozí **Zprávy**;
  název (`a.proj-name`) leží nad ním (`z-index`) a vede na kartu názvu — výchozí **Teď**. Cíl názvu je jen text (+ 3 px
  nad a pod, ať to není hon na pixel), při najetí se podtrhne, aby šly oba cíle najít; zvýraznění řádku a najetí na
  řádek beze změny. Čtečka a Tab: „Výletník — Zprávy …“ (s „čeká N“ a stavem relace), pak „Výletník — Teď“.
- **Odznaky:** bublina nepřečtených má dál vlastní odkaz na Zprávy (nese význam „nepřečtené zprávy“, ať vede řádek
  kamkoli). Počet čekajících i tečka relace vlastní cíl nemají — klepnutí na ně jde tam, kam řádek (tečka si nechává
  tooltip se stavem relace, klik na ni přejde jako řádek).
- **Telefon (dotyk, `pointer: coarse`) a sbalený proužek:** jeden cíl na projekt, karta řádku. Název je v řádku
  vysouvacího panelu jen text (cíl by měl ~20 px a dělil by 48px řádek na dvě místa, která prst nerozliší); ve sbaleném
  proužku název vidět není.
- **Nastavení → Vzhled → Levé menu:** „Klepnutí na název projektu v menu otevře:“ a „Klepnutí jinam do řádku projektu
  otevře:“ — dva nativní výběry se všemi kartami (popisky jako v liště karet). Ukládá se hned na server do
  `settings.appearance` (`menuName`, `menuRow`; server přijme jen kartu z `TABS`), takže telefon a počítač se shodnou.
- **Projekt kartu nemá** (sám si karty zvolil, nebo se teprve nastavuje — jen Teď a Zprávy): odkaz vede na první kartu
  projektu, tedy Teď (`menuTab` v `src/lib/model.ts`). Na skrytou kartu odkaz nikdy nevede.
- E2E `e2e/menu.spec.ts` (volné místo řádku, značka, počet a tečka → Zprávy; název → Teď a podtržení; pořadí fokusu;
  sbalený proužek; nastavení hned i po obnovení; projekt bez karty; telefon jeden cíl), integrace
  `test/int/appearance.test.ts`, jednotky `test/unit/appearance.test.ts`.

## Sloupce stolu a vzhledy: `data-cols` a `--desk-min3` (10. 12. 2026)

`DeskGrid` rozkládá panely do sloupců podle šířky stolu (1 / 2 / 3, na širokém Přehledu 4 — `deskCols` v
`src/lib/desk.ts`) a na stůl píše `data-cols`. Vzhled, který si kreslí vlastní sloupce, se podle něj **musí** řídit:
Noční stůl měl na kartě projektu natvrdo tři stopy (1 : ½ : ½), ale při okně 1600 px dostal od `DeskGrid` jen dva
sloupce — pravá stránka zela z poloviny prázdná a panely se mačkaly ve 235 px (počet psaný přes nadpis, „Zruši…“).
- šablonu sloupců vzhled píše pod `.desk-masonry.packed[data-cols="2"]` / `[data-cols="3"]`, nikdy jen pod `.packed`;
- potřebuje-li tři sloupce až od širšího stolu (užší boční sloupce), řekne to `--desk-min3: 1340px` na `.desk-masonry`;
- Noční stůl: dvoustrana až od okna 1500 px (užší okno = jeden list s kroužky na okraji — levá stránka by nechala
  na nadpis vedle razítka ~100 px); hlavička panelu se smí zalomit (počet pod název, nikdy přes něj); dlouhý termín
  a dlouhý popisek v tabulce čísel mají druhý řádek (buňky řádku sdílejí řádky přes `subgrid`, čísla zůstanou v rovině);
- název projektu v levém menu je jen tak široký jako text (zbytek řádku patří řádku — vede jinam než název) a značka
  projektu (logo, písmeno, přesýpací hodiny prvního nastavení) v hlavičce zůstává: je to obsah, ne ozdoba;
- hlavička projektu na telefonu je nejvýš 64 px i ve scéně.
Kontrola před nasazením vzhledu: karta projektu (Teď) celá stránka při 1280, 1440, 1600, 1920 a 2200 px, nejen Přehled;
a `E2E_LOOK=<id> npm run e2e -- kokpit.spec.ts zpravy.spec.ts menu.spec.ts` — tyhle chyby našly až testy ve vzhledu.

## Panely stolu: nic se nepíše dvakrát (10. 12. 2026, zakladatel: „rozhodnutí asi 3×, z toho jednou není celé slovo vidět? to je hroznej slop“)

Platí pro Klubovnu i scény (`Desk.tsx`). Hlavička panelu říká název a počet; tělo je neopakuje:
- **K rozhodnutí**: počet a „N spěchají“ jsou v hlavičce. Velké číslo se slovem „rozhodnutí“ vedle hromádky i nápis
  „Rozhodnutí“ na horní kartě zmizely — karta má celou šířku a nese jen štítek naléhavosti a značku projektu.
- **Příští termín**: den a „dnes / zítra“ jsou na lístku; vedle názvu panelu se píšou jen ve složeném proužku na
  telefonu (`Panel` má na to `asideFolded` — údaj, který otevřený panel říká sám).
- **Od Clauda**: datum je na výstřižku, vedle názvu jen ve složeném proužku; „N nové“ zůstává vedle názvu a razítko
  „nové“ na výstřižku zmizelo.
Pravidlo pro další panely: co je vidět v těle, nepatří do hlavičky otevřeného panelu, a naopak.

## Řádek projektu v levém menu: název má celou šířku (10. 12. 2026, zakladatel: „ty dva indikátory vedle sebe jsou nešťastný“, „zkracují názvy projektů“)

Ve všech vzhledech. Vedle názvu projektu zůstal jediný ukazatel — nepřečtené zprávy (vlastní odkaz na Zprávy).
Tečka relace v menu není (od 10. 12. 2026, zakladatel: „není to zbytečná informace?“): jestli agent běží, říká
kontrolka v hlavičce projektu, a když neběží a něco na něj čeká, karta projektu v Přehledu. **Počet čekajících věcí** u projektu v panelu není (do 17. 12. 2026 byl odznakem na rohu ikony projektu; majitel ho
nechal odstranit — „upozornění na Teď nepotřebujeme“ — a na jeho místo přišla jantarová tečka čekající otázky,
`.proj-mark > .proj-ask`): názvu nebere žádnou šířku a ve sbaleném proužku vypadá stejně. Počet u Přehledu zůstává.
Dlouhý název se **zalomí na dva řádky** místo zkrácení třemi tečkami. Řádek „Přehled“ má svůj počet dál vpravo.
Hlídá `e2e/menu.spec.ts` (odznak leží v odkazu řádku, klik na něj jde tam, kam řádek).

## Scéna Noční stůl (10. 12. 2026, zakladatel: „out of the box… realně vypadající fotky a textury, přidáš prvky, nebudeš se držet constraints původního vzhledu“; po třech postavených: „atrium a noční stůl nasaď, ty jsou dobrý“; týž den večer: „atrium úplně vyhoď, to se mi vlastně vůbec nelíbí. ale noční stůl se ti povedl“)

Další vzhled v Nastavení → Vzhled → Styl. Není to přebarvení: je to **scéna** — fotografované díly, vlastní předměty
a vlastní místa pro panely. Klasický i Klubovna zůstávají, nic se nepřepíná samo.

- **Noční stůl** — kožený stůl v noci pod bankéřskou lampou. Čekající věci jsou horní list ze štosu papíru, tlačítka
  mosazné štítky, štítky „spěchá“ razítka, 14 dní mosazné pravítko, příští termín stolní kalendář, projekt kroužkový
  pořadač se záložkami; písmo nadpisů Newsreader (OFL).
- Postavené a neponechané: **Atrium** (budova ateliérů za soumraku, navigace jako pás nahoře) bylo den nasazené a
  zakladatel ho nechal odstranit celé — kdo ho měl zapnuté, vidí Klubovnu (neznámý vzhled se zahodí,
  `parseAppearance`). **Velín** (hardwarový pult s kazetami projektů, kontrolkami a ručičkovými měřáky) zakladatel
  nevybral — nasazený nebyl, celý je odložený na místní větvi `vzhled-velin`.

**Jak jsou udělané.** Koncepty vznikly s Gemini a ChatGPT (obecné zadání, žádná data majitele), obrázky nakreslil
ChatGPT (přes Codex CLI) — žádné převzaté fotografie ani loga; seznam souborů a jejich původ: `src/app/looks/ASSETS.md`.
Všechno, co nese text nebo stav (počty, lampičky, ručičky, názvy), je živé HTML a CSS nad obrázky — fotka je jen
materiál. Pravidlo ostrosti: obrázek se nikdy neukazuje větší, než jaký je (monitor zakladatele má 3 850 fyzických
bodů na šířku) — velké plochy jsou dlaždice nebo devítidílné rámy, drobné předměty výřezy.

**V kódu.** Scéna drží rozvržení Klubovny (stejné HTML, `Panel` v `Desk.tsx`) a přeskládá ho stylopisem:
`<html data-look="klubovna" data-tema="<id>">` (`lookAttrs` v `src/lib/look.ts`; `isDesk(look)` říká komponentám
„kresli stůl“). Každé pravidlo scény začíná `:root[data-look="klubovna"][data-tema="<id>"]`, takže na jiný vzhled
nedosáhne. Stylopis `src/app/looks/<id>.css`, obrázky a písma vedle něj v `src/app/looks/<id>/` s relativními adresami
(sestavení je pojmenuje podle obsahu a servíruje z `/_next/static/`, prohlížeč stahuje jen obrázky zvolené scény).
Cookie i účet si pamatují `<id>` scény. Hook pro měřáky: `.usage-bar` nese vedle `--fill` (procenta s jednotkou) i
`--n` (holé číslo) — ručička se z něj dá spočítat. Jak přidat další: komentář v `src/app/looks/index.css`.

Zadání zakladatele ke scénám: „hlavně ať to dobře funguje i na mobilu a je to kompaktní“.

**Po prvním nasazení (10. 12. 2026)** zakladatel v okně asi 1600 × 790 bodů: „je to nepřehledný, není to vůbec
kompaktní, koukej na to divně nevyužitý místo uprostřed dole a vpravo nahoře a hele jak nám stránka vyskakuje přes
menu… to pozadí by chtělo možná trochu rozmazat“; k Nočnímu stolu: „lepší ty číselníky a hlavně levý menu… ten font
vypadá hrozně lacině“, „jak se to musí to levý menu skrolovat“. Scény se původně ladily jen na 2200 × 1150
a 1280 × 900 — **každá scéna se posuzuje nejdřív na 1600 × 790.** Od té doby platí:
- Noční stůl: levé menu se při výšce okna pod 1000 px vejde bez skrolování (lampa jen přes roh, obsah od 92 px;
  při mnoha projektech skroluje jen seznam projektů). Řádky projektů jsou tichý text Newsreader 17 px na kůži, bez
  mosazných štítků a prostrkaných verzálek. Limity jsou dva číselníky 84 px (fotografovaný rámeček `gauge.webp`,
  stupnice, červené pole od 85 % a ručička z `--n` kreslené v CSS). Kroužky pořadače jsou pravidelná řada po 240 px.
  Kontrolka u názvu projektu nenese text (zakladatel: „proč tady píšeme Claude je u toho, když to má být jen v
  tooltipu“) — stav relace je nápověda kontrolky jako v Klubovně. Tlačítko „Odpovědět“ a palec „přečteno“ jsou
  světlé papírové kotoučky (tmavé z Klubovny na papíře rušily).

**Na telefonu** (do 719 px) je scéna úsporná: na první obrazovce Přehledu má být titulek a aspoň dvě až tři čekající
věci, na kartě Teď aspoň tři a půl.
- Noční stůl: kůže po stranách 7 px, papír 12 px, hlavička panelu jeden řádek 42 px, lampa zmenšená v rohu horní lišty
  (do stránky nezasahuje), obálka Nápadů se kreslí až od 1024 px (telefon její obrázky nestahuje).
- Tlačítka jsou kreslená 40 px vysoká, plocha pro prst zůstává 44 px. Scéna nesahá na odsazení horní a dolní lišty a
  pole zprávy (`env(safe-area-inset-*)`), nepoužívá `background-attachment: fixed` (pozadí je vrstva `position: fixed`).
- Velké fotografie mají verzi pro telefon (`*-tel.webp`, 1290 px) pod stejným dotazem na šířku. Adresy obrázků jen
  jako `url("./<id>/soubor")`: dovnitř `image-set()` sestavení adresy nepřepíše a obrázek se nenačte (hlídá test).
- Přepínač vzhledů (`.seg`) se na úzkém telefonu zalomí, místo aby přetekl.

**Co platí pro každou scénu** (a hlídá `e2e/sceny.spec.ts` na telefonu i počítači): červená = spěchá, jantarová =
dnes, zelená = Claude na tom dělá; text má kontrast ≥ 4,5 : 1; nic nepřetéká na šířku; řádek jde otevřít a odpověď
stisknout (scéna přes ně nic nepokládá); předměty stolu otevírají to, co znamenají; zprávu jde napsat; z Nastavení jde
přepnout zpět. Celou sadu scénářů lze pustit v kterékoli scéně: `E2E_LOOK=stul npm run e2e`.

## Vzhled Tabulka (10. 12. 2026, zakladatel chtěl vzhled, který naoko vypadá jako otevřený tabulkový procesor — „pro pracovníky v kanclu atd.“ —, podle otevřených tabulkových programů)

Další vzhled v Nastavení → Vzhled → Styl, anglicky „Spreadsheet“. Účel je **maskování**: ze dvou metrů má obrazovka
vypadat jako otevřený tabulkový procesor. Předlohou je obecné rozvržení okna otevřených tabulkových programů (titulní
pruh, řádek karet, panel nástrojů, řádek vzorců, písmena sloupců, čísla řádků, listy dole, stavový řádek). **Nic
převzatého**: žádné ikony, loga, názvy produktů ani stylopisy — všechny ikony jsou nakreslené v SVG v `Sheet.tsx`,
značka vzhledu je obecný zelený list s mřížkou (`SheetMark`, `public/tabulka.svg`).

**Na čem stojí.** Na HTML Klasického (`isDesk("tabulka")` je nepravda; `<html data-look="tabulka">` bez `data-tema`):
řádky seznamů se stanou řádky listu. Kolem stránky je vlastní rám, `src/components/app/Sheet.tsx`, kreslený jen v
tomto vzhledu; stylopis `src/app/looks/tabulka.css` (zdroj s každým pravidlem pod `:root[data-look="tabulka"]`).

Co je čím:

| Kokpit | v tabulce |
|---|---|
| Přehled a projekty (levé menu) | listy dole: „Přehled“ a jeden list na projekt s počtem čekajících a bublinou nepřečtených zpráv, „+“ = Přidat projekt, šipky posouvají pás listů; levé menu na počítači skryté, na telefonu zůstává jako vysouvací panel (první tlačítko titulního pruhu) |
| karty projektu (Teď, Zprávy, Úkoly…) | počítač: karty v zeleném řádku vedle „Soubor“ (`nav.tabs` přesunutý stylopisem); telefon: spodní lišta přestylovaná na listy |
| Obnovit, Nastavení, Odhlásit | tlačítka titulního pruhu (s nápovědou) a nabídka „Soubor“ (Přehled, Přidat projekt, Obnovit, Nastavení, Odhlásit) |
| nadpis stránky / řádek pod ukazatelem nebo s fokusem | řádek vzorců: odkaz na buňku (`B7`) a celý text; klik nebo fokus označí buňku silným rámečkem s úchytem |
| řádek seznamu | A = druh nebo zaškrtávátko, B = název, C = kdy a o čem (jeden řádek), D = odpověď, E = obrázek |
| spěchá / dnes / Claude na tom dělá | podmíněné formátování buněk A–B: světle červená s tmavě červeným textem / světle žlutá / světle zelená (`data-status` na `li.row`) |
| nadpisy skupin a sekcí | řádek záhlaví s šedou výplní |
| Zprávy | A = autor (`data-who` na `.msg-row`), B–C = text (moje zprávy světle modře), D = čas a stav, E = Odpovědět, F = přečteno; pole zprávy je editovaná buňka v šedém pruhu nad listy |
| Plán, Stav, Záznam, Termíny | tabulky: oblast · další krok · průběh · číslo; název · hodnota · měřák; ikona · co se stalo · čas; měsíc jako blok buněk |
| Čísla, Návrhy | ovládání v řádku, grafy a karty jako objekty položené na listu (rámeček bez stínu) |
| detail | boční panel u pravého okraje |
| stav relace, co čeká, limity | stavový řádek: „List 2 z 4“, stav agenta (na Přehledu „Běží n z m“), „Čeká: n“, „Spěchá: n“, oba limity jako pole stavového řádku (klik otevře podrobnosti) |
| přihlášení | dialog „Heslo“ nad prázdným listem (bez loga a názvu) |

**Čistá dekorace** (vše `aria-hidden`, nic z toho nejde zaměřit klávesnicí): panel nástrojů (písmo, velikost, B I U,
zarovnání, formát čísla…), písmena sloupců, čísla řádků (CSS čítač `xr`), prázdné řádky pod obsahem (`SheetFill`,
list nekončí prázdnem; na Zprávách mezi konverzací a polem zprávy, které tak zůstává dole), lupa ve stavovém řádku.

**Karta prohlížeče.** Dokud je Tabulka zapnutá, karta se jmenuje „Rozpis prací.ods“ (anglicky „Work schedule.ods“;
nepřečtené = hvězdička na začátku místo počtu) a ikona je zelený list (`generateMetadata` v `layout.tsx` a
`sheetIcon` v `App.tsx`, který při přepnutí vzhledu ikonu vymění a zase vrátí). Ikona a název nainstalované aplikace
(manifest, apple-touch-icon, `appleWebApp`) a odznak aplikace s počtem zůstávají — push a aplikace na ploše se nemění.
Stránka přihlášení má dál titulek „Přihlášení · Kokpit“.

**Háčky ve sdílených komponentách** (v jiných vzhledech bez účinku): `data-status` na řádku (`Rows.tsx`), `data-who`
na řádku zprávy (`Messages.tsx`), třída `page-narrow` na obalu Nastavení a Nového projektu (`Settings.tsx`),
`UsageMeter where="status"` (`Usage.tsx`), export `UnreadMsgs` (`Shell.tsx`), `SheetTop` / `SheetBottom` / `SheetFill`
v `App.tsx` a `SheetFill` ve Zprávách (mimo Tabulku vrací `null`).

**Udržování.** Co je jeden řádek listu, říkají dva seznamy, které musí být stejné: selektor čítače v `tabulka.css` a
`SHEET_LINES` v `Sheet.tsx` (z něj řádek vzorců počítá číslo řádku). Sloupce: A, B a D… mají pevné šířky v proměnných
(`--xa`, `--xcb`, `--xd`…), C bere zbytek; písmena sloupců i čáry buněk (`--xl-vl`) se kreslí ze stejných proměnných,
takže sedí při každé šířce. Hustota: řádek 25 px, text 13–14 px na počítači; na telefonu (pod 1024 px) dva sloupce
(A a B), co bylo v C a dál, jde pod název, řádky aspoň 44 px, titulní pruh 48 px, listy dole 44 px, se
`env(safe-area-inset-*)`. Písma jen systémová.

**Co platí a hlídá `e2e/tabulka.spec.ts`** (počítač i telefon): zapnutí v Nastavení, server vzhled vykreslí i s
neutrální kartou, rám je vidět a nezakrývá obsah, řádek jde otevřít a odpověď stisknout, projekty a karty se
přepínají, zpráva jde napsat a pole není pod spodním rámem, nic nepřetéká na šířku, „Soubor“ / vysouvací panel vedou
do Nastavení a odtud jde přepnout zpět na Klasický.

## Diktování zprávy (22. 12. 2026, majitel: „v Kokpitu budeme mít tlačítko na voice to text“)

- Mikrofon u pole zprávy (`Dictate.tsx`, `src/lib/dictate.ts`): rozpoznávání řeči prohlížeče (`SpeechRecognition`),
  bez klíče a bez serveru. Klepnutí začne poslouchat (červené, pulzuje), řečené se píše do pole za to, co tam bylo,
  druhé klepnutí nebo odeslání skončí. Jazyk podle jazyka Kokpitu (`cs-CZ` / `en-US`).
- Ukazuje se jen tam, kde prohlížeč opravdu diktuje (Chrome, Edge, Safari na iPhonu); v Opeře a bez rozhraní není.
- iPhone (22. 12. 2026, aplikace po pár slovech zamrzla): text se při každé události skládá znovu z celého seznamu
  výsledků (`spokenOf` — iPhone posílá výsledky opakovaně a souhrnně), do pole se píše nejvýš jednou za 150 ms, na
  telefonu se před poslechem schová klávesnice a vypnutí nečeká na rozpoznávač (po 800 ms ho utne).
- Kde prohlížeč diktovat neumí (Opera, chybí rozhraní), tlačítko zůstává (tlumenější) a klepnutí ukáže pod polem
  větu, co použít místo toho (zmizí sama po 6 s, klávesou nebo klepnutím jinam) — schované tlačítko majitele mátlo („kde je ten mikrofon“).
- Čtvercové tlačítko hned před „Odeslat“, na počítači i na telefonu (rada Astry: mikrofon u odeslání, vždy vidět).
  Místo na telefonu uvolnilo sloučení Model + Effort do jednoho štítku.

## Spodek levého panelu (22. 12. 2026, majitel: „není třeba mít žádný text u těch piktogramů dole“)

- Pod lištami spotřeby není popisek „Využito za týden“ ani šipka; podrobnosti otevře klepnutí na lišty.
- Zvuk zpráv · Nastavení · Odhlásit jsou tři ikony vedle sebe (`.rail-actions`, `.rail-act`), název jen jako tooltip
  a `aria-label`; ve sbaleném panelu pod sebou. Zapnutý / vypnutý zvuk ukazuje ikona a tooltip.

## Jeden štítek Model (22. 12. 2026, majitel: „Model a Effort můžou být jen jedno tlačítko Model, kde vše nastavíme“)

- `SettingsPair` je jeden štítek: ve výchozím stavu „Model“, jinak co platí („●● Opus · ▮▮▯ high“, „Auto · ▮▮▯ high“;
  úzká verze jen značky). Jedno menu: „Kdo to udělá“ (seznam s jednou větou pod „i“) a pod čarou Effort jako šest
  malých tlačítek 3 × 2. Volba platí hned a menu zůstane, aby šlo nastavit obojí najednou; zavře ho klepnutí vedle,
  Esc nebo „Hotovo“ (jen v listu na telefonu).
