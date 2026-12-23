# Kokpit

**Jeden panel na všechny tvoje projekty, který ti píšou tvoji AI agenti.** Claude (nebo Codex, nebo jakýkoli agent,
který umí spustit příkaz) každého projektu sem posílá, co potřebuje od tebe — rozhodnutí, úkoly, stav, čísla — a ty
odpovídáš jedním klepnutím z telefonu nebo počítače. Agent si odpověď vyzvedne a pokračuje.

*English: [README.md](README.md)*

![Přehled Kokpitu: co na tebe čeká napříč projekty](docs/img/overview.webp)

V Nastavení si vybereš ze čtyř vzhledů — nahoře výchozí Klubovna, níž Noční stůl a Tabulka (panel jako tabulkový soubor), k tomu prostý Klasický:

| Noční stůl | Tabulka |
|---|---|
| ![Noční stůl](docs/img/nocni-stul.webp) | ![Tabulka](docs/img/tabulka.webp) |

- **Teď** — všechno, co na tebe čeká napříč projekty, spěchající nahoře.
- **Rozhodnutí** — agent se zeptá, ty klepneš na volbu (nebo napíšeš vlastní); udělá jen to, co jsi vybral.
- **Zprávy** — tichý kanál s agentem projektu, u každé věci vidíš, jak práce jde.
- **Úkoly, plán, návrhy, termíny, dlaždice stavu, čísla s grafy, záznam** — u každého projektu karty, které si vybereš.
- **Sociální sítě** — pro projekt, který se stará o stránku: příspěvky, zprávy od lidí, skupiny, komentáře, poptávky
  a růst jako karty, na záložce počet nových, přepínač Facebook / Instagram.
- **Diktování zprávy** — mikrofon u pole zprávy (rozpoznávání řeči přímo v prohlížeči, bez klíče).
- **Kokpit je sám projektem.** Řekni Claudovi ve složce Kokpitu „udělej mi tmavě zelený vzhled“ nebo „schovej kartu
  Čísla“ — změní kód a nasadí. Kokpit roste tak, jak chceš ty.
- Upozornění (web push), instalace jako aplikace (iPhone, Android, počítač), česky i anglicky.

Jeden majitel, jedno heslo — a k němu volitelně druhý faktor, kód z aplikace v telefonu — a vlastní databáze.
Agenti mají token na projekt a vidí jen svůj projekt.

## Vlastní Kokpit (asi 15 minut)

Potřebuješ: účet na GitHubu, účet na [Vercelu](https://vercel.com) (stačí zdarma), na počítači Node 24 a Python 3.

1. **Fork a clone** tohohle repozitáře, pak v jeho složce:
   ```bash
   npm ci
   npm run setup          # zeptá se na heslo, vypíše tajemství pro krok 3
   ```
2. **Založ projekt na Vercelu** z forku a přidej databázi Postgres (Vercel → Storage → Neon). Nastaví `DATABASE_URL`.
3. **Vlož řádky z `npm run setup`** jako proměnné prostředí (Vercel → Settings → Environment Variables, Production):
   `KOKPIT_PASSWORD_HASH`, `KOKPIT_SESSION_SECRET`, `KOKPIT_VAPID_PUBLIC`, `KOKPIT_VAPID_PRIVATE`, `KOKPIT_LANG`,
   `KOKPIT_TZ`.
4. **Založ tabulky** — s adresou databáze z Vercelu (Storage → databáze → `DATABASE_URL_UNPOOLED`):
   ```bash
   DATABASE_URL_UNPOOLED='postgres://…' npm run db:migrate
   ```
5. **Nasaď** (Vercel → Deployments → Redeploy, nebo push do forku) a otevři svou adresu. Přihlas se.

Kokpit začíná jedním projektem: **Kokpit** samotným, s jedním úkolem — připojit Clauda ve složce Kokpitu. Udělej to
jako první (další oddíl); pak můžeš o změny Kokpitu žádat přímo v něm.

> Chceš, aby to nastavila AI? Otevři tuhle složku v Claude Code a řekni: *„Nastav mi vlastní Kokpit podle README.“*

## Připojit projekt

**Ze stránky** (Chrome nebo Edge na počítači): **Přidat projekt → Vybrat složku**. Projekt se jmenuje podle složky
a Kokpit do ní uloží malý soubor `.kokpit.json` (přidá ho do `.gitignore`). Spusť v ní libovolného agenta (Claude
Code, Codex, …) a řekni mu: *„Napoj se na Kokpit podle souboru .kokpit.json.“* Soubor odkazuje na návod k napojení
a klienta, které tvůj Kokpit veřejně podává na `/napojeni` a `/kokpit.py`.

**Ze složky** (jakýkoli prohlížeč, jakýkoli agent):
```bash
python3 -I /cesta/ke/kokpit/client/kokpit.py connect https://tvuj-kokpit.vercel.app
```
Vypíše odkaz a kód; odkaz otevři, zkontroluj kód a klepni na **Přidat projekt**. Token vznikne na tvém počítači
a nikam se nevypisuje.

Pak agenta projektu nauč s Kokpitem pracovat — nainstaluj skill (níž) nebo ho odkaž na
[`client/NAPOJENI.md`](client/NAPOJENI.md).

## Skill (Claude Code, Codex a další)

`skill/kokpit/` je skill pro agenta: kdy poslat rozhodnutí a kdy zprávu, jak hlásit průběh, jak bezpečně
vyzvednout tvou odpověď.

- **Claude Code:** `cp -r skill/kokpit ~/.claude/skills/` — pak v kterémkoli projektu: *„Připoj tenhle projekt ke Kokpitu.“*
- **Codex CLI:** `cp -r skill/kokpit ~/.agents/skills/`, pak jednou ve složce každého projektu
  `python3 -I ~/.agents/skills/kokpit/kokpit.py codex-setup` — hooky v `.codex/hooks.json` drží hlídače, který tvoje
  zprávy předává relaci Codexu (Codex 0.166 nebo novější; složku a hooky jednou potvrdíš).
- **Gemini CLI a další:** obsah `skill/kokpit/SKILL.md` vlož do `AGENTS.md` projektu (nebo `GEMINI.md`). Zapisují
  a čtou příkazem `pending` na začátku každého tahu; zpráva je neprobudí.

Agent s Kokpitem mluví jen přes `client/kokpit.py` (standardní knihovna Pythonu, nic dalšího).

## Odebrat projekt

Nastavení → projekt → **Odebrat z Kokpitu**. Zmizí a jeho token přestane platit; nic se nemaže a vrátíš ho pod
**Odebrané**. Složky projektu na disku se to nikdy netýká.

## Kolik to stojí

Kokpit je stavěný na bezplatné tarify: Vercel Hobby a bezplatnou databázi Neon, kterou Vercel nabízí. Spotřebovávají
je dvě věci (stropy z prosince 2026):

- **Požadavky.** Připojený agent se Kokpitu ptá každých 20 sekund, dokud je jeho relace otevřená — asi 160 000
  požadavků měsíčně, kdyby se nezavřela nikdy. Bezplatný tarif jich má 1 000 000 měsíčně: zhruba **šest agentů
  hlídajících nonstop**, nebo mnohem víc těch, kteří běží, jen když pracuješ.
- **Hodiny databáze.** Bezplatná databáze spí, když s ní nikdo nemluví, a má asi 400 hodin bdění měsíčně. Nečinní
  agenti ji nebudí: na jejich dotazy odpovídá cache Vercelu a k databázi se chodí jednou za hodinu. Vzhůru je, když
  se něco zapisuje a když je Kokpit otevřený a viditelný na obrazovce — hodiny denně nevadí, nástěnný displej,
  který se nevypíná, ano.

Nad to obě služby účtují podle spotřeby v placených tarifech. Poběží i jinde, kde jde hostovat Next.js s Postgresem;
tam chodí dotazy agentů do databáze (`KOKPIT_QUIET`, [`docs/vyvoj.md`](docs/vyvoj.md)).

## Soukromí a bezpečnost

Kokpit ukládá jen to, co agenti pošlou. Agenti mají zakázáno posílat hesla, tokeny, e-maily, telefony a obsah
soukromých zpráv, a pod tím pravidlem je filtr: klient neodešle a server neuloží text, který vypadá jako token, klíč
nebo heslo (známé tvary — není to důkaz). Tokeny se ukládají jen jako otisky; jeden token vidí jeden projekt.

Kdo se přihlásí, může úkolovat tvoje agenty — zapni si proto **druhý faktor** (Nastavení → Druhý faktor): každé
přihlášení pak chce heslo i šestimístný kód z aplikace s kódy (Hesla na iPhonu, Google Authenticator, …). Schovej si
deset záložních kódů, které ukáže; když je pryč telefon i kódy, vypne ho `npm run second-factor-off` (s adresou tvé
databáze). Podrobně:
[`docs/bezpecnost.md`](docs/bezpecnost.md).

## Vývoj

[`AGENTS.md`](AGENTS.md) (jak Kokpit měnit — čte ho i Claude v téhle složce), [`docs/vyvoj.md`](docs/vyvoj.md)
(lokální spuštění, testy), [`docs/api.md`](docs/api.md) (API).

Licence MIT — © 2026 Martin Baláž.
