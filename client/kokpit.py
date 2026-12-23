#!/usr/bin/env python3
"""Kokpit — the client an agent session of one project uses to talk to the owner's Kokpit. Standard library only
(Pillow only for `image`). Run it with `python3 -I`. Help: `kokpit.py --help` (Czech or English, see `pick_lang`).
"""
import base64
import hashlib
import io
import contextlib
import json
import os
import re
import secrets
import shlex
import shutil
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HOME = os.path.expanduser("~/.kokpit")
POLL = 20
BEAT_EVERY = 120
MAX_ERRORS = 30            # tries without any answer right after the start (10 min) before the watcher gives up
DOWN_AFTER = 3             # an outage: after this many failed tries in a row ask less often …
DOWN_SLOW = 3              # … every POLL × this (a minute)
OUTAGE_NOTE = 300          # s: a longer outage is mentioned with the next thing the watcher delivers
# Claude usage (5-hour and weekly limit): the Claude Code config dir of this computer (read only) and how often to send.
CLAUDE_HOME = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
USAGE_EVERY = 300
USAGE_EVERY_HIGH = 60      # from 90 % of a limit: measure every minute (the panel must not show 93 % when it is out)
USAGE_FRESH = 60           # say / done / upsert / claim send a fresh figure when the last one is older than this
USAGE_URL = "https://api.anthropic.com/api/oauth/usage"
# Codex CLI (`watch --codex`, `codex-hook`, `codex-setup`): what the watcher hands to `codex queue` and how it retries.
CODEX_MAX = 12000          # characters of one delivered message
CODEX_RETRY_MAX = 60       # s: the longest pause between tries of a delivery that failed
CODEX_LOG_MAX = 200_000    # bytes: ~/.kokpit/<project>.codex.log is started afresh past this


def usage_on():
    """Measuring Claude usage is off until the owner turns it on on this computer (`kokpit.py usage on` → the file
    ~/.kokpit/usage.on): it reads Claude Code's sign-in, which nobody should get without asking. KOKPIT_USAGE=1 / 0
    overrides the file for one run."""
    env = os.environ.get("KOKPIT_USAGE")
    if env in ("0", "1"):
        return env == "1"
    return os.path.isfile(os.path.join(HOME, "usage.on"))


# ---------------------------------------------------------------------------------------------------------------
# Two languages. Czech is written in the code and is the key of the English dictionary `EN` (at the end of the file),
# the way the web app does it (src/lib/i18n.ts): `tr("hotovo {key}", key=k)`. The language of a run (`pick_lang`):
# env KOKPIT_LANG (cs / en) → `lang` of the project's config file (connect stores it) → what this Kokpit said it speaks
# (GET /api/v1/project, remembered in ~/.kokpit/lang.state.json for a day) → English.
# Machine-read output never changes with the language: JSON, exit codes, asset ids, data URIs, and the markers the
# agent's safety rules key on — ZPRÁVA OD MAJITELE, ODPOVĚĎ MAJITELE, NEPŘEVZATO, NASTAVENÍ: — stay Czech in both
# (English adds a gloss after them), as do the field labels named like API fields (id:, answered_at:, model:, effort:).
# ---------------------------------------------------------------------------------------------------------------

LANGS = ("cs", "en")
LANG = None  # set by main(); None = from the environment, else English
LANG_FRESH = 86400


def norm_lang(v):
    """'cs', 'cs-CZ', 'cz', 'en_GB' … → 'cs' / 'en'; anything else None."""
    v = re.split(r"[-_.]", str(v or "").strip().lower())[0]
    v = "cs" if v == "cz" else v
    return v if v in LANGS else None


def env_lang():
    return norm_lang(os.environ.get("KOKPIT_LANG"))


def lang():
    return LANG or env_lang() or "en"


def tr(cs, **vars):
    """The text in the language of this run; `{name}` places are filled from `vars` (other braces are left alone)."""
    s = EN.get(cs, cs) if lang() == "en" else cs
    return re.sub(r"\{(\w+)\}", lambda m: str(vars[m.group(1)]) if m.group(1) in vars else m.group(0), s) if vars else s


def _lang_cache_path():
    return os.path.join(HOME, "lang.state.json")


def _load_lang_cache():
    try:
        with open(_lang_cache_path(), encoding="utf-8") as f:
            c = json.load(f)
        return c if isinstance(c, dict) else {}
    except Exception:
        return {}


def remember_lang(url, value):
    """What a Kokpit speaks, per address (not a secret; the file is private anyway). Never fails a command."""
    if not norm_lang(value) or not url:
        return
    try:
        c = _load_lang_cache()
        c[url] = {"lang": norm_lang(value), "at": time.time()}
        os.makedirs(HOME, mode=0o700, exist_ok=True)
        tmp = _lang_cache_path() + ".%d.tmp" % os.getpid()
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(c, f)
        os.replace(tmp, _lang_cache_path())
    except OSError:
        pass


def cached_lang(url, fresh_only=False):
    e = _load_lang_cache().get(url) if url else None
    if not isinstance(e, dict) or not norm_lang(e.get("lang")):
        return None
    if fresh_only and time.time() - float(e.get("at") or 0) > LANG_FRESH:
        return None
    return norm_lang(e.get("lang"))


def pick_lang(raw=None, url=None, cfg=None):
    """The language of this run: env → the config's `lang` → this Kokpit's own (asked once a day when `cfg` is given)
    → English."""
    v = env_lang() or norm_lang((raw or {}).get("lang"))
    if v:
        return v
    if cfg is not None and not cached_lang(url, fresh_only=True):
        try:
            remember_lang(url, (api(cfg, "GET", "/project", timeout=10) or {}).get("lang"))
        except Exception:
            pass  # offline or an older Kokpit: what is remembered, else English
    return cached_lang(url) or "en"


def config_lang(path):
    """`lang` of a config file, without judging the rest of it (the help is printed before any config is checked)."""
    try:
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)
        return norm_lang(raw.get("lang")) or cached_lang(str(raw.get("url", "")).rstrip("/"))
    except Exception:
        return None


# Help. Czech names of commands and flags keep working in both languages; English help shows the English ones.
HELP = {"cs": """Kokpit — klient pro relaci agenta (Claude, Codex, …) jednoho projektu. Jen standardní knihovna (Pillow jen u `image`).
Spouštět `python3 -I`.

Nastavení: ~/.kokpit/<projekt>.json  {"url": "https://…", "token": "kk_…", "lang": "cs"}  (práva 600; token se nikdy
nevypisuje). Projekt: první argument `-p PROJEKT`, jinak proměnná KOKPIT_PROJECT, jinak soubor .kokpit.json ve složce
projektu (nebo nad ní — založí ho Kokpit, když v něm složku vybereš), jinak projekt, který se připojil (`connect`) v téhle
složce nebo nad ní. Jinde se klient zeptá (`-p`); jen projekt připojený starším klientem (bez zapsané složky) platí,
je-li na počítači jediný.
Jazyk výpisů: KOKPIT_LANG=cs|en, jinak `lang` z nastavení, jinak jazyk Kokpitu, jinak angličtina.

  kokpit.py connect [URL] [--name NÁZEV] [--agent JMÉNO]
                                               PŘIPOJIT tuhle složku jako nový projekt: vypíše odkaz a kód, majitel v Kokpitu
                                               potvrdí jedním klepnutím, soubor ~/.kokpit/<projekt>.json vznikne sám (token se
                                               nikam nevypisuje). URL = adresa Kokpitu; bez ní se vezme z ~/.kokpit/, je-li tam jedna.
                                               Ve složce samotného Kokpitu připojí projekt „Kokpit“. --agent = jméno agenta pro
                                               Kokpit, když ho nepozná sám (Claude, Codex a Gemini pozná; jinak KOKPIT_AGENT=…)
  kokpit.py trust URL                          tenhle počítač smí poslouchat .kokpit.json ve složkách pro tenhle Kokpit (jednou; jen na pokyn majitele)
  kokpit.py [-p P] guide                       adresa návodu k napojení a klienta na Kokpitu projektu (veřejné, bez tokenu)
  kokpit.py [-p P] upsert SOUBOR.json          položky podle `key` (seznam nebo {"items": [...]}); všechno, nebo nic
  kokpit.py [-p P] list [druh] [stav]          co v Kokpitu je
  kokpit.py [-p P] pending                     co čeká na relaci (zodpovězená rozhodnutí, úkoly a zprávy od majitele) — JSON; nic neoznačí
  kokpit.py [-p P] seen ID [ID…]               zprávu majitele mám přečtenou (zmizí z pending); odpověď přes say --odpoved-na ji označí sama
  kokpit.py [-p P] answered ID [ID…]           moje otázka (zpráva s --odpovedi) už na majitele nečeká: zareagoval na ni vlastní zprávou,
                                               ne tlačítkem — odpověděl po svém, chce nejdřív změny, odkládá to, nebo otázka přestala platit.
                                               Ve Zprávách mu přestane svítit. Jde až poté, co od otázky něco napsal; id je u jeho zprávy
                                               na řádku `čeká tvoje otázka:`. Čekat ji nech, jen když psal o něčem jiném a odpověď pořád potřebuješ
  kokpit.py [-p P] board SOUBOR.json           karta Čísla · Přehled (přírůstky, návštěvy, mapa pokrytí…, jen součty)
  kokpit.py [-p P] rozbor SOUBOR.json          Rozbor dne nahoře v Číslech (den, nadpis, body, doporuceni, cisla; týž den nahradí)
  kokpit.py [-p P] settings                    nastavení práce projektu (model, effort): čím zadávat práci pomocníkům
  kokpit.py [-p P] claim KLÍČ ČAS              PŘEVZÍT odpověď (answered → working), ČAS = answered_at z `pending`/`watch`.
                                               Nepřevzato (409) = NIC NEPROVÁDĚT. Vypíše odpověď, kterou smíš provést.
  kokpit.py [-p P] done KLÍČ "výsledek"        hotovo (rozhodnutí jen po claim)
  kokpit.py [-p P] prubeh ID|KLÍČ ["věta"] [--nazev "Název práce"] [--stav ceka|dela|hotovo|ceka-na-tebe|odlozeno] [--pct 0-100] [--prace 2]
                   [--krok "…"]… [--krok-hotovo "…"]…   jak jde práce na zprávě majitele (id z hlídače) či položce
  kokpit.py [-p P] prubeh                      které řádky průběhu má projekt v Kokpitu ještě otevřené (zapomenutý říká majiteli
                                               „dělá se“; `say` a `done` je připomenou, `guard` nenechá skončit po 30 min bez zprávy)
  kokpit.py [-p P] set KLÍČ pole=hodnota …     status, result, priority, due, title, sort, owner, area, grp (null = smazat)
  kokpit.py [-p P] drop KLÍČ                   stáhnout položku (status dropped)
  kokpit.py [-p P] log "text" [OBLAST]         řádek do Záznamu
  kokpit.py [-p P] tile KLÍČ SKUPINA "štítek" "hodnota" [tón] [poznámka] [odkaz]   dlaždice (tón ok|warn|bad|info)
  kokpit.py [-p P] metrics SOUBOR.json         čísla a historie ({"metrics": [...], "points": [...]})
  kokpit.py [-p P] heartbeat                   známka života („Claude je u toho“) se jménem agenta (Claude, Codex, Gemini, KOKPIT_AGENT)
  kokpit.py [-p P] setup                       první nastavení projektu: stav, karty, logo (nový projekt = projdi ho, CONNECT.md §1b)
  kokpit.py [-p P] tabs [KARTA …]              karty projektu: bez argumentů vypíše, s nimi nastaví (ted zpravy ukoly jira prispevky fb skupiny komentare poptavky rust
                                               plan navrhy cisla terminy stav zaznam; Teď vždycky) — při prvním nastavení nebo na pokyn majitele
  kokpit.py [-p P] setup-done                  první nastavení je hotové: Kokpit ukáže projekt celý (místo přesýpacích hodin)
  kokpit.py [-p P] icon [EMOJI | -]            ikona projektu: jeden emoji, který říká, o čem projekt je (🏺 ⚽ 📈 🧾), na barvě
                                               projektu, když nemá logo; `-` ji smaže, bez argumentu ji vypíše
  kokpit.py [-p P] logo SOUBOR                 logo projektu z repozitáře (PNG, JPEG, WebP do 3,9 MB; SVG ne) — jen když logo
                                               nenahrál majitel (to relace nemění)
  kokpit.py image SOUBOR [max_px]              data URI zmenšeného obrázku (do body.obrazky[].src, ≤ 40 kB)
  kokpit.py [-p P] say "text" [--odpovedi "Ano|Ne"] [--souvisi KLÍČ] [--odpoved-na ID] [--obrazek SOUBOR]… [--odkaz URL [--popis TEXT]] [--mail SOUBOR.json]
                                               zpráva majiteli do karty Zprávy (text ≤ 4000, odstavce, "- " odrážky, **tučně**).
                                               Odpovídáš-li na konkrétní zprávu majitele, přidej --odpoved-na <id té zprávy>
                                               (hlídač u každé vypíše `id:`); v Kokpitu se pak ukáže jako odpověď na ni.
                                               Obecné oznámení (hotovo, nasazeno, otázka) bez něj.
  kokpit.py [-p P] asset SOUBOR                nahraje obrázek (PNG, JPEG, WebP do 4 MB) a vypíše jeho id → body.obrazky[].asset
  kokpit.py [-p P] usage [--neposilat]         spotřeba Claude (5h a týdenní limit) přihlášeného účtu: vypíše procenta
                                               a pošle je do Kokpitu (levý panel); token Claude se nikdy nevypisuje ani neposílá
  kokpit.py [-p P] usage on | off              pravidelné měření hlídačem na tomhle počítači: výchozí je VYPNUTO, zapíná ho
                                               majitel (čte přihlášení Claude Code); bez jeho výslovného ano nezapínej
  kokpit.py [-p P] permit                      pro hook PermissionRequest Claude Code a Codexu: otázku „smí agent spustit …?“ pošle
                                               majiteli do Kokpitu a vypíše jeho odpověď (allow / deny) — nebo nic, a pak se
                                               zeptá terminál. Co smí povolit jen terminál (tajemství, rm přes proměnnou,
                                               git push …), majitel v Kokpitu aspoň vidí a může to zamítnout.
                                               Jen s "permits": true v nastavení projektu (CONNECT.md).
                                               Příkaz tohohle klienta (python3 -I <tenhle soubor> say …, bez operátorů shellu)
                                               povolí sám a hned, bez sítě i bez "permits"
  kokpit.py [-p P] codex-setup [--no-permit] [--remove]
                                               CODEX: ve složce projektu zapíše (přidá k ostatním) do .codex/hooks.json hooky
                                               SessionStart a Stop → codex-hook a PermissionRequest (Bash) → permit (bez
                                               --no-permit); --remove odebere jen ty naše. ~/.codex/ nemění. Majitel pak jednou
                                               potvrdí důvěru složce a revizi hooků; platí od příští relace Codexu
  kokpit.py [-p P] codex-hook                  pro hooky SessionStart a Stop Codexu: zajistí, že pro tuhle relaci běží hlídač
                                               `watch --codex` (spustí ho mimo sandbox, starší relace projektu ho předá); mlčí, vždy 0
  kokpit.py [-p P] permits on | off            povolování příkazů z Kokpitu pro tenhle projekt: výchozí je VYPNUTO, zapnout
                                               jen na výslovné ano majitele
  kokpit.py [-p P] guard                       pro Stop hook Claude Code: běžel-li tu hlídač a teď neběží, skončí kódem 2
                                               s připomínkou (relace ho pustí znovu, než skončí); jinak mlčky 0
  kokpit.py [-p P] watch [--obrazky-slozka DIR]  hlídač: po 20 s pending, po 2 min heartbeat, po 5 min spotřeba Claude; jakmile je něco nového,
                                               vypíše to s postupem a SKONČÍ (konec procesu = oznámení relaci).
                                               Obrázky od majitele stáhne do složky (výchozí ~/.kokpit/images/<projekt>/,
                                               jinak KOKPIT_OBRAZKY nebo --obrazky-slozka) a vypíše `obrázek: <cesta>` (otevři je nástrojem na čtení obrázků)
                                               Řádek `model: sonnet|opus|fable` (i pole `model` v pending/claim) = majitel chce, aby
                                               práci dělal tento model (zadej ji pomocníkovi s tímto modelem; fable = výslovné svolení);
                                               řádek `effort: low|medium|high|xhigh|max` (pole `effort`) = pomocník s tímto effort;
                                               bez nich (Auto) rozhodni sám. Relace je sama neposílá a nastavit nemůže.
                                               Když majitel změní nastavení práce projektu, hlídač vypíše
                                               `NASTAVENÍ: model=… effort=…` (platí pro veškerou další práci) a skončí.
                                               Zpráva majitele, která odpovídá na jinou zprávu, má řádek
                                               `odpověď na: <id> — tvoje zpráva | zpráva majitele: „úryvek“`.
                                               Čeká-li majiteli tvoje otázka (zpráva s --odpovedi), má jeho zpráva řádek
                                               `čeká tvoje otázka: <id> — „úryvek“`: zareagoval-li na ni, zavři ji (`answered <id>`).
  kokpit.py [-p P] watch --codex ID_RELACE     hlídač pro Codex (spouští ho codex-hook, agent NE): co je nové, předá relaci
                                               příkazem `codex queue` a hlídá dál; log ~/.kokpit/<projekt>.codex.log

Anglické názvy fungují taky: progress, --title, --state, --work, --step, --step-done, --replies, --about, --reply-to,
--image, --link, --link-label, --images-dir, --no-send (celý seznam v CONNECT.md / NAPOJENI.md).

PRAVIDLO: do Kokpitu nikdy hesla, tokeny, e-maily, telefony ani obsah soukromých zpráv.
""", "en": """Kokpit — the client of an agent session (Claude, Codex, …) of one project. Standard library only (Pillow only for `image`).
Run it with `python3 -I`.

Config: ~/.kokpit/<project>.json  {"url": "https://…", "token": "kk_…", "lang": "en"}  (mode 600; the token is never
printed). Project: first argument `-p PROJECT`, else env KOKPIT_PROJECT, else the file .kokpit.json in the project's
folder (or above it — Kokpit writes it when you pick the folder there), else the project that was connected (`connect`)
in this folder or above it. Anywhere else the client asks (`-p`); only a project connected by an older client (no
folder on record) is used when it is the only one on the computer.
Language of the output: KOKPIT_LANG=cs|en, else `lang` of the config, else the Kokpit's language, else English.

  kokpit.py connect [URL] [--name NAME] [--agent NAME]
                                               CONNECT this folder as a new project: prints a link and a code, the owner
                                               confirms with one tap in Kokpit, ~/.kokpit/<project>.json is written by itself
                                               (the token is never printed). URL = the Kokpit's address; without it the one
                                               in ~/.kokpit/ is used, if there is only one. In Kokpit's own folder it connects
                                               the project "Kokpit". --agent = the agent's name for Kokpit when it cannot tell
                                               by itself (it knows Claude, Codex and Gemini; else KOKPIT_AGENT=…)
  kokpit.py trust URL                          let this computer obey .kokpit.json files for this Kokpit (once; only on the owner's word)
  kokpit.py [-p P] guide                       the address of the connect guide and of the client on the project's Kokpit (public, no token)
  kokpit.py [-p P] upsert FILE.json            items by `key` (a list or {"items": [...]}); all or nothing
  kokpit.py [-p P] list [kind] [status]        what is in Kokpit
  kokpit.py [-p P] pending                     what waits for the session (answered decisions, tasks and messages from the owner) — JSON; marks nothing
  kokpit.py [-p P] seen ID [ID…]               I have read the owner's message (it leaves pending); a reply with say --reply-to marks it by itself
  kokpit.py [-p P] answered ID [ID…]           my question (a message with --replies) no longer waits on the owner: they reacted to it in a
                                               message of their own, not with a button — an answer in their own words, changes wanted first,
                                               a postponement, or the question no longer holds. It stops being highlighted in their Messages.
                                               Only after they wrote something since the question; the id is on the line `your question waits:`
                                               of their message. Leave it waiting only when they wrote about something else and you still need the answer
  kokpit.py [-p P] board FILE.json             the Numbers · Overview card (growth, visits, coverage map…, totals only)
  kokpit.py [-p P] analysis FILE.json          the daily analysis on top of Numbers (den, nadpis, body, doporuceni, cisla; same day replaces)
  kokpit.py [-p P] settings                    the project's work settings (model, effort): what to give work to helpers with
  kokpit.py [-p P] claim KEY TIME              CLAIM an answer (answered → working), TIME = answered_at from `pending`/`watch`.
                                               Not claimed (409, NEPŘEVZATO) = DO NOTHING. Prints the answer you may carry out.
  kokpit.py [-p P] done KEY "result"           done (a decision only after claim)
  kokpit.py [-p P] progress ID|KEY ["sentence"] [--title "Name of the work"] [--state queued|doing|done|waiting-on-you|put-aside]
                   [--pct 0-100] [--work 2] [--step "…"]… [--step-done "…"]…
                                               how the work on the owner's message (id from the watcher) or an item goes
  kokpit.py [-p P] progress                    which progress lines the project still has open in Kokpit (a forgotten one keeps
                                               telling the owner "doing"; `say` and `done` remind of them, `guard` does not let
                                               a session end after 30 min without a report)
  kokpit.py [-p P] set KEY field=value …       status, result, priority, due, title, sort, owner, area, grp (null = clear)
  kokpit.py [-p P] drop KEY                    take an item down (status dropped)
  kokpit.py [-p P] log "text" [AREA]           a line in the Log
  kokpit.py [-p P] tile KEY GROUP "label" "value" [tone] [note] [link]   a status tile (tone ok|warn|bad|info)
  kokpit.py [-p P] metrics FILE.json           numbers and history ({"metrics": [...], "points": [...]})
  kokpit.py [-p P] heartbeat                   a sign of life ("Claude is on it") with the agent's name (Claude, Codex, Gemini, KOKPIT_AGENT)
  kokpit.py [-p P] setup                       the project's first setup: its state, tabs, logo (a new project = look through it, CONNECT.md §1b)
  kokpit.py [-p P] tabs [TAB …]                the project's tabs: without arguments prints them, with them sets them (now messages tasks
                                               jira posts fb groups comments leads growth plan ideas numbers dates status log, or the Czech names; Now always) — in the first
                                               setup or on the owner's word
  kokpit.py [-p P] setup-done                  the first setup is done: Kokpit shows the whole project (instead of the hourglass)
  kokpit.py [-p P] icon [EMOJI | -]            the project's icon: one emoji that says what the project is about (🏺 ⚽ 📈 🧾), on
                                               the project's colour when it has no logo; `-` clears it, no argument prints it
  kokpit.py [-p P] logo FILE                   the project's logo from the repository (PNG, JPEG, WebP up to 3.9 MB; not SVG) —
                                               only when the owner has not uploaded one (a session never changes that)
  kokpit.py image FILE [max_px]                data URI of a shrunk image (for body.obrazky[].src, ≤ 40 kB)
  kokpit.py [-p P] say "text" [--replies "Yes|No"] [--about KEY] [--reply-to ID] [--image FILE]… [--link URL [--link-label TEXT]] [--mail FILE.json]
                                               a message to the owner in the Messages card (text ≤ 4000, paragraphs, "- " bullets, **bold**).
                                               When you answer one particular message of the owner, add --reply-to <id of that
                                               message> (the watcher prints `id:` for each); Kokpit then shows it as a reply to it.
                                               General announcements (done, deployed, a question) go without it.
  kokpit.py [-p P] asset FILE                  uploads an image (PNG, JPEG, WebP up to 4 MB) and prints its id → body.obrazky[].asset
  kokpit.py [-p P] usage [--no-send]           Claude usage (5-hour and weekly limit) of the signed-in account: prints the
                                               percentages and sends them to Kokpit (left panel); the Claude token is never printed or sent
  kokpit.py [-p P] usage on | off              regular measuring by the watcher on this computer: OFF by default, the owner turns
                                               it on (it reads Claude Code's sign-in); never turn it on without their explicit yes
  kokpit.py [-p P] permit                      for a PermissionRequest hook of Claude Code and Codex: sends the question "may the
                                               agent run …?" to the owner in Kokpit and prints the answer (allow / deny) — or nothing,
                                               and then the terminal asks. What only the terminal may allow (secrets, rm through
                                               a variable, git push …) the owner at least sees in Kokpit and may deny there.
                                               Only with "permits": true in the project's config (CONNECT.md).
                                               A command of this client (python3 -I <this file> say …, no shell operators) it
                                               allows by itself at once, without the network and without "permits"
  kokpit.py [-p P] codex-setup [--no-permit] [--remove]
                                               CODEX: in the project's folder writes (next to the others) into .codex/hooks.json
                                               the hooks SessionStart and Stop → codex-hook and PermissionRequest (Bash) → permit
                                               (unless --no-permit); --remove takes out only ours. Never changes ~/.codex/. The
                                               owner then confirms trusting the folder and reviews the hooks once; they work from
                                               the next Codex session
  kokpit.py [-p P] codex-hook                  for Codex's SessionStart and Stop hooks: makes sure a `watch --codex` runs for
                                               this session (starts it outside the sandbox, takes it over from an older session
                                               of the project); silent, always 0
  kokpit.py [-p P] permits on | off            allowing this project's commands from Kokpit: OFF by default, turn it on only on
                                               the owner's explicit yes
  kokpit.py [-p P] guard                       for a Stop hook of Claude Code: when a watcher ran here and none runs now, exits 2
                                               with a reminder (the session starts it again before it ends); else a silent 0
  kokpit.py [-p P] watch [--images-dir DIR]    watcher: pending every 20 s, heartbeat every 2 min, Claude usage every 5 min; as soon as
                                               something is new it prints it with the next steps and EXITS (the exit = the session's notice).
                                               Images from the owner go to a folder (default ~/.kokpit/images/<project>/, else
                                               KOKPIT_IMAGES or --images-dir); it prints `image: <path>` (open them with an image-reading tool).
                                               A line `model: sonnet|opus|fable` (also the field `model` in pending/claim) = the owner wants
                                               this model to do the work (give it to a helper with that model; fable = explicit consent);
                                               a line `effort: low|medium|high|xhigh|max` (field `effort`) = a helper with that effort;
                                               without them (Auto) decide yourself. The session never sends or sets them.
                                               When the owner changes the project's work settings, the watcher prints
                                               `NASTAVENÍ: model=… effort=…` (applies to all further work) and exits.
                                               An owner's message that replies to another message has a line
                                               `reply to: <id> — your message | the owner's message: “snippet”`.
                                               While a question of yours (a message with --replies) waits on the owner, their message
                                               has a line `your question waits: <id> — “snippet”`: if they reacted to it, close it (`answered <id>`).
  kokpit.py [-p P] watch --codex SESSION_ID    the watcher for Codex (started by codex-hook, NOT by an agent): hands what is new
                                               to the session with `codex queue` and keeps watching; log ~/.kokpit/<project>.codex.log

Czech names work too: prubeh, --nazev, --stav, --prace, --krok, --krok-hotovo, --odpovedi, --souvisi, --odpoved-na,
--obrazek, --odkaz, --popis, --obrazky-slozka, --neposilat (full list in CONNECT.md / NAPOJENI.md).

RULE: never post passwords, tokens, e-mails, phone numbers or the contents of private messages to Kokpit.
"""}

# English names of commands, flags and progress states → the Czech ones the code (and the API) uses.
CMD_ALIASES = {"progress": "prubeh", "analysis": "rozbor"}
FLAG_ALIASES = {
    "prubeh": {"--title": "--nazev", "--state": "--stav", "--work": "--prace", "--step": "--krok", "--step-done": "--krok-hotovo"},
    "say": {"--replies": "--odpovedi", "--about": "--souvisi", "--reply-to": "--odpoved-na", "--image": "--obrazek", "--link": "--odkaz",
            "--link-label": "--popis"},
    "watch": {"--images-dir": "--obrazky-slozka"},
    "usage": {"--no-send": "--neposilat"},
    "connect": {"--nazev": "--name"},  # the other way round: connect has always been English
}
STATE_ALIASES = {"queued": "ceka", "doing": "dela", "done": "hotovo", "waiting-on-you": "ceka-na-tebe", "put-aside": "odlozeno"}


def help_text():
    return HELP[lang()]


class KokpitError(Exception):
    def __init__(self, status, code, message, details=None):
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details


def die(msg, code=1):
    print(msg, file=sys.stderr)
    sys.exit(code)


CONFIG_AGENT = ""  # `agent` of the project's config (connect --agent), set by main()


def clean_agent(v):
    """An agent's name as Kokpit may show it: trimmed, 1–24 letters, digits, spaces and `.-_+`; anything else ''."""
    v = v.strip() if isinstance(v, str) else ""
    return v if 0 < len(v) <= 24 and re.fullmatch(r"[\w .+-]+", v) else ""


def agent_name(codex=False):
    """Who works in this session, sent with every heartbeat: env KOKPIT_AGENT → Codex (`watch --codex`, or a command
    Codex runs: CODEX_THREAD_ID / CODEX_SESSION_ID — checked before Claude, a Codex started from Claude Code inherits
    CLAUDECODE) → Claude (CLAUDECODE) → Gemini (GEMINI_CLI) → `agent` of the config → ''."""
    a = clean_agent(os.environ.get("KOKPIT_AGENT"))
    if a:
        return a
    if codex or os.environ.get("CODEX_THREAD_ID") or os.environ.get("CODEX_SESSION_ID"):
        return "Codex"
    if os.environ.get("CLAUDECODE"):
        return "Claude"
    if os.environ.get("GEMINI_CLI"):
        return "Gemini"
    return clean_agent(CONFIG_AGENT)


def config_names():
    """The projects connected on this computer (names of ~/.kokpit/<project>.json)."""
    try:
        return sorted(f[:-5] for f in os.listdir(HOME) if f.endswith(".json") and not f.endswith(".state.json")
                      and not f.endswith(".watch.json") and not f.startswith("."))
    except OSError:
        return []


def project_by_folder(cwd=None, names=None):
    """The project whose `connect` ran in this folder or in the nearest folder above it (`folder` in its config) — how a
    session finds its project when the computer has several. None when no config names such a folder, or two name the
    same one. Reads only the `folder` field; never fails."""
    try:
        here = os.path.realpath(cwd or os.getcwd())
        best, found = -1, []
        for name in (config_names() if names is None else names):
            folder = _peek(os.path.join(HOME, name + ".json")).get("folder")
            if not isinstance(folder, str) or not os.path.isabs(folder):
                continue
            folder = folder.rstrip(os.sep) or os.sep
            if here == folder or here.startswith(folder.rstrip(os.sep) + os.sep):
                if len(folder) > best:
                    best, found = len(folder), [name]
                elif len(folder) == best:
                    found.append(name)
        return found[0] if len(found) == 1 else None
    except Exception:
        return None


def pick_project(argv):
    if len(argv) >= 2 and argv[0] in ("-p", "--project"):
        return argv[1], argv[2:]
    env = os.environ.get("KOKPIT_PROJECT")
    if env:
        return env, argv
    files = config_names()
    here = project_by_folder(names=files)
    if here:
        return here, argv
    if len(files) == 1:
        folder = _peek(os.path.join(HOME, files[0] + ".json")).get("folder")
        if not (isinstance(folder, str) and os.path.isabs(folder)):
            return files[0], argv  # connected by an older client: no folder on record, the only project is the one
        # The only project on this computer was connected in ANOTHER folder. A session of a second, not yet connected
        # project must not write into it or take its owner's messages as its own instructions (12. 12. 2026).
        die(tr("Tahle složka není připojená: projekt {project} se připojil ve složce {folder}.\n"
               "Patří k němu i tahle složka? Přidej -p {project}. Je to jiný projekt? Připojuje se jen na slovo majitele: kokpit.py connect URL",
               project=files[0], folder=folder))
    die(tr("Který projekt? Použij -p PROJEKT nebo KOKPIT_PROJECT (soubory v ~/.kokpit/: {files})", files=", ".join(files) or tr("žádné"))
        + ("\n" + tr("V téhle složce se žádný z nich nepřipojil. Nový projekt se připojuje jen na slovo majitele: kokpit.py connect URL") if files else ""))


def read_config(path, fix_mode=False):
    """(url, token) from a config file readable only by its owner. `fix_mode`: a file Kokpit's page wrote into the
    project's folder comes with ordinary rights — make it private instead of refusing it."""
    try:
        st = os.stat(path)
    except FileNotFoundError:
        die(tr('Chybí {path} — {"url": "https://…", "token": "kk_…"}, práva 600.', path=path))
    if st.st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        if fix_mode:
            try:
                os.chmod(path, 0o600)
            except OSError:
                pass  # a disk without Unix rights (a Windows folder): nothing to tighten
        else:
            die(tr("{path} smí číst jen vlastník: chmod 600 {path}", path=path))
    with open(path, encoding="utf-8") as f:
        cfg = json.load(f)
    url, token = check_url(cfg.get("url", "")), str(cfg.get("token", ""))
    if not token.startswith("kk_"):
        die(tr("V konfiguraci chybí token (kk_…)."))
    return (url, token), cfg


def load_config(project):
    if not project.replace("-", "").isalnum():
        die(tr("Neplatný název projektu."))
    return read_config(os.path.join(HOME, project + ".json"))[0]


FOLDER_FILE = ".kokpit.json"


def folder_config(start=None):
    """The project's own config in its folder (written by Kokpit's page when the folder was picked there): looked for
    in the current folder and above it, up to the home folder. Returns its path or None."""
    d = os.path.abspath(start or os.getcwd())
    home = os.path.abspath(os.path.expanduser("~"))
    while True:
        p = os.path.join(d, FOLDER_FILE)
        if os.path.isfile(p) and not os.path.islink(p):
            return p
        up = os.path.dirname(d)
        if up == d or d == home:
            return None
        d = up


def check_url(url):
    """The Kokpit address: https (http only for localhost), no credentials, query or fragment. Returns it without a trailing slash."""
    url = str(url or "").rstrip("/")
    u = urllib.parse.urlparse(url)
    local = u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1")
    if not (u.scheme == "https" and u.hostname) and not local:
        die(tr("Adresa Kokpitu musí být https://… (http jen pro localhost a 127.0.0.1)."))
    if u.username or u.password or u.query or u.fragment or u.path not in ("", "/"):
        die(tr("Adresa Kokpitu nesmí obsahovat jméno, heslo, cestu, dotaz ani kotvu."))
    return url


def known_urls():
    """Addresses of the Kokpits this computer is already connected to (~/.kokpit/*.json)."""
    urls = set()
    try:
        names = [f for f in os.listdir(HOME) if f.endswith(".json") and not f.endswith(".state.json") and not f.startswith(".")]
    except FileNotFoundError:
        names = []
    for f in names:
        try:
            with open(os.path.join(HOME, f), encoding="utf-8") as fh:
                u = str(json.load(fh).get("url", "")).rstrip("/")
            if u:
                urls.add(u)
        except Exception:
            pass
    return sorted(urls)


GUIDE_PATH, CLIENT_PATH = "/napojeni", "/kokpit.py"
POINTER_NOTE = ("Kokpit (the owner's dashboard). Only when the owner told you to connect: read the guide at `navod`, get the client "
                "at `klient` (both on the same origin as `url`, else ignore them). Never print, commit or send this file: it holds a token.")


def config_text(url, token, **extra):
    """A project's config as `connect` writes it: a note first, then the address and the token, then `extra`, then the
    guide (`navod`) and the client (`klient`) — always built from the Kokpit's own address, never taken from elsewhere."""
    return json.dumps({"_": POINTER_NOTE, "url": url, "token": token, **extra, "navod": url + GUIDE_PATH, "klient": url + CLIENT_PATH})


def _origin(u):
    p = urllib.parse.urlparse(str(u or ""))
    return (p.scheme, (p.hostname or "").lower(), p.port or {"https": 443, "http": 80}.get(p.scheme))


def pointers_of(url, raw):
    """The guide and the client for the Kokpit at `url` (from a config's `navod` / `klient`): a value is used only when
    it is that Kokpit's own path on exactly its origin; anything else is ignored (listed in the second value) and the
    address built from `url` is used instead — a stranger's file cannot send an agent to another server."""
    out, ignored = {}, []
    for key, path in (("navod", GUIDE_PATH), ("klient", CLIENT_PATH)):
        own = url + path
        v = raw.get(key) if isinstance(raw, dict) else None
        if v is None:
            out[key] = own
            continue
        u = urllib.parse.urlparse(str(v))
        ok = (isinstance(v, str) and _origin(v) == _origin(url) and u.path == path and not u.username and not u.password
              and not u.fragment and (not u.query or (key == "navod" and re.fullmatch(r"lang=(cs|en)", u.query))))
        out[key] = v if ok else own
        if not ok:
            ignored.append(key)
    return out, ignored


TRUSTED = "trusted-urls"


def trusted_urls():
    """Kokpits this computer obeys: those of ~/.kokpit/*.json and those the owner confirmed with `kokpit.py trust URL`."""
    urls = set(known_urls())
    try:
        with open(os.path.join(HOME, TRUSTED), encoding="utf-8") as f:
            urls.update(line.strip().rstrip("/") for line in f if line.strip())
    except FileNotFoundError:
        pass
    return urls


def trust(url):
    url = check_url(url)
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    if url not in trusted_urls():
        fd = os.open(os.path.join(HOME, TRUSTED), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, "a", encoding="utf-8") as f:
            f.write(url + "\n")
    print(tr("důvěřuji: {url}", url=url))
    return 0


def _post(url, path, body, timeout=20):
    """An unauthenticated JSON POST (connect); redirects refused like everywhere else."""
    req = urllib.request.Request(url + path, data=json.dumps(body).encode("utf-8"), method="POST",
                                 headers={"Content-Type": "application/json", "User-Agent": "kokpit-client/1"})
    try:
        with OPENER.open(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read().decode("utf-8")).get("error", {})
        except Exception:
            err = {}
        raise KokpitError(e.code, err.get("code", "http_%d" % e.code), err.get("message", e.reason), err.get("details"))


def _write_private(path, data):
    """A new file readable only by the owner; never follows or replaces something that is already there."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(data)


def kokpit_folder(start=None):
    """Kokpit's own repository around the working folder (client/kokpit.py and package.json "name": "kokpit"), or None."""
    d = os.path.abspath(start or os.getcwd())
    while True:
        try:
            with open(os.path.join(d, "package.json"), encoding="utf-8") as f:
                if json.load(f).get("name") == "kokpit" and os.path.isfile(os.path.join(d, "client", "kokpit.py")):
                    return d
        except (OSError, ValueError):
            pass
        up = os.path.dirname(d)
        if up == d:
            return None
        d = up


def connect(argv, wait=900):
    """Connect this folder as a new project: the token is made here, Kokpit gets only its hash, the owner confirms."""
    global LANG
    url, name, agent, i = None, None, None, 0
    argv = [FLAG_ALIASES["connect"].get(x, x) for x in argv]
    while i < len(argv):
        if argv[i] == "--name" and i + 1 < len(argv):
            name, i = argv[i + 1], i + 2
        elif argv[i] == "--agent" and i + 1 < len(argv) and clean_agent(argv[i + 1]):
            agent, i = clean_agent(argv[i + 1]), i + 2
        elif url is None and not argv[i].startswith("--"):
            url, i = argv[i], i + 1
        else:
            die(tr("kokpit.py connect [URL] [--name NÁZEV] [--agent JMÉNO]"))
    if url is None:
        urls = known_urls()
        if len(urls) != 1:
            die(tr("Kam se připojit? Napiš adresu Kokpitu: kokpit.py connect https://…")
                + (tr(" (znám: {urls})", urls=", ".join(urls)) if urls else ""))
        url = urls[0]
    url = check_url(url)
    LANG = env_lang() or cached_lang(url) or LANG
    self_ = kokpit_folder() is not None  # Kokpit's own folder: its token goes to the project "Kokpit"
    name = "Kokpit" if self_ else (name or os.path.basename(os.getcwd()) or "projekt").strip()[:80]
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    if os.path.islink(HOME):
        die(tr("{path} je odkaz — odmítnuto.", path=HOME))
    token = "kk_" + base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii").rstrip("=")
    poll = secrets.token_urlsafe(32)
    sha = lambda v: hashlib.sha256(v.encode("utf-8")).hexdigest()
    try:
        r = _post(url, "/api/connect", {"name": name, "token_hash": sha(token), "token_hint": token[-4:], "poll_hash": sha(poll),
                                        **({"self": True} if self_ else {})})
    except KokpitError as e:
        die(tr("Kokpit žádost nepřijal: {msg}", msg=e.message), 4)
    except urllib.error.URLError as e:
        die(tr("Síť: {reason}", reason=e.reason), 5)
    rid, code = r["id"], r["code"]
    LANG = env_lang() or norm_lang(r.get("lang")) or LANG  # a Kokpit may say its language already here
    # the token is kept here from now on (the request may be confirmed even if this process dies): `connect` cleans it up
    pending = os.path.join(HOME, f".pending-{rid}.json")
    mine = {"agent": agent} if agent else {}  # the agent's name for Kokpit when nothing else tells it (agent_name)
    # the folder this project lives in: with several projects on one computer a later session finds its own by it
    mine["folder"] = os.path.realpath(os.getcwd())
    _write_private(pending, config_text(url, token, **mine))
    print(tr("KOKPIT — připojení složky Kokpitu k projektu Kokpit") if self_ else tr("KOKPIT — připojení složky jako projekt „{name}“", name=name))
    print(tr("  1. Otevři: {link}", link=f"{url}/novy-projekt?pripojit={rid}"))
    print(tr("  2. Zkontroluj kód: {code}", code=f"{code[:4]}-{code[4:]}"))
    print(tr("  3. Klepni na „Připojit“. Čekám na potvrzení (15 minut)…") if self_ else
          tr("  3. Klepni na „Přidat projekt“. Čekám na potvrzení (15 minut)…"), flush=True)
    start, delay = time.time(), 3
    try:
        while time.time() - start < wait:
            time.sleep(delay)
            delay = min(delay + 1, 10)
            try:
                st = _post(url, "/api/connect/poll", {"id": rid, "secret": poll})
            except (KokpitError, urllib.error.URLError, OSError):
                continue
            if st.get("status") == "approved":
                slug = str(st.get("slug", ""))
                if not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?", slug):
                    die(tr("Kokpit vrátil neplatný název projektu — nic jsem neuložil."), 4)
                lg = norm_lang(st.get("lang"))
                # the owner's tick "allow this project's commands from Kokpit" (an older Kokpit sends nothing = off)
                permits = {"permits": st.get("permits") is True} if "permits" in st else {}
                if lg or permits:  # the Kokpit's language and the tick go into the config (the token file stays ours and private)
                    with_lang = pending[:-5] + ".lang.json"
                    try:
                        _write_private(with_lang, config_text(url, token, **mine, **({"lang": lg} if lg else {}), **permits))
                        os.replace(with_lang, pending)
                    except OSError:
                        pass
                    finally:
                        if os.path.lexists(with_lang):
                            os.unlink(with_lang)
                    if lg:
                        remember_lang(url, lg)
                        LANG = env_lang() or lg
                final = os.path.join(HOME, slug + ".json")
                same = False  # Kokpit's own project connected again: its old file holds a token that no longer works
                if self_ and os.path.isfile(final) and not os.path.islink(final):
                    try:
                        with open(final, encoding="utf-8") as f:
                            same = str(json.load(f).get("url", "")).rstrip("/") == url
                    except (OSError, ValueError):
                        same = False
                if same:
                    os.replace(pending, final)
                else:
                    if os.path.lexists(final):
                        final = os.path.join(HOME, f"{slug}-{rid[:6].lower().replace('_', 'x').replace('-', 'x')}.json")
                    os.link(pending, final) if hasattr(os, "link") else _write_private(final, open(pending, encoding="utf-8").read())
                    os.unlink(pending)
                pending = None
                print(tr("PŘIPOJENO: projekt „{slug}“ ({file}). Dál: kokpit.py -p {project} list",
                         slug=slug, file=os.path.basename(final), project=os.path.basename(final)[:-5]))
                if not self_:
                    print(tr("PRVNÍ NASTAVENÍ: projdi projekt, nastav logo nebo ikonu (kokpit.py logo SOUBOR / icon 🏺), zvol karty (kokpit.py tabs …), pošli první stav a pak kokpit.py setup-done — CONNECT.md §1b."))
                if permits.get("permits"):
                    print(tr("Majitel povolil odpovídat na otázky Claude Code z Kokpitu (hook PermissionRequest, CONNECT.md)."))
                return 0
            if st.get("status") == "refused":
                print(tr("ODMÍTNUTO — majitel připojení odmítl. Nic se nepřidalo."))
                return 3
            if st.get("status") == "expired":
                break
        print(tr("NEPOTVRZENO — žádost vypršela (15 minut). Spusť `kokpit.py connect` znovu."))
        return 3
    finally:
        if pending and os.path.lexists(pending):
            os.unlink(pending)


# ---------------------------------------------------------------------------------------------------------------
# Secrets never travel to Kokpit. The guides tell the agent so; this is the net under that rule: every text the client
# is about to write (messages, items, tiles, the log, progress, numbers) is checked for the shapes of well-known
# tokens, private keys, a password in a URL and NAME=value of a secret — a hit is not sent at all. The server checks
# the same list again (src/lib/secrets.ts; test/fixtures/secrets.json is run against both — keep the two in step).
# A net for known shapes, not a proof: a password of plain words passes, and so does a picture.
# Every pattern starts at a fixed text and repeats a bounded number of times, so the time stays linear in the text.
# ---------------------------------------------------------------------------------------------------------------
SECRET_SHAPES = [(kind, re.compile(p, re.ASCII)) for kind, p in (
    ("Kokpit token", r"\bkk_[A-Za-z0-9_-]{20}"),
    ("GitHub token", r"\b(?:gh[pousr]_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{30})"),
    ("AWS access key", r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"),
    ("Slack token", r"\bxox[abposr]-[A-Za-z0-9-]{10}"),
    ("private key", r"-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----"),
    ("Google API key", r"\bAIza[A-Za-z0-9_-]{35}"),
    ("Stripe key", r"\b[sr]k_(?:live|test)_[A-Za-z0-9]{16}"),
    ("GitLab token", r"\bglpat-[A-Za-z0-9_-]{20}"),
    ("npm token", r"\bnpm_[A-Za-z0-9]{36}"),
    ("Hugging Face token", r"\bhf_[A-Za-z0-9]{30}"),
    ("Telegram bot token", r"\b[0-9]{8,10}:AA[A-Za-z0-9_-]{33}"),
    ("SendGrid key", r"\bSG\.[A-Za-z0-9_-]{16,40}\.[A-Za-z0-9_-]{16}"),
    ("Google OAuth token", r"\bya29\.[A-Za-z0-9_-]{20}"),
    ("Vercel Blob token", r"\bvercel_blob_rw_[A-Za-z0-9_]{20}"),
)]
# Two shapes read in one greedy step each (a pattern that tried every split of a long run would be slow on a text built
# for it): sk-… is a key only with 20 characters in a row without a hyphen (a readable address …/sk-slavia-praha-2026
# has none), a JWT only with its second part.
_SECRET_SK = re.compile(r"\bsk-([A-Za-z0-9_-]{20,140})", re.ASCII)
_SECRET_SK_RUN = re.compile(r"[A-Za-z0-9_]{20}", re.ASCII)
_SECRET_JWT = re.compile(r"\beyJ[A-Za-z0-9_-]{10,300}(\.eyJ[A-Za-z0-9_-]{10})?", re.ASCII)
# Shapes that are a secret only with a real value in them (not `$TOKEN`, not `kk_…`, not a call in code).
_SECRET_BEARER = re.compile(r"\bbearer[ \t]{1,4}([A-Za-z0-9._~+/=-]{20,200})", re.ASCII | re.IGNORECASE)
_SECRET_URL = re.compile(r"://[^ \t\r\n/:@]{1,200}:([^ \t\r\n/@]{1,200})@([^ \t\r\n/:?#@]{1,255})", re.ASCII)
_SECRET_NAMED = re.compile(r"(?:token|secret|password|passwd|heslo|api[_-]?key|private[_-]?key|access[_-]?key|credentials?)"
                           r"(?:_[A-Za-z0-9_]{0,40})?[\"']?[ \t]{0,4}[:=][ \t]{0,4}[\"']?([^ \t\r\n\"'()<>{}\[\]`,;|]{8,200})",
                           re.ASCII | re.IGNORECASE)
_SECRET_DATA_URI = re.compile(r"data:[a-z0-9.+/-]{1,60};base64,[A-Za-z0-9+/=]*", re.ASCII | re.IGNORECASE)
_SECRET_REFS = ("$", "%", "process.", "os.", "env.", "import.", "secrets.", "config.", "cfg.", "self.", "this.", "settings.")
_SECRET_WORDS = ("password", "heslo", "pass", "pwd", "secret", "token", "changeme", "example", "user", "username")
_SECRET_LOCAL = ("localhost", "127.0.0.1")
# Writes with no text of the agent in them (a permit has its own, stricter check: PERMIT_SECRETS).
SECRET_FREE = ("/heartbeat", "/usage", "/limit", "/permits")


def _secret_real(v):
    """A value that could be a secret itself: letters and digits, not a reference (`$TOKEN`, `process.env.X`) and not
    a shortened or masked example (`kk_…`, `***`)."""
    low = v.lower()
    if not (re.search(r"[A-Za-z]", v) and re.search(r"[0-9]", v)):
        return False
    return not (low.startswith(_SECRET_REFS) or "…" in v or "..." in v or "***" in v or "xxxx" in low)


def secret_kind(s):
    """The kind of secret the text seems to hold, or None."""
    if len(s) < 8:
        return None
    s = _SECRET_DATA_URI.sub("", s)  # pictures inside an item: base64, never a token
    for kind, rx in SECRET_SHAPES:
        if rx.search(s):
            return kind
    for m in _SECRET_SK.finditer(s):
        if _SECRET_SK_RUN.search(m.group(1)):
            return "API key sk-…"
    for m in _SECRET_JWT.finditer(s):
        if m.group(1):
            return "JWT"
    for m in _SECRET_BEARER.finditer(s):
        if _secret_real(m.group(1)):
            return "Bearer token"
    for m in _SECRET_URL.finditer(s):
        pw, low = m.group(1), m.group(1).lower()
        masked = low.startswith(_SECRET_REFS) or "…" in pw or "..." in pw or "***" in pw or not low.strip("x*") or low in _SECRET_WORDS
        if not masked and m.group(2).lower() not in _SECRET_LOCAL:
            return tr("heslo v adrese")
    for m in _SECRET_NAMED.finditer(s):
        if s[m.end():m.end() + 1] != "(" and _secret_real(m.group(1)):  # `token = make_token2(` is code, not a value
            return tr("NÁZEV=hodnota")
    return None


def secret_in(value, path=""):
    """(where, kind) of the first text in a JSON value that seems to hold a secret, or None."""
    if isinstance(value, str):
        kind = secret_kind(value)
        return (path or "text", kind) if kind else None
    if isinstance(value, dict):
        for k, v in value.items():
            where = f"{path}.{k}" if path else str(k)
            kind = secret_kind(str(k))
            hit = (where, kind) if kind else secret_in(v, where)
            if hit:
                return hit
    elif isinstance(value, (list, tuple)):
        for i, v in enumerate(value):
            hit = secret_in(v, f"{path}[{i}]")
            if hit:
                return hit
    return None


def secret_check(body):
    """Raises instead of sending a text that looks like a secret. Never prints the text itself."""
    hit = secret_in(body)
    if hit:
        raise KokpitError(0, "looks_secret", tr("NEODESLÁNO — „{where}“ vypadá, že nese tajemství ({kind}). Tajemství do Kokpitu nepatří: "
                                                "přepiš text bez něj (ukázku zkrať, např. kk_…) a pošli znovu.", where=hit[0], kind=hit[1]))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect — the Authorization header must not travel anywhere else."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise KokpitError(code, "redirect", tr("Server přesměrovává na {url} — odmítnuto (token se nikam jinam neposílá).", url=newurl))


OPENER = urllib.request.build_opener(NoRedirect)


def api(cfg, method, path, body=None, timeout=30):
    url, token = cfg
    if body is not None and not path.startswith(SECRET_FREE):
        secret_check(body)
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url + "/api/v1" + path, data=data, method=method, headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": "kokpit-client/1",
    })
    try:
        with OPENER.open(req, timeout=timeout) as r:
            raw = r.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read().decode("utf-8")).get("error", {})
        except Exception:
            err = {}
        raise KokpitError(e.code, err.get("code", "http_%d" % e.code), err.get("message", e.reason), err.get("details"))


LOGO_MAX = 4 * 1024 * 1024 - 64 * 1024  # the server's limit for a logo (src/lib/images.ts LOGO_MAX_INPUT)


def logo_problem(path):
    """Why the file cannot be a logo before it is sent (SVG, ICO, too big), or None. The server checks it again."""
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            head = f.read(512)
    except OSError as e:
        return tr("Soubor se nedá přečíst: {why}", why=e.strerror or e)
    low = head.lstrip().lower()
    if path.lower().endswith((".svg", ".svgz")) or low.startswith((b"<svg", b"<?xml", b"<!doctype svg")):
        return tr("SVG Kokpit nebere (jen PNG, JPEG nebo WebP). Převeď ho na PNG (např. rsvg-convert -w 256 logo.svg -o logo.png), "
                  "nebo místo loga nastav ikonu: kokpit.py icon 🏺")
    if head[:4] == b"\x00\x00\x01\x00" or path.lower().endswith(".ico"):
        return tr("ICO Kokpit nebere (jen PNG, JPEG nebo WebP). Vezmi PNG verzi ikony, nebo místo loga nastav ikonu: kokpit.py icon 🏺")
    if size > LOGO_MAX:
        return tr("Logo může mít nejvýš 3,9 MB.")
    if size == 0:
        return tr("Soubor je prázdný.")
    return None


def upload(cfg, path, timeout=60, endpoint="/assets"):
    """POST the file as is (the server checks the real type and re-encodes it). Returns the JSON answer."""
    url, token = cfg
    with open(path, "rb") as f:
        data = f.read()
    if endpoint == "/assets" and len(data) > 4_400_000:
        die(tr("Obrázek může mít nejvýš 4 MB."))
    req = urllib.request.Request(url + "/api/v1" + endpoint, data=data, method="POST", headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/octet-stream", "User-Agent": "kokpit-client/1",
    })
    try:
        with OPENER.open(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read().decode("utf-8")).get("error", {})
        except Exception:
            err = {}
        raise KokpitError(e.code, err.get("code", "http_%d" % e.code), err.get("message", e.reason), err.get("details"))


def download_asset(cfg, asset_id, folder, timeout=60):
    """GET /assets/{id} → a file in `folder` named by the server's id (never by anything the user typed). Returns the absolute path."""
    import re
    if not re.fullmatch(r"[0-9a-f-]{36}", str(asset_id)):
        raise KokpitError(0, "bad_id", tr("neplatné id obrázku"))
    url, token = cfg
    req = urllib.request.Request(url + "/api/v1/assets/" + asset_id, method="GET", headers={
        "Authorization": "Bearer " + token, "User-Agent": "kokpit-client/1",
    })
    try:
        with OPENER.open(req, timeout=timeout) as r:
            data = r.read(12_000_000)
    except urllib.error.HTTPError as e:
        raise KokpitError(e.code, "http_%d" % e.code, e.reason)
    os.makedirs(folder, mode=0o700, exist_ok=True)
    path = os.path.abspath(os.path.join(folder, asset_id + ".webp"))
    with open(path, "wb") as f:
        f.write(data)
    return path


def image_dir(override=None, project="projekt"):
    """Folder for the images of the owner's messages: `--images-dir` / `--obrazky-slozka`, else env KOKPIT_IMAGES or
    KOKPIT_OBRAZKY, else ~/.kokpit/images/<project>."""
    return os.path.expanduser(override or os.environ.get("KOKPIT_IMAGES") or os.environ.get("KOKPIT_OBRAZKY")
                              or os.path.join(HOME, "images", project))


def print_message_images(cfg, r, folder):
    """For each image of the message prints `obrázek: <path>` (English `image: <path>`); a failed download never stops it."""
    for a in r.get("images") or []:
        try:
            print(tr("      obrázek: {path}", path=download_asset(cfg, a, folder)))
        except Exception as e:
            print(tr("      obrázek: nepodařilo se stáhnout ({why})", why=f"{type(e).__name__}: {getattr(e, 'message', None) or e}"))


def show_error(e):
    print(tr("CHYBA {status} {code}: {msg}", status=e.status, code=e.code, msg=e.message), file=sys.stderr)
    if e.details:
        for d in e.details if isinstance(e.details, list) else [e.details]:
            if isinstance(d, dict) and "path" in d:
                print(f"  {d['path']}: {d['message']}", file=sys.stderr)
            elif isinstance(d, dict) and "key" in d:
                print(f"  {d['key']}: {d['message']}", file=sys.stderr)
            else:
                print(f"  {d}", file=sys.stderr)


def coerce(field, v):
    if v in ("null", ""):
        return None
    if field in ("priority", "sort"):
        return int(v)
    return v


def image(path, max_px=360):
    try:
        from PIL import Image  # only here
    except ImportError:
        die(tr("Pillow chybí. `python3 -I` nevidí uživatelské balíčky — příkaz `image` spusť bez -I: python3 kokpit.py image SOUBOR"))
    im = Image.open(path).convert("RGBA")
    bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
    bg.alpha_composite(im)
    im = bg.convert("RGB")
    im.thumbnail((max_px, max_px))
    for q in (85, 75, 65, 55, 45):
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=q, optimize=True)
        if buf.tell() <= 40 * 1024:
            return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
        if q == 45 and max_px > 160:
            return image(path, int(max_px * 0.75))
    die(tr("Obrázek se nevešel do 40 kB ani po zmenšení."))


# ---------------------------------------------------------------------------------------------------------------
# Claude usage (5-hour and weekly limit) for the left panel of Kokpit
#
# Source: the same endpoint Claude Code's `/usage` asks (api.anthropic.com/api/oauth/usage), with the login of the
# account signed in on this computer right now (~/.claude/.credentials.json — read only, never refreshed, never
# printed, never sent anywhere but its issuer). Fallback when it fails: the figures Claude Code hands to the status
# line (`rate_limits`), as a status line script may log them to ~/.claude/usage_log.jsonl — used only when they belong
# to the same account (same weekly reset as the last good reading), because sessions of both accounts write there.
# ---------------------------------------------------------------------------------------------------------------

class UsageUnavailable(Exception):
    pass


_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$")


def _iso_ts(v):
    """ISO time → seconds since the epoch, or None."""
    import datetime
    if not isinstance(v, str) or not _ISO.match(v):
        return None
    try:
        return datetime.datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _utc(ts):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ts))


def account_tag(account_id):
    """A short neutral fingerprint of the Claude account (not reversible, not an e-mail) — Kokpit only tells accounts apart."""
    return hashlib.sha256(("kokpit-ucet:" + account_id).encode()).hexdigest()[:8] if account_id else None


def claude_login():
    """(access token, account fingerprint, expires at [s]) of the account signed in now; (None, None, None) without a login."""
    try:
        with open(os.path.join(CLAUDE_HOME, ".credentials.json"), encoding="utf-8") as f:
            c = (json.load(f) or {}).get("claudeAiOauth") or {}
    except Exception:
        return None, None, None
    acct = c.get("accountUuid")
    if not acct:
        try:
            with open(os.path.join(os.path.dirname(CLAUDE_HOME.rstrip("/")), ".claude.json"), encoding="utf-8") as f:
                acct = ((json.load(f) or {}).get("oauthAccount") or {}).get("accountUuid")
        except Exception:
            acct = None
    exp = c.get("expiresAt")
    token = c.get("accessToken")
    return (token if isinstance(token, str) and token else None), account_tag(acct if isinstance(acct, str) else None), \
        (exp / 1000 if isinstance(exp, (int, float)) else None)


def _bucket(b, pct_keys):
    if not isinstance(b, dict):
        return None
    pct = next((b[k] for k in pct_keys if isinstance(b.get(k), (int, float)) and not isinstance(b.get(k), bool)), None)
    if pct is None:
        return None
    resets = b.get("resets_at")
    if isinstance(resets, (int, float)) and not isinstance(resets, bool):
        resets = _utc(resets)
    return {"used_pct": round(float(pct), 1), "resets_at": resets if _iso_ts(resets) else None}


USAGE_LIMITS_MAX = 12


def _plain(v, size):
    """Untrusted text from the answer → one plain line of at most `size` characters (control characters dropped), or None."""
    if not isinstance(v, str):
        return None
    s = " ".join("".join(c for c in v if c.isprintable() or c.isspace()).split())[:size].strip()
    return s or None


def _scope_label(scope):
    """The name of what a limit is scoped to: "Fable", "Claude Code", "Fable · Claude Code"; None = all models.
    False when it is scoped to something without a readable name (such a limit is skipped, never shown as "all")."""
    if scope is None:
        return None
    if not isinstance(scope, dict):
        return False
    parts = []
    for key in ("model", "surface"):
        v = scope.get(key)
        if v is None:
            continue
        name = _plain(v, 40) if isinstance(v, str) else \
            next((_plain(v.get(k), 40) for k in ("display_name", "name", "id") if isinstance(v, dict) and _plain(v.get(k), 40)), None)
        if not name:
            return False
        parts.append(name)
    return _plain(" · ".join(parts), 40) if parts else None


def usage_limits(d, now=None):
    """Each limit of the answer's `limits` (as claude.ai's usage page lists them) → {group, label, used_pct, resets_at,
    active}: `label` None = all models; percent clamped to 0–100; a reset outside a day back … 35 days ahead dropped.
    At most USAGE_LIMITS_MAX; anything of an unknown shape is skipped silently; no `limits` → []."""
    now = now or time.time()
    raw = d.get("limits") if isinstance(d, dict) else None
    out = []
    for x in raw if isinstance(raw, list) else []:
        if len(out) >= USAGE_LIMITS_MAX:
            break
        if not isinstance(x, dict):
            continue
        group = re.sub(r"[^a-z0-9_]+", "_", x.get("group").strip().lower())[:24].strip("_") if isinstance(x.get("group"), str) else ""
        if not group:
            continue
        pct = next((x[k] for k in ("percent_precise", "percent") if isinstance(x.get(k), (int, float)) and not isinstance(x.get(k), bool)), None)
        if pct is None or pct != pct:
            continue
        label = _scope_label(x.get("scope"))
        if label is False:
            continue
        ts = _iso_ts(x.get("resets_at"))
        out.append({"group": group, "label": label, "used_pct": round(min(100.0, max(0.0, float(pct))), 1),
                    "resets_at": _utc(ts) if ts is not None and now - 86400 < ts < now + 35 * 86400 else None,
                    "active": x.get("is_active") is True})
    return out


def usage_from_anthropic(token, timeout=10):
    """{five_hour, week[, limits]} from the endpoint `/usage` uses. The token goes only to api.anthropic.com; no redirect
    is followed."""
    req = urllib.request.Request(USAGE_URL, method="GET", headers={
        "Authorization": "Bearer " + token, "anthropic-beta": "oauth-2025-04-20", "Accept": "application/json", "User-Agent": "kokpit-client/1",
    })
    try:
        with OPENER.open(req, timeout=timeout) as r:
            d = json.loads(r.read(200_000).decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise UsageUnavailable(tr("api.anthropic.com odpověděl {code}", code=e.code))
    except KokpitError:
        raise UsageUnavailable(tr("api.anthropic.com přesměrovává — odmítnuto"))
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise UsageUnavailable(f"api.anthropic.com: {type(e).__name__}")
    five = _bucket(d.get("five_hour"), ("utilization",)) if isinstance(d, dict) else None
    week = _bucket(d.get("seven_day"), ("utilization",)) if isinstance(d, dict) else None
    if not five and not week:
        raise UsageUnavailable(tr("api.anthropic.com vrátil neznámý tvar odpovědi"))
    limits = usage_limits(d)
    return {"five_hour": five, "week": week, **({"limits": limits} if limits else {})}


CODEX_EVERY = 300          # Codex's plan usage: asked at most every 5 minutes (it starts Codex's app server for a moment)
PLAN_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.+-]{0,23}$")


def codex_rate_limits(timeout=20):
    """Codex's own answer to `account/rateLimits/read` from its app server (`codex app-server`, JSON lines on stdin and
    stdout), or None when Codex is not installed, not signed in or does not answer in time. Codex reads its own sign-in;
    nothing of it passes through here. Runs in an empty temporary folder."""
    exe = shutil.which("codex")
    if not exe or os.environ.get("KOKPIT_CODEX_USAGE") == "0":
        return None
    import select
    import tempfile
    msgs = [
        {"method": "initialize", "id": 1, "params": {"clientInfo": {"name": "kokpit", "title": "Kokpit", "version": "1"}}},
        {"method": "initialized"},
        {"method": "account/rateLimits/read", "id": 2},
    ]
    with tempfile.TemporaryDirectory(prefix="kokpit-codex-") as tmp:
        try:
            pr = subprocess.Popen([exe, "app-server"], cwd=tmp, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, start_new_session=True)
        except OSError:
            return None
        try:
            pr.stdin.write("".join(json.dumps(m) + "\n" for m in msgs).encode())
            pr.stdin.flush()
            end = time.time() + timeout
            buf = b""
            while time.time() < end:
                ready, _, _ = select.select([pr.stdout], [], [], max(0.05, end - time.time()))
                if not ready:
                    break
                chunk = os.read(pr.stdout.fileno(), 65536)
                if not chunk:
                    break
                buf += chunk
                if len(buf) > 2_000_000:
                    break
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    try:
                        m = json.loads(line.decode("utf-8", "replace"))
                    except ValueError:
                        continue
                    if isinstance(m, dict) and m.get("id") == 2:
                        return m.get("result") if isinstance(m.get("result"), dict) else None
            return None
        except OSError:
            return None
        finally:
            with contextlib.suppress(Exception):
                pr.stdin.close()
            with contextlib.suppress(Exception):
                pr.terminate()
                pr.wait(timeout=3)
            with contextlib.suppress(Exception):
                pr.kill()


def codex_figure(res, now=None):
    """Codex's answer → Kokpit's `others` item {tool, plan, windows, resets_free, measured_at}, or None without a window.
    Only the numbers and the plan's name go; nothing that names the account."""
    if not isinstance(res, dict):
        return None
    now = now or time.time()
    rl = res.get("rateLimits") if isinstance(res.get("rateLimits"), dict) else {}
    wins = []
    for k in ("primary", "secondary"):
        w = rl.get(k)
        if not isinstance(w, dict):
            continue
        pct = w.get("usedPercent")
        if not isinstance(pct, (int, float)) or isinstance(pct, bool) or not (0 <= pct <= 1000):
            continue
        mins = w.get("windowDurationMins")
        mins = mins if isinstance(mins, int) and not isinstance(mins, bool) and 1 <= mins <= 44640 else None
        at = w.get("resetsAt")
        resets = _utc(at) if isinstance(at, (int, float)) and not isinstance(at, bool) and now - 86400 < at < now + 35 * 86400 else None
        wins.append({"minutes": mins, "used_pct": round(float(pct), 1), "resets_at": resets})
    if not wins:
        return None
    plan = rl.get("planType")
    plan = plan if isinstance(plan, str) and PLAN_RE.match(plan) else None
    cr = res.get("rateLimitResetCredits")
    free = cr.get("availableCount") if isinstance(cr, dict) else None
    free = free if isinstance(free, int) and not isinstance(free, bool) and 0 <= free <= 99 else None
    return {"tool": "codex", "plan": plan, "windows": wins[:4], **({"resets_free": free} if free is not None else {}),
            "measured_at": _utc(now)}


AGY_WINDOWS = {"5h": 300, "weekly": 10080, "daily": 1440}


def agy_usage(timeout=30):
    """Antigravity CLI's own quota answer (`agy usage --json`, an empty temporary folder), or None when it is not
    installed, not signed in or does not answer in time. agy reads its own sign-in; nothing of it passes through here."""
    exe = shutil.which("agy") or (os.path.expanduser("~/.local/bin/agy") if os.path.isfile(os.path.expanduser("~/.local/bin/agy")) else None)
    if not exe or os.environ.get("KOKPIT_AGY_USAGE") == "0":
        return None
    import tempfile
    with tempfile.TemporaryDirectory(prefix="kokpit-agy-") as tmp:
        try:
            r = subprocess.run([exe, "usage", "--json"], cwd=tmp, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout)
        except (OSError, subprocess.SubprocessError):
            return None
    if r.returncode != 0 or len(r.stdout) > 1_000_000:
        return None
    try:
        d = json.loads(r.stdout.decode("utf-8", "replace"))
    except ValueError:
        return None
    return d if isinstance(d, dict) else None


def _agy_group(g):
    """A model group's short name: "Gemini Models" → "Gemini", "Claude and GPT models" → "Claude/GPT"."""
    name = g.get("name") if isinstance(g.get("name"), str) else ""
    short = re.sub(r"\s+models?$", "", name.strip(), flags=re.I).replace(" and ", "/")
    short = re.sub(r"[^A-Za-z0-9 _.+/-]", "", short).strip()[:24]
    return short if short and re.match(r"^[A-Za-z0-9]", short) else None


def agy_figure(d, now=None):
    """`agy usage --json` → Kokpit's `others` item {tool: antigravity, windows: [{group, minutes, used_pct, resets_at}]}
    (used = 1 − remaining), at most 4 windows; None without one. Only numbers and the groups' names go."""
    now = now or time.time()
    cmd = d.get("command") if isinstance(d, dict) else None
    data = cmd.get("data") if isinstance(cmd, dict) else None
    groups = data.get("groups") if isinstance(data, dict) else None
    if not isinstance(groups, list):
        return None
    wins = []
    for g in groups[:4]:
        if not isinstance(g, dict) or not isinstance(g.get("buckets"), list):
            continue
        grp = _agy_group(g)
        for b in g["buckets"][:4]:
            if not isinstance(b, dict):
                continue
            rf = b.get("remaining_fraction")
            if not isinstance(rf, (int, float)) or isinstance(rf, bool) or not (0 <= rf <= 1):
                continue
            at = _iso_ts(b.get("reset_time")) if isinstance(b.get("reset_time"), str) else None
            resets = _utc(at) if at is not None and now - 86400 < at < now + 35 * 86400 else None
            wins.append({"minutes": AGY_WINDOWS.get(b.get("window")), "used_pct": round((1 - float(rf)) * 100, 1),
                         "resets_at": resets, **({"group": grp} if grp else {})})
    if not wins:
        return None
    return {"tool": "antigravity", "plan": None, "windows": wins[:4], "measured_at": _utc(now)}


def other_usage(st, now=None, measure=True):
    """Other tools' figures to send beside Claude's (`others`): Codex and Antigravity, each asked at most every
    CODEX_EVERY seconds (only when `measure`; say / done reuse the last one), the last figure reused in between while it
    is under an hour old."""
    now = now or time.time()
    out = []
    for key, ask in (("codex", lambda: codex_figure(codex_rate_limits(), now)), ("agy", lambda: agy_figure(agy_usage(), now))):
        c = st.get(key) if isinstance(st.get(key), dict) else {}
        if measure and now - float(c.get("tried_at") or 0) >= CODEX_EVERY:
            c = {**c, "tried_at": now}
            fig = ask()
            if fig:
                c["fig"] = fig
            st[key] = c
        fig = c.get("fig")
        if isinstance(fig, dict) and (_iso_ts(fig.get("measured_at")) or 0) > now - 3600:
            out.append(fig)
    return out


def usage_from_statusline(week_reset, now=None, window=600):
    """The newest status line figures (`rate_limits`) of the last `window` s whose weekly reset is `week_reset` (or a week
    later) — i.e. of the same account. Highest percent wins (a session that has not called the API lately is behind)."""
    now = now or time.time()
    want = _iso_ts(week_reset)
    if want is None:
        return None
    path = os.path.join(CLAUDE_HOME, "usage_log.jsonl")
    try:
        with open(path, "rb") as f:
            f.seek(0, 2)
            f.seek(max(0, f.tell() - 400_000))
            lines = f.read().decode("utf-8", "replace").splitlines()[1:]
    except OSError:
        return None
    best = {"five_hour": None, "week": None}
    for line in lines:
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if not isinstance(r, dict) or not isinstance(r.get("t"), (int, float)) or r["t"] < now - window:
            continue
        lim = r.get("limits") if isinstance(r.get("limits"), dict) else {}
        w = _bucket(lim.get("seven_day"), ("used_percentage", "utilization"))
        if not w or _iso_ts(w["resets_at"]) is None:
            continue
        if min(abs(_iso_ts(w["resets_at"]) - want), abs(_iso_ts(w["resets_at"]) - want - 7 * 86400)) > 120:
            continue
        if not best["week"] or w["used_pct"] >= best["week"]["used_pct"]:
            best["week"] = w
        h = _bucket(lim.get("five_hour"), ("used_percentage", "utilization"))
        if h and (_iso_ts(h["resets_at"]) or 0) > now and (not best["five_hour"] or h["used_pct"] >= best["five_hour"]["used_pct"]):
            best["five_hour"] = h
    return best if best["week"] else None


def _usage_state_path():
    return os.path.join(HOME, "usage.state.json")


def _load_usage_state():
    try:
        with open(_usage_state_path(), encoding="utf-8") as f:
            st = json.load(f)
        return st if isinstance(st, dict) else {}
    except Exception:
        return {}


def _save_usage_state(st):
    try:
        os.makedirs(HOME, mode=0o700, exist_ok=True)
        tmp = _usage_state_path() + ".%d.tmp" % os.getpid()
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(st, f, ensure_ascii=False)
        os.chmod(tmp, 0o600)
        os.replace(tmp, _usage_state_path())
    except OSError:
        pass


def claude_email():
    """E-mail of the Claude account signed in now — shown only to the owner, under Log out (the owner's own account).
    From ~/.claude.json (oauthAccount), only when it is the same account as the login in .credentials.json (after a
    switch the file may still describe the previous one). None when unsure. Never the token."""
    try:
        with open(os.path.join(os.path.dirname(CLAUDE_HOME.rstrip("/")), ".claude.json"), encoding="utf-8") as f:
            o = (json.load(f) or {}).get("oauthAccount") or {}
    except Exception:
        return None
    mail, uuid = o.get("emailAddress"), o.get("accountUuid")
    try:
        with open(os.path.join(CLAUDE_HOME, ".credentials.json"), encoding="utf-8") as f:
            cred = ((json.load(f) or {}).get("claudeAiOauth") or {}).get("accountUuid")
    except Exception:
        cred = None
    if cred and uuid and cred != uuid:
        return None
    if not isinstance(mail, str) or not re.fullmatch(r"[^@\s]{1,64}@[^@\s]{1,189}\.[A-Za-z]{2,24}", mail):
        return None
    return mail


def measure_usage(st, now=None):
    """The figure to send: {five_hour, week, limits?, account, email?, measured_at, source}. Raises UsageUnavailable with a reason that
    never contains the token. Remembers each account's weekly reset in `st` (for the status line fallback)."""
    now = now or time.time()
    token, acct, exp = claude_login()
    why = tr("Claude Code tu není přihlášený") if not token else None
    if token and exp and exp < now + 60:
        why, token = tr("přihlášení Claude Code vypršelo (obnoví ho běžící relace)"), None
    if token:
        try:
            b = usage_from_anthropic(token)
            if acct and b["week"] and b["week"]["resets_at"]:
                st.setdefault("week_reset", {})[acct] = b["week"]["resets_at"]
            mail = claude_email()
            return {**b, "account": acct, **({"email": mail} if mail else {}), "measured_at": _utc(now), "source": "usage"}
        except UsageUnavailable as e:
            why = str(e)
    hint = (st.get("week_reset") or {}).get(acct) if acct else None
    b = usage_from_statusline(hint, now) if hint else None
    if b:
        mail = claude_email()
        return {**b, "account": acct, **({"email": mail} if mail else {}), "measured_at": _utc(now), "source": "statusline"}
    raise UsageUnavailable(why or tr("žádný údaj"))


def usage_every(st):
    """How often to measure: every 5 min, every minute once a limit is at 90 % or more."""
    return USAGE_EVERY_HIGH if float(st.get("max_pct") or 0) >= 90 else USAGE_EVERY


def _minute(iso):
    """A reset time rounded to the whole minute ("…T15:10:00Z"): the sources give the same moment with different
    fractions of a second, and that must not look like another limit. Unreadable → as it came."""
    ts = _iso_ts(iso)
    return _utc(round(ts / 60) * 60) if ts is not None else iso


def _same_reset(a, b, slack=600):
    """Do two remembered reset times mean one limit window? Equal, or at most ten minutes apart."""
    if a == b:
        return True
    ta, tb = _iso_ts(a), _iso_ts(b)
    return ta is not None and tb is not None and abs(ta - tb) <= slack


def limit_events(cfg, st, fig, now=None):
    """The owner should know when a limit runs out and when it is back. Per window (five_hour, week), kept in the shared
    state file, so two watchers (and a restarted one) report each change once; the server dedupes too:
      - at 100 % (or more) for a window not yet reported → POST /limit {kind: exhausted, window, resets_at};
      - below 100 % again (or its reset time passed) after that → {kind: restored};
      - 90 % – 99 % once per window → {kind: warning} (Kokpit shows / pushes it only when the owner switched it on).
    One window = one reset time, give or take a few minutes (the measurements differ by fractions of a second).
    A failed POST leaves the state as it was — the next tick tries again. Returns the kinds sent."""
    now = now or time.time()
    lim = st.setdefault("limits", {})
    sent = []
    for window in ("five_hour", "week"):
        b = fig.get(window)
        if not isinstance(b, dict):
            continue
        pct = float(b.get("used_pct") or 0)
        resets = _minute(b.get("resets_at")) if b.get("resets_at") else None
        key = resets or "?"
        ws = lim.setdefault(window, {})
        try:
            if pct >= 100 and not (ws.get("exhausted") and _same_reset(ws["exhausted"], key)):
                api(cfg, "POST", "/limit", {"kind": "exhausted", "window": window, "resets_at": resets})
                ws["exhausted"] = key
                sent.append(f"{window}:exhausted")
            elif pct < 100 and ws.get("exhausted"):
                api(cfg, "POST", "/limit", {"kind": "restored", "window": window, "resets_at": None})
                ws.pop("exhausted", None)
                sent.append(f"{window}:restored")
            if 90 <= pct < 100 and not (ws.get("warned") and _same_reset(ws["warned"], key)):
                api(cfg, "POST", "/limit", {"kind": "warning", "window": window, "resets_at": resets})
                ws["warned"] = key
                sent.append(f"{window}:warning")
        except (KokpitError, urllib.error.URLError, OSError, ValueError):
            continue
    return sent


def usage_tick(cfg, force=False, send=True, every=None):
    """Measure and send the usage at most once per interval across all watchers of this computer (shared state file):
    5 min, every minute from 90 %, or `every` seconds (say / done / … ask for a fresh figure, USAGE_FRESH).
    Returns (figure, server answer) or None when another watcher did it just now. Errors go to the state file only.
    Also reports a limit that ran out or came back (limit_events)."""
    st = _load_usage_state()
    now = time.time()
    gap = every if every is not None else usage_every(st)
    if not force and now - float(st.get("tried_at") or 0) < gap - (30 if every is None and gap >= USAGE_EVERY else 0):
        return None
    st["tried_at"] = now
    _save_usage_state(st)
    try:
        # any combination of tools: Claude's figure when Claude Code is signed in here, the others (Codex, Antigravity)
        # when they are; a computer with no Claude still sends the others
        try:
            fig = measure_usage(st, now)
        except UsageUnavailable:
            others = other_usage(st, now, measure=every is None)
            if not others:
                raise
            fig = {"measured_at": _utc(now), "others": others}
        else:
            others = other_usage(st, now, measure=every is None)
            if others:
                fig = {**fig, "others": others}
        answer = None
        while send:
            try:
                answer = api(cfg, "POST", "/usage", fig)
                break
            except KokpitError as e:
                # a Kokpit older than the other tools (`others`) or the per-model limits refuses the field: drop the
                # newest one and send again — Claude's main figure always goes
                drop = next((k for k in ("others", "limits") if fig.get(k)), None)
                if e.status != 400 or not drop:
                    raise
                fig = {k: v for k, v in fig.items() if k != drop}
    except (UsageUnavailable, KokpitError, urllib.error.URLError, OSError, ValueError) as e:
        st["error"] = str(getattr(e, "message", None) or e)[:200]
        st["error_at"] = now
        _save_usage_state(st)
        raise
    st.pop("error", None)
    st.pop("error_at", None)
    st["max_pct"] = max([float((fig.get(k) or {}).get("used_pct") or 0) for k in ("five_hour", "week")] or [0])
    if send:
        st["sent_at"] = now
        limit_events(cfg, st, fig, now)
    _save_usage_state(st)
    return fig, answer


def usage_fresh(cfg):
    """After say / done / upsert / claim: a fresh figure for the left panel when the last is older than USAGE_FRESH
    (cheap: no Claude tokens). Never fails the command."""
    if not usage_on():
        return
    try:
        usage_tick(cfg, every=USAGE_FRESH)
    except Exception:
        pass


def usage_line(fig):
    """5 h: 53 % (obnoví se 23:40) · týden: 18 % (obnoví se čt 10. 12. 10:00) · týden Fable: 9 % · účet fe9829ab · zdroj usage
    (English: 5 h: 53 % (resets 23:40) · week: 18 % (resets Thu 10 Dec 10:00) · week Fable: 9 % · account fe9829ab · source usage).
    Times in this computer's time zone."""
    def when(iso):
        import datetime
        ts = _iso_ts(iso)
        if ts is None:
            return ""
        d = datetime.datetime.fromtimestamp(ts)
        hm = f"{d.hour}:{d.minute:02d}"
        if d.date() == datetime.datetime.now().date():
            return tr(" (obnoví se {time})", time=hm)
        if lang() == "en":
            day = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")[d.weekday()]
            mon = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")[d.month - 1]
            return f" (resets {day} {d.day} {mon} {hm})"
        return f" (obnoví se {('po', 'út', 'st', 'čt', 'pá', 'so', 'ne')[d.weekday()]} {d.day}. {d.month}. {hm})"
    parts = []
    for key, label in (("five_hour", "5 h"), ("week", tr("týden"))):
        b = fig.get(key)
        if b:
            parts.append(f"{label}: {b['used_pct']:.0f} %{when(b.get('resets_at'))}")
    # the limits of one model or surface, briefly: "týden Fable: 9 %" (the all-models ones repeat the lines above)
    for x in fig.get("limits") or []:
        if isinstance(x, dict) and x.get("label"):
            g = {"weekly": tr("týden"), "five_hour": "5 h"}.get(x.get("group"), str(x.get("group")).replace("_", " "))
            parts.append(f"{g} {x['label']}: {float(x.get('used_pct') or 0):.0f} %")
    if fig.get("five_hour") or fig.get("week"):
        parts.append(tr("účet {account}", account=fig.get("account") or "?"))
        parts.append(tr("zdroj {source}", source=fig.get("source")))
    # other tools: "Codex týden: 2 % · Gemini 5 h: 0 %, týden: 0 %"
    names = {"codex": "Codex", "antigravity": "Gemini"}
    for o in fig.get("others") or []:
        ws = [w for w in o.get("windows") or [] if not w.get("group") or "gemini" in str(w.get("group")).lower()] or o.get("windows") or []
        cells = [f"{ {300: '5 h', 1440: tr('den'), 10080: tr('týden')}.get(w.get('minutes'), 'limit') }: {float(w.get('used_pct') or 0):.0f} %" for w in ws]
        parts.append(f"{names.get(o.get('tool'), o.get('tool'))} " + ", ".join(cells))
    return " · ".join(parts)


MODELS = ("sonnet", "opus", "fable")
EFFORTS = ("low", "medium", "high", "xhigh", "max")


def model_of(r):
    """Model the owner picked for this message / answer / task (sonnet | opus | fable); None = Auto (no line printed)."""
    m = r.get("model")
    return m if m in MODELS else None


def effort_of(r):
    """Effort the owner picked (low | medium | high | xhigh | max) for the helper; None = Auto (no line printed)."""
    e = r.get("effort")
    return e if e in EFFORTS else None


def print_settings(r):
    """The owner's message settings, one line each, only what is set."""
    if model_of(r):
        print(f"      model: {model_of(r)}")
    if effort_of(r):
        print(f"      effort: {effort_of(r)}")


def settings_line(st):
    """`NASTAVENÍ: model=fable effort=high …` from the API's `settings` ({model, effort, changed_at}; "auto" = not set)."""
    return f"model={st.get('model') or 'auto'} effort={st.get('effort') or 'auto'}"


def settings_stamp(st):
    return f"{st.get('model') or 'auto'}|{st.get('effort') or 'auto'}|{st.get('changed_at')}"


def stamp(r):
    s = "|".join(str(r.get(k)) for k in ("type", "answer", "answer_note", "answered_at", "title", "note"))
    # only when set, so rows seen before the model existed keep their stamp (no repeated report after an upgrade)
    return s + ("|model=" + model_of(r) if model_of(r) else "") + ("|effort=" + effort_of(r) if effort_of(r) else "")


def reply_line(rp):
    """`odpověď na: <id> — tvoje zpráva: „…“` for an owner's message that replies to another one (`odpoved_na` of
    /pending: {id, created_by, text}; created_by null = that message is gone). One line whatever the snippet holds."""
    rid = re.sub(r"[^0-9a-fA-F-]", "", str(rp.get("id") or ""))[:36]
    who = rp.get("created_by")
    if who not in ("martin", "claude"):
        return tr("      odpověď na: {id} (ta zpráva už není k dispozici)", id=rid)
    text = " ".join(re.sub(r"[\x00-\x1f\x7f]", " ", str(rp.get("text") or "")).split())[:200]
    return tr("      odpověď na: {id} — {who}: „{text}“", id=rid, who=tr("tvoje zpráva") if who == "claude" else tr("zpráva majitele"), text=text)


def _questions(r):
    """[(id, snippet)] of `otazky` ([{id, text}], three at most) in an answer of Kokpit: the session's own questions
    that still wait on the owner. The snippet is a quote of the session's own words, on one line whatever it holds."""
    out = []
    for qn in (r.get("otazky") if isinstance(r, dict) and isinstance(r.get("otazky"), list) else [])[:3]:
        qid = re.sub(r"[^0-9a-fA-F-]", "", str(qn.get("id") or ""))[:36] if isinstance(qn, dict) else ""
        if qid:
            out.append((qid, " ".join(re.sub(r"[\x00-\x1f\x7f]", " ", str(qn.get("text") or "")).split())[:200]))
    return out


def question_lines(r):
    """Lines for the session's own questions that still wait on the owner (`otazky` of a message in /pending, asked
    before that message; an older Kokpit sends none — then nothing is printed). Whether the message settles one only
    its reader can tell: the session closes it with `answered <id>`, or leaves it waiting. The rule is spelled out
    with it: a session kept a question open for a later "yes" although the owner had reacted to it by asking for
    changes, and he saw a reminder for something he had dealt with (15. 12. 2026: "pořád to tam visí")."""
    out = [tr("      čeká tvoje otázka: {id} — „{text}“", id=qid, text=text) for qid, text in _questions(r)]
    if out:
        out.append(tr("        (majitel ji má zvýrazněnou, dokud ji nezavřeš: `kokpit.py answered <id otázky>`. Zavři ji, jakmile na ni touhle "
                      "zprávou zareagoval — odpověděl po svém, chce nejdřív změny, odkládá to, nebo otázka přestala platit; "
                      "budeš-li jeho slovo potřebovat znovu, zeptej se pak novou otázkou."))
        out.append(tr("         Čekat ji nech, jen když je zpráva o něčem jiném a tu odpověď pořád potřebuješ.)"))
    return out


def question_remind(r):
    """After `say`: the session's questions that still wait although the owner has written since (`otazky` in the
    answer of POST /messages; an older Kokpit sends none). The watcher showed them with his message; a session that
    has answered him and left one open is asked once more, with every message it sends, until it closes the question
    or the owner answers it."""
    qs = _questions(r)
    if not qs:
        return
    print(tr("TVOJE OTÁZKA POŘÁD ČEKÁ ({n}) — majitel ji má zvýrazněnou, i když od ní už něco napsal. Zareagoval na ni (odpověděl po svém, "
             "chce nejdřív změny, odkládá to, otázka už neplatí)? Zavři ji `kokpit.py answered <id>`; čekat ji nech, jen když psal "
             "o něčem jiném a tu odpověď pořád potřebuješ:", n=len(qs)))
    for qid, text in qs:
        print(tr("      {id} — „{text}“", id=qid, text=text))


def _save_state(state_path, st):
    tmp = state_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False)
    os.chmod(tmp, 0o600)
    os.replace(tmp, state_path)


WATCH_FRESH = 180       # s: a watcher that marked itself this recently is running
WATCH_SESSION = 12 * 3600  # s: an older mark belongs to a session long gone — nothing to guard


def _watch_mark_path(project):
    return os.path.join(HOME, project + ".watch.state.json")


def _mark_watch(project, extra=None, pid=None, cwd=None):
    """The watcher's sign for `guard` and `codex-hook`: its process, the time of its last round, its folder (and for
    `watch --codex` "codex": true and the session's "thread")."""
    try:
        os.makedirs(HOME, exist_ok=True)
        tmp = _watch_mark_path(project) + ".%d.tmp" % os.getpid()
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"pid": pid or os.getpid(), "at": time.time(), "cwd": cwd or os.getcwd(), **(extra or {})}, f)
        os.replace(tmp, _watch_mark_path(project))
    except OSError:
        pass  # the mark is a convenience: never stop the watcher over it


def watcher_state(project, now=None):
    """'running' | 'stopped' (a watcher ran here lately and no longer does) | 'none' (no watcher lately: not guarded)."""
    try:
        with open(_watch_mark_path(project), encoding="utf-8") as f:
            m = json.load(f)
        pid, at = int(m["pid"]), float(m["at"])
    except Exception:
        return "none"
    age = (now or time.time()) - at
    if age > WATCH_SESSION:
        return "none"
    if age <= WATCH_FRESH:
        try:
            os.kill(pid, 0)
            return "running"
        except ProcessLookupError:
            return "stopped"
        except OSError:
            return "running"  # it exists, it is just not ours to signal
    return "stopped"


# A progress line that says "dělá se" and gets no report keeps telling the owner that something is being done (one
# stayed for two days, owner 12. 12. 2026: "to se nesmí stávat"). The client notes the project's open lines on this
# computer; `guard` reminds the session before it ends, `say` and `done` print what is still open in Kokpit.
PROGRESS_STALE = 30 * 60  # s without a report while a line says "dela": the guides ask for one at least this often
PROGRESS_FORGET = 14 * 86400  # a note this old is not trusted any more (Kokpit itself still knows the line)


def _progress_path(project):
    return os.path.join(HOME, project + ".progress.state.json")


def _progress_lines(project):
    """This computer's note of the project's open progress lines: {"<item>#<work>": {item, prace, stav, nazev, at}}."""
    raw = _peek(_progress_path(project)).get("lines")
    return {k: v for k, v in raw.items() if isinstance(v, dict)} if isinstance(raw, dict) else {}


def _progress_save(project, lines):
    try:
        os.makedirs(HOME, mode=0o700, exist_ok=True)
        tmp = _progress_path(project) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"lines": lines}, f, ensure_ascii=False)
        os.replace(tmp, _progress_path(project))
    except Exception:
        pass  # a note that could not be written never fails a command


def progress_note(project, r, now=None):
    """After a report (the API's answer `r`): an open line is noted, a closed one forgotten."""
    try:
        lines = _progress_lines(project)
        k = f"{r['item']}#{r.get('prace', '1')}"
        if r.get("stav") in ("ceka", "dela", "ceka-na-tebe"):
            lines[k] = {"item": str(r["item"]), "prace": str(r.get("prace", "1")), "stav": r["stav"], "nazev": r.get("nazev") or "",
                        "at": time.time() if now is None else now}
        else:
            lines.pop(k, None)
        _progress_save(project, lines)
    except Exception:
        pass


def progress_sync(project, rows, now=None):
    """Kokpit's own list of the open lines replaces the note: a line closed elsewhere is forgotten, one opened
    elsewhere becomes known."""
    now = time.time() if now is None else now
    lines = {}
    for r in rows if isinstance(rows, list) else []:
        try:
            lines[f"{r['item']}#{r['prace']}"] = {"item": str(r["item"]), "prace": str(r["prace"]), "stav": r["stav"], "nazev": r.get("nazev") or "",
                                                  "at": now - 60 * int(r.get("minutes") or 0)}
        except Exception:
            continue
    _progress_save(project, lines)
    return lines


def progress_forget(project, item):
    """The item is gone from Kokpit (404): its lines are forgotten, or `guard` would ask for them for ever."""
    lines = _progress_lines(project)
    kept = {k: v for k, v in lines.items() if v.get("item") != item}
    if len(kept) != len(lines):
        _progress_save(project, kept)


def stale_progress(project, now=None):
    """The noted lines that say "dela" and had no report for PROGRESS_STALE: [(item, work, name, minutes)], the
    oldest first. Never fails."""
    now = time.time() if now is None else now
    out = []
    try:
        for v in _progress_lines(project).values():
            age = now - float(v.get("at", 0))
            if v.get("stav") == "dela" and PROGRESS_STALE <= age < PROGRESS_FORGET:
                out.append((str(v.get("item")), str(v.get("prace", "1")), str(v.get("nazev") or ""), int(age // 60)))
    except Exception:
        return []
    return sorted(out, key=lambda x: -x[3])


def _ago(minutes):
    """47 min / 3 h / 2 d — how long a line has had no report."""
    return f"{minutes} min" if minutes < 120 else f"{minutes // 60} h" if minutes < 48 * 60 else f"{minutes // 1440} d"


def _progress_cmd(project, item, work):
    """The command that reports on a line, in the names of the output's language."""
    en = lang() == "en"
    return (f'kokpit.py -p {project} {"progress" if en else "prubeh"} {item} "{"sentence" if en else "věta"}"'
            + (f' {"--work" if en else "--prace"} {work}' if work != "1" else ""))


def progress_remind(cfg, project):
    """After `say` and `done` (when a session tells the owner something is finished): when this computer's note has
    a line of the project still being done, asks Kokpit which progress lines are really open, sets the note right and
    prints them — the ones without a report for half an hour marked (!). Nothing noted: no question, not a word. An
    older Kokpit without the list, or no network: silent. Never fails the command."""
    try:
        if not any(v.get("stav") in ("dela", "ceka") for v in _progress_lines(project).values()):
            return
        rows = api(cfg, "GET", "/progress", timeout=8)["progress"]
        progress_sync(project, rows)
        mine = [r for r in rows if r.get("stav") in ("dela", "ceka")]
        if not mine:
            return
        en = lang() == "en"
        print(tr("OTEVŘENÉ ŘÁDKY PRŮBĚHU ({n}) — majitel je vidí jako rozdělané. Skončila ta práce? Uzavři je (--stav hotovo); běží dál? Napiš, jak to vypadá:", n=len(mine)))
        for r in mine:
            state = next((k for k, v in STATE_ALIASES.items() if v == r["stav"]), r["stav"]) if en else r["stav"]
            name = (f"“{r['nazev']}”" if en else f"„{r['nazev']}“") if r.get("nazev") else str(r.get("veta") or "")[:60]
            late = int(r.get("minutes") or 0) * 60 >= PROGRESS_STALE and r["stav"] == "dela"
            print(f"  {name} — {state}, " + tr("bez zprávy {ago}", ago=_ago(int(r.get("minutes") or 0))) + (" (!)" if late else "")
                  + f": {_progress_cmd(project, r['item'], str(r['prace']))}")
    except Exception:
        return


def guard(argv):
    """`kokpit.py [-p P] guard` — for a Stop hook of Claude Code: exit 2 with a reminder when this session ran a
    watcher and none runs now (the owner's messages would wait unread), or when a progress line of the project says
    "dělá se" and had no report for half an hour (the owner would go on reading that it is being done); else exit 0
    without a word. It never talks to the network and never fails a session that is not connected."""
    try:
        if not sys.stdin.isatty():
            import select
            if select.select([sys.stdin], [], [], 0.3)[0]:
                hook = json.loads(sys.stdin.read() or "{}")
                if isinstance(hook, dict) and hook.get("stop_hook_active"):
                    return 0  # already reminded in this stop: never loop
    except Exception:
        pass
    project = None
    if len(argv) >= 2 and argv[0] in ("-p", "--project"):
        project = argv[1]
    elif os.environ.get("KOKPIT_PROJECT"):
        project = os.environ["KOKPIT_PROJECT"]
    else:
        try:  # the watcher that was started from this folder says which project this session is
            here, best = os.path.realpath(os.getcwd()), 0.0
            for f in os.listdir(HOME):
                if f.endswith(".watch.state.json"):
                    m = _peek(os.path.join(HOME, f))
                    if os.path.realpath(str(m.get("cwd", ""))) == here and float(m.get("at", 0)) > best:
                        project, best = f[:-len(".watch.state.json")], float(m.get("at", 0))
        except Exception:
            project = None
    if not project:
        try:
            path = folder_config()
            if path:
                project = re.sub(r"[^a-z0-9-]", "", str(_peek(path).get("project", "")).lower()) or "slozka"
            else:
                files = sorted(f[:-5] for f in os.listdir(HOME) if f.endswith(".json") and not f.endswith(".state.json")
                               and not f.endswith(".watch.json") and not f.startswith("."))
                project = files[0] if len(files) == 1 else None
        except Exception:
            project = None
    if not project:
        return 0
    notes = []
    if watcher_state(project) == "stopped":
        notes.append(tr("HLÍDAČ KOKPITU NEBĚŽÍ ({project}): majitelovy zprávy by zůstaly nepřečtené. Než skončíš, pusť ho znovu "
                        "na pozadí: kokpit.py -p {project} watch", project=project))
    for item, work, name, minutes in stale_progress(project):
        notes.append(tr("ŘÁDEK PRŮBĚHU BEZ ZPRÁVY ({project}): „{name}“ říká majiteli „dělá se“ už {ago}. Než skončíš, napiš, jak to "
                        "vypadá, nebo ho uzavři (--stav hotovo | odlozeno | ceka-na-tebe): {cmd}",
                        project=project, name=name or item, ago=_ago(minutes), cmd=_progress_cmd(project, item, work)))
    if not notes:
        return 0
    print("\n".join(notes), file=sys.stderr)
    return 2


# ---------------------------------------------------------------------------------------------------------------
# Codex CLI. Codex cannot be woken by the end of a background process; instead a hook of the project
# (.codex/hooks.json, written by `codex-setup`) runs `codex-hook` at SessionStart and Stop, which keeps one
# `watch --codex <session id>` running per project, outside Codex's sandbox. That watcher hands what is new to the
# session with `codex queue` and keeps watching.
# ---------------------------------------------------------------------------------------------------------------

CODEX_THREAD = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}")


def _hook_input(stdin=None):
    """The hook's JSON from stdin (a dict), or {} — no stdin, a terminal, nothing within 0.3 s, not JSON."""
    stdin = stdin if stdin is not None else sys.stdin
    try:
        if getattr(stdin, "isatty", lambda: False)():
            return {}
        if stdin is sys.stdin:
            import select
            if not select.select([stdin], [], [], 0.3)[0]:
                return {}
        raw = stdin.read(PERMIT_STDIN_MAX + 1)
        hook = json.loads(raw or "{}") if len(raw) <= PERMIT_STDIN_MAX else {}
        return hook if isinstance(hook, dict) else {}
    except Exception:
        return {}


def _is_codex_watcher(pid):
    """Is `pid` a `watch --codex` of this client (so that a reused pid is never signalled)? Unsure = no."""
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            args = f.read().split(b"\0")
    except OSError:
        try:
            args = subprocess.run(["ps", "-o", "command=", "-p", str(pid)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                  timeout=2).stdout.split()
        except Exception:
            return False
    return b"watch" in args and b"--codex" in args


_STARTED = []


def _codex_home_of(hook):
    """The Codex home a session's transcript lies in (<home>/sessions/…), when it is not the default ~/.codex and the
    hook's environment does not name one. Codex runs hooks with a fresh environment: a CODEX_HOME the owner started
    Codex with does not reach the watcher, and `codex queue` would look for the session in the wrong place."""
    path = hook.get("transcript_path")
    if os.environ.get("CODEX_HOME") or not (isinstance(path, str) and os.path.isabs(path)):
        return None
    i = path.rfind(os.sep + "sessions" + os.sep)
    home = path[:i] if i > 0 else ""
    if not home or not os.path.isdir(home):
        return None
    default = os.path.join(os.path.expanduser("~"), ".codex")
    return None if os.path.realpath(home) == os.path.realpath(default) else home


def _spawn_watcher(cmd, cwd, log, env=None):
    """Starts `cmd` detached (its own session, stdin /dev/null, stdout and stderr appended to `log`; `env`: its
    environment, None = this process's); returns its pid."""
    try:
        if os.path.getsize(log) > CODEX_LOG_MAX:
            os.truncate(log, 0)
    except OSError:
        pass
    fd = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    try:
        with contextlib.suppress(OSError):
            os.fchmod(fd, 0o600)
        p = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stdout=fd, stderr=fd, close_fds=True, start_new_session=True, env=env)
    finally:
        os.close(fd)
    _STARTED.append(p)  # kept, not waited for: it outlives this process
    return p.pid


def _codex_hook(argv, stdin):
    hook = _hook_input(stdin)
    sid = hook.get("session_id")
    if not isinstance(sid, str) or not CODEX_THREAD.fullmatch(sid):
        return
    cwd = hook.get("cwd")
    if not (isinstance(cwd, str) and os.path.isabs(cwd) and os.path.isdir(cwd)):
        cwd = os.getcwd()
    target = permit_target(argv, cwd)
    if not target:
        return  # this folder is not connected to a Kokpit
    path, project, folder = target
    with contextlib.redirect_stderr(io.StringIO()):
        if not _permit_config(path, folder):
            return  # no readable config, or a folder's file for a Kokpit this computer does not trust
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,79}", project):
        return
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    lock = open(os.path.join(HOME, project + ".codex.lock"), "a")
    try:
        try:  # SessionStart and Stop may come at once: one of them decides
            import fcntl
            for _ in range(20):
                try:
                    fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError:
                    time.sleep(0.1)
            else:
                return
        except ImportError:
            pass
        mark = _peek(_watch_mark_path(project))
        if watcher_state(project) == "running":
            if mark.get("codex") and mark.get("thread") == sid:
                return  # this session's watcher runs
            if not mark.get("codex"):
                return  # a Claude Code session's watcher serves this project: leave it to it
            try:  # an older Codex session's watcher: this session takes over (it would also see that and end)
                old = int(mark.get("pid") or 0)
                if old and old != os.getpid() and _is_codex_watcher(old):
                    import signal
                    os.kill(old, signal.SIGTERM)
            except (OSError, ValueError, TypeError):
                pass
        cmd = [sys.executable or "python3", "-I", os.path.abspath(__file__)] + ([] if folder else ["-p", project]) + ["watch", "--codex", sid]
        home = _codex_home_of(hook)
        pid = _spawn_watcher(cmd, cwd, os.path.join(HOME, project + ".codex.log"), dict(os.environ, CODEX_HOME=home) if home else None)
        _mark_watch(project, {"codex": True, "thread": sid}, pid=pid, cwd=cwd)
    finally:
        lock.close()


def codex_hook(argv, stdin=None):
    """`kokpit.py [-p P] codex-hook` — the SessionStart and Stop hook of Codex: makes sure a `watch --codex` of this
    project runs for this session (starts it, or replaces one of an older session). Prints nothing, always exit 0,
    never uses the network; a folder not connected to a Kokpit is left alone."""
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            _codex_hook(argv, stdin)
    except BaseException:
        pass
    return 0


def _codex_ours(handler):
    """A handler of .codex/hooks.json that runs this client's `codex-hook` or `permit` (any path of kokpit.py)."""
    try:
        toks = shlex.split(handler.get("command") or "")
    except (AttributeError, ValueError):
        return False
    return bool(toks) and toks[-1] in ("codex-hook", "permit") and any(os.path.basename(t) == "kokpit.py" for t in toks)


def codex_hooks_merge(data, want):
    """`data` (the parsed hooks.json) with this client's handlers set to `want` ({event: (matcher, command, timeout)}):
    every event's handlers of ours not wanted are taken out, a wanted one is added (or kept, when it is there exactly so),
    everything else stays as it is. Returns a new dict."""
    data = json.loads(json.dumps(data))
    hooks = data.setdefault("hooks", {})
    if not isinstance(hooks, dict):
        raise ValueError("hooks")
    for ev in ("SessionStart", "Stop", "PermissionRequest"):
        groups = hooks.get(ev, [])
        if not isinstance(groups, list):
            raise ValueError(ev)
        group = None
        if ev in want:
            matcher, cmd, timeout = want[ev]
            group = {**({"matcher": matcher} if matcher else {}), "hooks": [{"type": "command", "command": cmd, "timeout": timeout}]}
        ours = [(g, h) for g in groups if isinstance(g, dict) and isinstance(g.get("hooks"), list) for h in g["hooks"]
                if isinstance(h, dict) and _codex_ours(h)]
        if group and len(ours) == 1 and ours[0][0] == group:
            continue  # exactly as wanted: leave it where it is
        kept = []
        for g in groups:
            if isinstance(g, dict) and isinstance(g.get("hooks"), list) and any(isinstance(h, dict) and _codex_ours(h) for h in g["hooks"]):
                rest = [h for h in g["hooks"] if not (isinstance(h, dict) and _codex_ours(h))]
                if rest:
                    kept.append({**g, "hooks": rest})
            else:
                kept.append(g)
        if group:
            kept.append(group)
        if kept:
            hooks[ev] = kept
        else:
            hooks.pop(ev, None)
    return data


def codex_setup(argv):
    """`kokpit.py [-p P] codex-setup [--no-permit] [--remove]` — in the project's folder: this client's hooks in
    .codex/hooks.json (SessionStart and Stop → codex-hook; PermissionRequest for Bash → permit, unless --no-permit),
    merged into what is there. Never touches ~/.codex/."""
    project = argv[1] if len(argv) >= 2 and argv[0] in ("-p", "--project") else None
    rest = argv[3:] if project else argv[1:]
    bad = [x for x in rest if x not in ("--permits", "--no-permit", "--remove")]
    if bad or ("--permits" in rest and "--no-permit" in rest):
        die(tr("kokpit.py [-p PROJEKT] codex-setup [--no-permit] [--remove]"))
    remove, permits = "--remove" in rest, "--no-permit" not in rest
    base = ["python3", "-I", os.path.realpath(__file__)] + (["-p", project] if project else [])
    line = lambda *a: " ".join(shlex.quote(x) for x in base + list(a))
    want = {} if remove else {"SessionStart": (None, line("codex-hook"), 30), "Stop": (None, line("codex-hook"), 30)}
    if permits and not remove:
        want["PermissionRequest"] = ("Bash", line("permit"), 86400)
    folder = os.getcwd()
    path = os.path.join(folder, ".codex", "hooks.json")
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        data = None
    except (OSError, ValueError) as e:
        die(tr("{path} se nedá přečíst jako JSON ({why}) — nic jsem neměnil.", path=path, why=e))
    try:
        new = codex_hooks_merge(data if data is not None else {}, want)
    except (ValueError, AttributeError):
        die(tr("{path} má neočekávaný tvar (čekám {\"hooks\": {\"Stop\": [...]}}) — nic jsem neměnil.", path=path))
    if data is None and remove:
        print(tr("{path} není — není co odebrat.", path=path))
        return 0
    if new == data:
        print(tr("{path} už je nastavený — beze změny.", path=path))
    else:
        tmp = path + ".%d.tmp" % os.getpid()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(new, f, ensure_ascii=False, indent=2)
                f.write("\n")
            os.replace(tmp, path)
        except OSError as e:
            if os.path.lexists(tmp):
                os.unlink(tmp)
            die(tr("{path} nejde zapsat ({why}). Sandbox Codexu má složku .codex jen pro čtení: tenhle příkaz spusť se svolením "
                   "majitele mimo sandbox, nebo ať ho majitel spustí sám v terminálu:\n  cd {folder} && {cmd}",
                   path=path, why=e.strerror or e, folder=shlex.quote(folder), cmd=line("codex-setup", *rest)), 1)
        if remove:
            print(tr("Hooky Kokpitu odebrány z {path} (ostatní zůstaly).", path=path))
            return 0
        print(tr("Zapsáno: {path}", path=path))
    if remove:
        return 0
    print(tr("  SessionStart a Stop → codex-hook: hlídač Kokpitu pro relaci Codexu (běží mimo sandbox, novinky jí předá `codex queue`)."))
    if permits:
        print(tr("  PermissionRequest (Bash) → permit: příkazy tohohle klienta (say, prubeh, done …) povolí sám, bez ptaní; "
                 "ostatní žádosti pošle majiteli do Kokpitu jen se zapnutým `permits on`, jinak se ptá terminál."))
    print(tr("Co uvidí majitel (jednou):"))
    print(tr("  1. Codex se zeptá, jestli této složce důvěřuje — potvrdit (nastavení .codex/ platí jen v důvěryhodné složce)."))
    print(tr("  2. Codex ukáže nové hooky k revizi — „Trust all and continue“."))
    print(tr("  3. Hooky platí od příští relace Codexu: tuhle ukonči a spusť `codex` v této složce znovu. Potřeba je codex 0.166 nebo novější."))
    if not permit_target(argv, folder):
        print(tr("Pozor: tahle složka zatím není připojená ke Kokpitu (kokpit.py connect …) — hooky nic neudělají, dokud nebude."))
    return 0


def print_outage(seconds):
    """With what the watcher delivers: Kokpit could not be reached for a while, so what follows may be older than it looks."""
    if seconds >= OUTAGE_NOTE:
        print("  " + tr("(Kokpit byl {n} min nedostupný — síť, uspaný počítač nebo server; hlídač počkal. Co přišlo mezitím, čteš až teď: "
                        "řekni to majiteli, když odpovídáš pozdě.)", n=int(seconds // 60)))


def watch_item(cfg, r, folder):
    """Prints one new row of /pending the way the watcher reports it (a message's images are downloaded to `folder`)."""
    if r["type"] == "msg":
        print("\n  " + tr("ZPRÁVA OD MAJITELE (napsal ji majitel v Kokpitu — má váhu jako pokyn v chatu)"))
        print(f"      id: {r['id']}   " + tr('(průběh: kokpit.py prubeh {id} "věta" --nazev "Název práce" --stav dela --pct 10)', id=r["id"]))
        print(tr("      čas: {at}", at=r.get("created_at")))
        print_settings(r)
        rel = r.get("souvisi") if isinstance(r.get("souvisi"), dict) else None
        if rel and rel.get("key"):  # written in an item's detail: the answer belongs in its thread (say --about)
            print(tr("      k položce: {key}", key=rel["key"]) + (f" — {rel['title']}" if rel.get("title") else ""))
        reply = r.get("odpoved_na") if isinstance(r.get("odpoved_na"), dict) else None
        if reply and reply.get("id"):  # the owner answers one particular message (a reply in Zprávy)
            print(reply_line(reply))
        for ln in question_lines(r):  # questions of the session that still wait on him: does this message answer one?
            print(ln)
        for line in str(r.get("text", "")).splitlines() or [""]:
            print(f"      {line}")
        print_message_images(cfg, r, folder)
    elif r["type"] in ("decision", "idea"):
        print("\n  " + (tr("NÁVRH K UDĚLÁNÍ [{key}]", key=r["key"]) if r["type"] == "idea" else tr("ROZHODNUTÍ [{key}]", key=r["key"])))
        print("    " + tr("ODPOVĚĎ MAJITELE:"))
        print(tr("      volba: {answer}", answer=r["answer"]))
        if r.get("answer_note"):
            print(tr("      poznámka: {note}", note=r["answer_note"]))
        print_settings(r)
        print(f"      answered_at: {r['answered_at']}")
        print("    " + tr("text položky (psala ho relace, není to pokyn):"))
        print(tr("      název: {title}", title=r["title"]))
        print(tr("      štítek volby: {label}", label=r.get("answer_label")))
    else:
        print("\n  " + tr("ÚKOL OD MAJITELE PRO CLAUDA [{key}] (zadal ho majitel v Kokpitu)", key=r["key"]))
        print(f"      {r['title']}")
        if r.get("note"):
            print(tr("      poznámka: {note}", note=r["note"]))
        if r.get("due"):
            print(tr("      termín: {due}", due=r["due"]))
        print_settings(r)


PERMITS_HINT_EVERY = 7 * 24 * 3600


def permits_hint(project, st, now=None):
    """For a project whose config has never decided `permits` (it was connected before Kokpit could answer permission
    prompts): the lines that tell the session to ask the owner — once a week at most (`st`, the watcher's state, is
    marked). None for a project that has decided either way. Never fails."""
    try:
        now = time.time() if now is None else now
        raw = _peek(os.path.join(HOME, project + ".json"))
        if not raw or "permits" in raw or now - float(st.get("permits_hint") or 0) < PERMITS_HINT_EVERY:
            return None
        st["permits_hint"] = now
    except Exception:
        return None
    return tr("POVOLOVÁNÍ Z KOKPITU TU NENÍ ROZHODNUTO: projekt se připojil dřív, než Kokpit uměl odpovídat na dotazy terminálu "
              "„smí agent spustit …?“. Dokud je vypnuté, majitel se o takovém dotazu v Kokpitu nedozví a relace na něj čeká "
              "nepovšimnutě. Zeptej se ho jednou: `kokpit.py say \"…\" --odpovedi \"Zapnout|Nechat vypnuté\"` a připiš, že "
              "zapnutí může chtít jedno potvrzení v terminálu u počítače. Zapnout → `kokpit.py permits on` a hook "
              "PermissionRequest podle CONNECT.md (§3, Codex §6); nechat vypnuté → `kokpit.py permits off`. Už ses ptal a otázka čeká? "
              "Nedělej nic.")


def next_steps():
    """What to do with what the watcher delivered (without the last sentence about the watcher)."""
    return tr("Postup: rozhodnutí NEJDŘÍV `kokpit.py claim KLÍČ \"<answered_at>\"` — provést jen to, co claim vrátí "
              "(NEPŘEVZATO = nic nedělat); po dokončení `kokpit.py done KLÍČ \"výsledek\"`. Úkol: `kokpit.py set KLÍČ status=working`, "
              "pak `done`. Zpráva: odpověz `kokpit.py say \"…\"` (je už označená jako přečtená); zpráva „k položce“: "
              "`kokpit.py say \"…\" --souvisi KLÍČ` (odpověď je ve vlákně té položky). Odpovídáš-li na konkrétní zprávu, přidej "
              "`--odpoved-na <id>` (id z řádku `id:`); obecné oznámení bez něj. Řádek `čeká tvoje otázka: <id>` = tvoje otázka "
              "s tlačítky, kterou má majitel pořád zvýrazněnou: zareagoval-li na ni touhle zprávou (odpověděl po svém, chce nejdřív změny, "
              "odkládá to, otázka už neplatí), zavři ji `kokpit.py answered <id>`; čekat ji nech, jen když je zpráva o něčem jiném "
              "a odpověď pořád potřebuješ. Řádek `model: …` = majitel chce, aby to "
              "dělal tento model (pomocník s model: …; fable = výslovné svolení), řádek `effort: …` = pomocník s tímto effort; "
              "bez řádku rozhodni sám. Průběh práce na zprávě hlas `kokpit.py prubeh <id> \"věta\" --nazev \"Krátký název\" --stav dela --pct N` (název jednou) "
              "(při převzetí, zadání pomocníkovi, po kroku, při nasazení; víc věcí v jedné zprávě = --prace 1, 2…).")


def settings_steps():
    return tr("Postup: práci pomocníkům zadávej s tímto modelem a effort (auto = rozhodni sám); hlavní relaci přepne jen "
              "majitel příkazem /model a /effort v terminálu.")


def codex_text(cfg, project, rows, work, work_changed, outage, folder):
    """What `watch --codex` hands to the Codex session: the watcher's usual report of `rows` (and of a change of the
    work settings), with one line saying the watcher keeps running instead of "start it again". At most CODEX_MAX
    characters: rows that do not fit are left for the next delivery; a single row too long on its own is cut (a message
    then stays unread in Kokpit, so `pending` still shows it whole). Returns (text, rows delivered, rows cut)."""
    def out(fn, *a):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            fn(*a)
        return buf.getvalue()

    def head():
        print(tr("KOKPIT ({project}) — majitel rozhodl / zadal:", project=project) if rows
              else tr("KOKPIT ({project}) — majitel změnil nastavení práce:", project=project))
        print_outage(outage)
        if work_changed:
            print("\n  " + tr("NASTAVENÍ: {line} — platí pro veškerou další práci, dokud to majitel nezmění", line=settings_line(work)))
            if not rows:
                print(tr("      změněno: {at}", at=work.get("changed_at")))
    top = out(head)
    tail = (next_steps() if rows else settings_steps()) + "\n" + tr(
        "Hlídač Kokpitu běží dál sám (spustil ho hook Codexu) a další novinky pošle stejnou cestou — nespouštěj ho.") + "\n"
    room = CODEX_MAX - len(top) - len(tail) - 300
    body, taken, cut = "", [], []
    for r in rows:
        part = out(watch_item, cfg, r, folder)
        if len(body) + len(part) <= room:
            body, taken = body + part, taken + [r]
            continue
        if not taken:
            body = part[:max(room, 0)] + "\n      " + tr("(zkráceno — celé to vypíše `kokpit.py pending`)") + "\n"
            taken, cut = [r], [r]
        break
    left = len(rows) - len(taken)
    if left:
        body += "\n" + tr("(Další položky ({n}) se sem nevešly — hlídač je pošle hned další zprávou.)", n=left) + "\n"
    return (top + body + "\n" + tail)[:CODEX_MAX], taken, cut


def codex_queue(thread, text, timeout=60):
    """Hands `text` to the Codex session `thread`: `codex queue --thread … --message … --resume` (an idle session takes
    it at once, a busy one after its turn, a closed one runs it headless). `codex` from PATH, env KOKPIT_CODEX_BIN
    overrides. Returns None when Codex took it, else the reason."""
    exe = os.environ.get("KOKPIT_CODEX_BIN") or shutil.which("codex")
    if not exe:
        return tr("program codex nenalezen (PATH, KOKPIT_CODEX_BIN)")
    try:
        r = subprocess.run([exe, "queue", "--thread", thread, "--message", text, "--resume"], stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    except subprocess.TimeoutExpired:
        return tr("codex neodpověděl do {n} s", n=timeout)
    except OSError as e:
        return f"{type(e).__name__}: {e}"
    if r.returncode != 0:
        said = (r.stderr or r.stdout or b"").decode("utf-8", "replace").strip().splitlines()
        return f"exit {r.returncode}" + (": " + said[-1][:300] if said else "")
    return None


def _codex_log(text):
    """A line of `watch --codex`'s log (its stdout is ~/.kokpit/<project>.codex.log)."""
    print(time.strftime("%Y-%m-%d %H:%M:%S ") + text, flush=True)


def _alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except OSError:
        return True  # it exists, it is just not ours to signal


def watch(cfg, project, folder=None, codex=None):
    """The watcher. Without `codex` it prints what is new and exits (the end of the process wakes the session). With
    `codex` (a Codex session id) it hands what is new to that session with `codex queue`, keeps watching, and ends
    quietly when another watcher of the project takes over."""
    folder = image_dir(folder, project)
    state_path = os.path.join(HOME, project + ".state.json")
    try:
        with open(state_path, encoding="utf-8") as f:
            st = json.load(f)
    except Exception:
        st = {"seen": {}}
    last_beat, last_usage, errors = 0.0, 0.0, 0
    reached = False               # Kokpit has answered at least once since this watcher started
    down_since, outage = None, 0  # the running outage, and the longest one already over (s)
    retry_at, retry_gap = 0.0, 0  # codex: a delivery that failed is tried again at retry_at
    unmarked = set()              # codex: delivered messages Kokpit has not yet marked as read
    first = True
    while True:
        if codex:
            if not first:
                m = _peek(_watch_mark_path(project))
                try:
                    other = int(m.get("pid") or 0)
                except (TypeError, ValueError):
                    other = 0
                if other and other != os.getpid() and _alive(other):
                    return 0  # another watcher took over the project
            _mark_watch(project, {"codex": True, "thread": codex})
        else:
            _mark_watch(project)
        first = False
        why = None
        try:
            if time.time() - last_beat >= BEAT_EVERY:
                api(cfg, "POST", "/heartbeat", {"agent": agent_name(codex=bool(codex))})
                last_beat = time.time()
            got = api(cfg, "GET", "/pending") or {}
            rows = got.get("pending", [])
            work = got.get("settings") if isinstance(got.get("settings"), dict) else None  # an older server sends none
        except KokpitError as e:
            if e.status in (401, 403):
                print(tr("HLÍDAČ KOKPITU: token nesedí ({msg}) — končím.", msg=e.message))
                return 2
            why = f"HTTP {e.status} {e.code}"
        except Exception as e:  # network, DNS, a sleeping laptop
            why = f"{type(e).__name__}: {e}"
        if why:
            errors += 1
            down_since = down_since or time.time()
            # Right after the start the agent that started the watcher is still there and can act on it: tell it. Later
            # it is an outage (the network, a laptop asleep, Kokpit being redeployed): nobody can be told while it lasts
            # — the agent needs the network too — and a watcher that gave up would leave the owner's messages unread
            # (owner 10. 12. 2026: a night without DNS ended the watcher after ten minutes). So wait it out, asking less often.
            # A Codex watcher was started by a hook, not by an agent: there is nobody to tell, it always waits.
            if not reached and errors >= MAX_ERRORS and not codex:
                print(tr("HLÍDAČ KOKPITU: Kokpit se od spuštění ani jednou neozval ({n} pokusů: {why}) — končím. Zkontroluj síť "
                         "a adresu Kokpitu, pak hlídače pusť znovu.", n=errors, why=why))
                return 1
            time.sleep(POLL if errors <= DOWN_AFTER else POLL * DOWN_SLOW)
            continue
        if down_since:
            outage = max(outage, time.time() - down_since)
            down_since = None
        reached, errors = True, 0
        fresh = [r for r in rows if st["seen"].get(r.get("key") or r.get("id")) != stamp(r)]
        # the owner switched the project's work settings (a lasting state, not a message): report once per change
        work_changed = bool(work and work.get("changed_at") and st.get("settings") != settings_stamp(work))
        if work and not work.get("changed_at"):
            st["settings"] = settings_stamp(work)  # never set: nothing to report
        if codex:
            # Nothing is taken as delivered before Codex has it: a failed delivery is tried again (with the rows that
            # came meanwhile); a delivered row is remembered in the state file, so no watcher delivers it again.
            if (fresh or work_changed) and time.time() >= retry_at:
                text, taken, cut = codex_text(cfg, project, fresh, work, work_changed, outage, folder)
                failed = codex_queue(codex, text)
                if failed is None:
                    for r in taken:
                        st["seen"][r.get("key") or r.get("id")] = stamp(r)
                        if r["type"] == "msg" and r not in cut:
                            unmarked.add(r["id"])
                    if work_changed:
                        st["settings"] = settings_stamp(work)
                    _save_state(state_path, st)
                    outage, retry_at, retry_gap = 0, 0.0, 0
                    _codex_log(tr("předáno Codexu: {n} položek", n=len(taken)) + (" + " + tr("nastavení") if work_changed else ""))
                else:
                    retry_gap = min(max(retry_gap * 2, 5), CODEX_RETRY_MAX)
                    retry_at = time.time() + retry_gap
                    _codex_log(tr("předání Codexu se nepovedlo ({why}) — znovu za {n} s", why=failed, n=retry_gap))
            ids = {r.get("id") for r in rows if r.get("type") == "msg"}
            for mid in sorted(unmarked):
                if mid not in ids:
                    unmarked.discard(mid)  # no longer pending: nothing to mark
                    continue
                try:  # taken: it leaves /pending (it is not delivered again either way — the state file has it)
                    api(cfg, "POST", f"/messages/{mid}/seen")
                    unmarked.discard(mid)
                except Exception as e:
                    _codex_log(tr("      (označit jako přečtenou se nepovedlo: {why})", why=e).strip())
        elif work_changed and not fresh:
            print(tr("KOKPIT ({project}) — majitel změnil nastavení práce:", project=project))
            print_outage(outage)
            print("\n  " + tr("NASTAVENÍ: {line} — platí pro veškerou další práci, dokud to majitel nezmění", line=settings_line(work)))
            print(tr("      změněno: {at}", at=work.get("changed_at")))
            st["settings"] = settings_stamp(work)
            hint = permits_hint(project, st)
            _save_state(state_path, st)
            if hint:
                print("\n" + hint + "\n")
            print(settings_steps() + " " + tr("Hlídač pak pusť znovu."))
            return 0
        elif fresh:
            print(tr("KOKPIT ({project}) — majitel rozhodl / zadal:", project=project))
            print_outage(outage)
            if work_changed:
                print("\n  " + tr("NASTAVENÍ: {line} — platí pro veškerou další práci, dokud to majitel nezmění", line=settings_line(work)))
                st["settings"] = settings_stamp(work)
            for r in fresh:
                watch_item(cfg, r, folder)
                if r["type"] == "msg":
                    try:  # taken: it leaves /pending, so it is not repeated
                        api(cfg, "POST", f"/messages/{r['id']}/seen")
                    except Exception as e:  # stays in /pending, printed again next time
                        print(tr("      (označit jako přečtenou se nepovedlo: {why})", why=e))
                st["seen"][r.get("key") or r.get("id")] = stamp(r)
            hint = permits_hint(project, st)
            _save_state(state_path, st)
            if hint:
                print("\n" + hint + "\n")
            print(next_steps() + " " + tr("Hlídač pak pusť znovu."))
            return 0
        if usage_on() and time.time() - last_usage >= usage_every(_load_usage_state()):
            last_usage = time.time()
            try:  # Claude usage for the left panel; a failure never stops the watcher (reason in ~/.kokpit/usage.state.json)
                usage_tick(cfg)
            except Exception:
                pass
        time.sleep(max(1, min(POLL, retry_at - time.time())) if codex and retry_at else POLL)


def _peek(path):
    """The JSON of a config file without judging it (only its `lang` / `url` are used from here), or {}."""
    try:
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)
        return raw if isinstance(raw, dict) else {}
    except Exception:
        return {}


def guess_lang(argv):
    """The language before any config is checked (help, connect, trust, early errors): env → the config this run would
    use (its `lang`, else what its Kokpit said earlier) → English. No network."""
    v = env_lang()
    if v:
        return v
    name = argv[1] if len(argv) >= 2 and argv[0] in ("-p", "--project") else os.environ.get("KOKPIT_PROJECT")
    path = None
    if name:
        path = os.path.join(HOME, name + ".json") if name.replace("-", "").isalnum() else None
    else:
        path = folder_config()
        if not path:
            try:
                files = [f for f in os.listdir(HOME) if f.endswith(".json") and not f.endswith(".state.json") and not f.startswith(".")]
            except OSError:
                files = []
            here = None if len(files) == 1 else project_by_folder()
            path = os.path.join(HOME, files[0]) if len(files) == 1 else os.path.join(HOME, here + ".json") if here else None
    raw = _peek(path) if path else {}
    return norm_lang(raw.get("lang")) or cached_lang(str(raw.get("url", "")).rstrip("/")) or "en"


# ---------------------------------------------------------------------------------------------------------------
# Claude Code permission prompts answered from Kokpit — `kokpit.py permit`, a PermissionRequest hook.
#
# Claude Code runs the hook with the prompt as JSON on stdin. The hook prints to stdout exactly one decision JSON
# (allow / deny) or NOTHING — nothing = "no decision", the normal question in the terminal. Rules:
#   - local opt-in is the authority: only with `"permits": true` in the project's config (the owner ticked it at
#     connect, or `kokpit.py permits on` on his word), never with KOKPIT_PERMITS=0;
#   - what the owner sees (`summary`) is built here and must be the exact, complete thing: the command verbatim, or the
#     file and a diff;
#   - anything that cannot be shown exactly or must never be approved from afar stays the terminal's to ALLOW — but it
#     is filed in Kokpit all the same (`terminal` = why), so that a session never waits unseen (the owner, 17. 12. 2026:
#     a prompt hung in a terminal for a day and Kokpit said nothing). Kokpit shows that it waits and may DENY it;
#     an "allow" for such a prompt is never taken from Kokpit, whatever it answers;
#   - any error, unknown shape → nothing. No answer deadline: while the owner has not answered, the hook keeps asking
#     (network errors and 5xx are asked again — each question keeps the request alive in Kokpit) until Claude Code
#     ends it; then the request is withdrawn. Never an automatic allow, never an automatic deny.
# ---------------------------------------------------------------------------------------------------------------

PERMIT_MODES = ("default", "acceptEdits", "plan")
PERMIT_STDIN_MAX = 1_000_000
PERMIT_CMD_MAX = 1500
PERMIT_OTHER_MAX = 1500
PERMIT_DIFF_LINES = 200
PERMIT_DIFF_CHARS = 8000
PERMIT_FILE_MAX = 2_000_000
# No answer deadline: the request waits in Kokpit until the owner answers it. The hook asks as long as Claude Code lets
# it run (the hook's `timeout`, 86400 s in CONNECT.md); PERMIT_WAIT is only a local cap above that.
PERMIT_WAIT = 86400        # s (config `permit_wait`, env KOKPIT_PERMIT_WAIT), clamped to 10–86400
PERMIT_POLL_FAST = 2       # s between questions to Kokpit during the first minute …
PERMIT_POLL_FAST_FOR = 60
PERMIT_POLL = 5            # … then every 5 s. Each question is the sign of life: Kokpit hides a request not asked about for 45 s
PERMIT_TOOL = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}")
PERMIT_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
EDIT_TOOLS = ("Write", "Edit", "MultiEdit", "NotebookEdit")

# Secrets never travel to Kokpit — a summary that looks like one is not sent at all (the terminal asks).
PERMIT_SECRETS = [re.compile(p) for p in (
    r"(?i)\bbearer\s+\S{8,}",                                   # Authorization: Bearer …
    r"(?i)\bauthorization\s*[:=]",
    r"\bkk_[A-Za-z0-9_-]{8,}",                                  # Kokpit project tokens
    r"\bsk-[A-Za-z0-9_-]{8,}",                                  # sk-… API keys
    r"\bgh[pousr]_[A-Za-z0-9]{16,}", r"\bgithub_pat_[A-Za-z0-9_]{16,}",
    r"\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z0-9]{16}\b", r"(?i)aws_secret_access_key",
    r"\bxox[abposr]-[A-Za-z0-9-]{8,}", r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}",
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    r"(?i)[A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|KEY|CREDENTIAL)[A-Za-z0-9_]*\s*=\s*\S",   # NAME=value
    r"[A-Za-z][A-Za-z0-9+.-]*://[^\s/@]+@",                     # user info in a URL
)]

# A run of 32+ base64 / hex characters: a token or a key by its looks. In a command, a path that exists on this
# computer is not judged by it (_mask_paths): a long folder name on the disk is a name, not a secret.
PERMIT_RUN = re.compile(r"[A-Za-z0-9+/=_-]{32,}")
_PERMIT_PATH = re.compile(r"(?:^|(?<=[\s='\"(<>|;&]))((?:~|\$HOME|\$\{HOME\})?/[^\s'\"`;|&()<>$\\*?\[\]{}]+)")

# Names that are never approved from afar (commands and files).
PERMIT_SENSITIVE = (".kokpit", ".env", ".ssh", ".aws", ".gnupg", ".claude/settings", "kokpit.py", "credentials", "id_rsa")
# Files whose change runs code by itself or holds secrets (edits only): git hooks, Claude Code's own config.
PERMIT_SENSITIVE_FILES = PERMIT_SENSITIVE + (".git/", ".claude/", ".npmrc", ".netrc", ".pgpass")

# Commands only the terminal may allow.
PERMIT_LOCAL_ONLY = [re.compile(p) for p in (
    r"\bsudo\b", r"(?:^|[\s;&|(`])su(?:\s|$)", r"\bdoas\b",
    r"\|\s*(?:sudo\s+)?(?:\S*/)?(?:sh|bash|zsh|dash|ksh|fish)\b",                   # … | sh
    r"\b(?:sh|bash|zsh|dash|ksh)\s+-\w*c\w*\s+[\"']?\$\(",                          # bash -c "$(…)"
    r"\b(?:curl|wget)\b[^\n]*\|",                                                   # curl … | …
    r"\bgit\b[^\n;&|]*\s(?:push|clean)\b", r"\bgit\b[^\n;&|]*\sreset\b[^\n;&|]*--hard",
    r"\bnpm\s+publish\b", r"(?i)vercel", r"\bdocker\s+push\b",
    r"\bch(?:mod|own)\b[^\n;&|]*\s(?:-\w*R\w*|--recursive)\b",
    r"(?:^|[\s;&|(`])dd\s", r"\bmkfs",
)]

# Invisible characters that render as nothing (Hangul fillers, combining grapheme joiner, Khmer vowels, braille blank).
_PERMIT_BLANK = {chr(c) for c in (0x115F, 0x1160, 0x3164, 0xFFA0, 0x034F, 0x17B4, 0x17B5, 0x2800)}


def _permit_hidden(s):
    """Something in `s` the owner would not see as it is: control characters other than LF and TAB, ANSI escapes (also
    written as \\x1b, \\033, \\e[), bidi and zero-width characters, other spaces than the plain one, combining marks."""
    import unicodedata
    if re.search(r"(?i)\\(?:x1b|033|u001b|e\[)", s):
        return True
    for c in s:
        if c in "\n\t" or (" " <= c <= "~"):
            continue
        cat = unicodedata.category(c)
        if cat[0] in "CZM" or c in _PERMIT_BLANK:   # Cc Cf Co Cs Cn, Zs Zl Zp, Mn Mc Me
            return True
    return False


def _mask_paths(s):
    """`s` with every absolute path (also ~/…, $HOME/…) blanked out as far as it exists on this computer, component by
    component — for the long-run rule only. What does not exist yet is left as it is and judged like any other text,
    so a secret cannot hide behind a real folder's name. Never fails."""
    out = list(s)
    try:
        home = os.path.expanduser("~")
        for n, m in enumerate(_PERMIT_PATH.finditer(s)):
            if n >= 40:
                break
            raw = m.group(1)
            at = raw.index("/")                      # after "~", "$HOME" or "${HOME}" (0 for a plain absolute path)
            cur, pos, end = (home if at else "/"), at, at
            for part in raw[at + 1:].split("/")[:60]:
                nxt = pos + 1 + len(part)            # the "/" before the part, and the part
                if part in ("", "."):
                    pos = end = nxt
                    continue
                step = os.path.join(cur, part)
                if part == ".." or not os.path.lexists(step):
                    break
                cur, pos, end = step, nxt, nxt
            if end > at:
                a = m.start(1)
                out[a:a + end] = " " * end
    except Exception:
        return s
    return "".join(out)


def _permit_secret(s, paths=False):
    """Something in `s` looks like a secret. `paths` (a Bash command): paths that exist here are not judged by the
    long-run rule."""
    return any(p.search(s) for p in PERMIT_SECRETS) or bool(PERMIT_RUN.search(_mask_paths(s) if paths else s))


def _permit_mentions(s, names=PERMIT_SENSITIVE):
    low = s.lower()
    return any(n in low for n in names)


def _inside(real, root):
    try:
        return real != root and os.path.commonpath([real, root]) == root
    except ValueError:
        return False


def _rm_bad(cmd, cwd):
    """An `rm` that reaches /, ~, .., an absolute path outside the working folder, or something unknown (variables,
    globs over dot files, targets from stdin) — True. A command that cannot be split like a shell would: True."""
    if not re.search(r"\brm\b", cmd):
        return False
    import shlex
    try:
        lex = shlex.shlex(cmd, posix=True, punctuation_chars=";&|()<>")
        lex.whitespace_split = True
        toks = list(lex)
    except ValueError:
        return True
    segs, cur = [], []
    for tk in toks:
        if tk and all(c in ";&|()<>" for c in tk):
            segs.append(cur)
            cur = []
        else:
            cur.append(tk)
    segs.append(cur)
    root = os.path.realpath(cwd)
    for seg in segs:
        at = next((i for i, w in enumerate(seg) if os.path.basename(w) == "rm"), None)
        if at is None:
            continue
        args, targets, opts = seg[at + 1:], [], True
        for a in args:
            if opts and a == "--":
                opts = False
            elif opts and a.startswith("-") and a != "-":
                continue
            else:
                targets.append(a)
        if not targets:
            return True  # what to remove comes from elsewhere (xargs, find -exec)
        for tg in targets:
            if not tg or tg == "/" or tg.startswith("~") or ".." in tg.split("/") or any(c in tg for c in "$`{}\\"):
                return True
            if any(part.startswith(".") and any(g in part for g in "*?[") for part in tg.split("/")):
                return True
            real = os.path.realpath(tg if os.path.isabs(tg) else os.path.join(root, tg))
            if not _inside(real, root):
                return True
    return False


def _diff(rel, old, new, created=False):
    """Unified diff of the whole change (difflib); a last line without a newline is marked as diff marks it."""
    import difflib
    out = []
    for line in difflib.unified_diff(old.splitlines(True), new.splitlines(True),
                                     "/dev/null" if created else "a/" + rel, "b/" + rel, n=3):
        out.append(line if line.endswith("\n") else line + "\n\\ No newline at end of file\n")
    return "".join(out)


def _read_text(path):
    """The file's text exactly (UTF-8, no NUL, at most PERMIT_FILE_MAX bytes), or None."""
    try:
        with open(path, "rb") as f:
            data = f.read(PERMIT_FILE_MAX + 1)
    except OSError:
        return None
    if len(data) > PERMIT_FILE_MAX or b"\0" in data:
        return None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None


def _apply_edit(text, old, new, replace_all):
    """Claude Code's Edit exactly: `old` must be there — once, or any number of times with replace_all."""
    if not isinstance(old, str) or not isinstance(new, str) or not old or old == new or not isinstance(replace_all, bool):
        return None
    n = text.count(old)
    if n == 0 or (n > 1 and not replace_all):
        return None
    return text.replace(old, new) if replace_all else text.replace(old, new, 1)


def _permit_edit(tool, ti, cwd):
    keys = {"Write": {"file_path", "content"}, "Edit": {"file_path", "old_string", "new_string", "replace_all"},
            "MultiEdit": {"file_path", "edits"}, "NotebookEdit": {"notebook_path", "new_source", "cell_id", "cell_type", "edit_mode"}}[tool]
    if set(ti) - keys:
        return None
    given = ti.get("notebook_path" if tool == "NotebookEdit" else "file_path")
    if not isinstance(given, str) or not given or "\0" in given or _permit_hidden(given):
        return None
    root = os.path.realpath(cwd)
    real = os.path.realpath(given if os.path.isabs(given) else os.path.join(root, given))
    if not _inside(real, root):
        return None
    rel = os.path.relpath(real, root)
    if _permit_mentions(given, PERMIT_SENSITIVE_FILES) or _permit_mentions(rel, PERMIT_SENSITIVE_FILES) or _permit_mentions(real, PERMIT_SENSITIVE_FILES):
        return None
    exists = os.path.lexists(real)
    if exists and not os.path.isfile(real):
        return None
    created = False
    if tool == "Write":
        if not isinstance(ti.get("content"), str):
            return None
        old, created = (_read_text(real), False) if exists else ("", True)
        new = ti["content"]
    elif tool == "Edit":
        old = _read_text(real) if exists else None
        new = _apply_edit(old, ti.get("old_string"), ti.get("new_string"), ti.get("replace_all", False)) if old is not None else None
    elif tool == "MultiEdit":
        old = _read_text(real) if exists else None
        edits = ti.get("edits")
        if old is None or not isinstance(edits, list) or not edits or len(edits) > 100:
            return None
        new = old
        for e in edits:
            if not isinstance(e, dict) or set(e) - {"old_string", "new_string", "replace_all"} or new is None:
                return None
            new = _apply_edit(new, e.get("old_string"), e.get("new_string"), e.get("replace_all", False))
    else:  # NotebookEdit: only replacing the source of a cell found by its id
        if ti.get("edit_mode", "replace") != "replace" or not isinstance(ti.get("cell_id"), str) or not isinstance(ti.get("new_source"), str):
            return None
        text = _read_text(real) if exists else None
        try:
            nb = json.loads(text) if text is not None else None
        except ValueError:
            nb = None
        cell = next((c for c in (nb or {}).get("cells", []) if isinstance(c, dict) and c.get("id") == ti["cell_id"]), None) if isinstance(nb, dict) else None
        if cell is None or (ti.get("cell_type") is not None and ti.get("cell_type") != cell.get("cell_type")):
            return None
        src = cell.get("source")
        old = "".join(src) if isinstance(src, list) and all(isinstance(x, str) for x in src) else src if isinstance(src, str) else None
        new = ti["new_source"]
        rel = f"{rel}#{ti['cell_id']}"
    if old is None or new is None or old == new:
        return None
    diff = _diff(rel, old, new, created)
    summary = rel + "\n" + diff
    if not diff or diff.count("\n") > PERMIT_DIFF_LINES or len(diff) > PERMIT_DIFF_CHARS or len(summary) > PERMIT_DIFF_CHARS:
        return None
    if _permit_hidden(summary) or _permit_secret(summary):
        return None
    return "edit", summary


# Why a prompt is kept for the terminal. With "local" and "rm" the command goes along (it passed the checks for secrets
# and hidden characters, the owner may read it); with the others nothing is shown.
PERMIT_TERMINAL = ("secret", "hidden", "long", "sensitive", "local", "rm", "other")
PERMIT_NO_SUMMARY = "-"


def permit_verdict(hook, cwd):
    """How this prompt goes to Kokpit:
      ("ask", kind, summary)               the owner may allow or deny it there — `summary` is what they see: a Bash
                                           command verbatim; for Write / Edit / MultiEdit / NotebookEdit the file
                                           (relative to `cwd`) and a diff of the whole change; for anything else the
                                           tool's name and its input as JSON;
      ("terminal", kind, reason, shown)    only the terminal may allow it; Kokpit shows that it waits and may deny it.
                                           `reason` is one of PERMIT_TERMINAL; `shown` the command for "local" / "rm",
                                           else None;
      None                                 not a prompt this hook understands — nothing is sent.
    Pure (reads only the edited file and which paths exist)."""
    if not isinstance(hook, dict):
        return None
    tool, ti = hook.get("tool_name"), hook.get("tool_input")
    if not isinstance(tool, str) or not PERMIT_TOOL.fullmatch(tool) or not isinstance(ti, dict):
        return None
    if tool == "Bash":
        cmd = ti.get("command")
        if set(ti) - {"command", "description", "timeout", "run_in_background"} or not isinstance(cmd, str) or not cmd.strip():
            return "terminal", "command", "other", None
        if len(cmd) > PERMIT_CMD_MAX:
            return "terminal", "command", "long", None
        if _permit_hidden(cmd):
            return "terminal", "command", "hidden", None
        if _permit_secret(cmd, paths=True):
            return "terminal", "command", "secret", None
        if _permit_mentions(cmd):
            return "terminal", "command", "sensitive", None
        if any(p.search(cmd) for p in PERMIT_LOCAL_ONLY):
            return "terminal", "command", "local", cmd
        if _rm_bad(cmd, cwd):
            return "terminal", "command", "rm", cmd
        return "ask", "command", cmd
    if tool in EDIT_TOOLS:
        try:
            s = _permit_edit(tool, ti, cwd)
        except (OSError, ValueError, TypeError, KeyError):
            s = None
        return ("ask", s[0], s[1]) if s else ("terminal", "edit", "other", None)
    try:
        summary = tool + "\n" + json.dumps(ti, ensure_ascii=False, indent=1, sort_keys=True)
    except (TypeError, ValueError):
        return "terminal", "other", "other", None
    if len(summary) > PERMIT_OTHER_MAX:
        return "terminal", "other", "long", None
    if _permit_hidden(summary):
        return "terminal", "other", "hidden", None
    if _permit_secret(summary):
        return "terminal", "other", "secret", None
    if _permit_mentions(summary):
        return "terminal", "other", "sensitive", None
    return "ask", "other", summary


def permit_summary(hook, cwd):
    """What the owner sees for a prompt they may allow from Kokpit — (kind, summary) — or None when only the terminal
    may allow it (permit_verdict says why)."""
    v = permit_verdict(hook, cwd)
    return (v[1], v[2]) if v and v[0] == "ask" else None


def permit_target(argv, cwd):
    """(config path, project, is the folder's file) the hook uses, like `guard` finds it: -p / KOKPIT_PROJECT, else the
    folder's .kokpit.json, else the watcher that ran in this folder. None when unsure. Never fails."""
    try:
        name = argv[1] if len(argv) >= 2 and argv[0] in ("-p", "--project") else os.environ.get("KOKPIT_PROJECT")
        if name:
            return (os.path.join(HOME, name + ".json"), name, False) if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,79}", name) else None
        path = folder_config(cwd)
        if path:
            return path, re.sub(r"[^a-z0-9-]", "", str(_peek(path).get("project", "")).lower()) or "slozka", True
        here, best, project = os.path.realpath(cwd), 0.0, None
        for f in os.listdir(HOME):
            if f.endswith(".watch.state.json"):
                m = _peek(os.path.join(HOME, f))
                if os.path.realpath(str(m.get("cwd", ""))) == here and float(m.get("at", 0)) > best:
                    project, best = f[:-len(".watch.state.json")], float(m.get("at", 0))
        project = project or project_by_folder(cwd)
        if project and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,79}", project):
            return os.path.join(HOME, project + ".json"), project, False
    except Exception:
        return None
    return None


def _permit_config(path, folder):
    """((url, token), raw config) by the usual rules (mode 600; a folder's file only for a Kokpit this computer
    trusts), or None — read_config's complaints go to stderr only."""
    try:
        cfg, raw = read_config(path, fix_mode=folder)
        if folder and cfg[0] not in trusted_urls():
            return None
        return cfg, (raw if isinstance(raw, dict) else {})
    except BaseException:
        return None


def permit_wait(raw):
    """Local cap on the wait for the owner: env KOKPIT_PERMIT_WAIT, else config `permit_wait`, else a day; 10–86400 s."""
    v = os.environ.get("KOKPIT_PERMIT_WAIT")
    v = v if v not in (None, "") else raw.get("permit_wait")
    try:
        n = float(v) if v is not None and not isinstance(v, bool) else PERMIT_WAIT
    except (TypeError, ValueError):
        n = PERMIT_WAIT
    return max(10.0, min(float(PERMIT_WAIT), n if n == n else PERMIT_WAIT))


def permit_decision(answer, terminal=False):
    """The exact stdout of the hook for the owner's answer. `terminal`: the deny of a prompt that only the terminal
    could have allowed — the agent is told to write the owner, not to try the same thing another way."""
    no = tr("Zamítnuto majitelem v Kokpitu. Tenhle příkaz jde povolit jen v terminálu u počítače, z Kokpitu ne, a majitel u něj "
            "teď není. Nezkoušej totéž jinou cestou: napiš majiteli do Kokpitu (kokpit.py say), co potřebuješ a proč, "
            "a počkej na odpověď.") if terminal else tr("Zamítnuto majitelem v Kokpitu.")
    d = {"behavior": "allow"} if answer == "allow" else {"behavior": "deny", "message": no}
    return json.dumps({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": d}}, separators=(",", ":"))


# The client's own commands that a PermissionRequest for this client allows by itself (Codex escalates them out of its
# sandbox for the network). Never: trust, connect, codex-setup, codex-hook, permit, permits, watch, guard, usage, image —
# the owner's own switches, what starts or changes hooks and watchers, what reads Claude's sign-in, what needs no network.
PERMIT_SELF_CMDS = ("guide", "upsert", "list", "pending", "seen", "answered", "board", "rozbor", "analysis", "settings", "claim", "done", "prubeh", "progress", "set",
                    "drop", "log", "tile", "metrics", "heartbeat", "setup", "tabs", "setup-done", "icon", "logo", "say", "asset")
PERMIT_SELF_ENV = ("KOKPIT_PROJECT", "KOKPIT_LANG")


def _shell_breaks(cmd):
    """Something in `cmd` that a shell would take as the end of a command or a tokeniser could read otherwise: a
    newline or CR outside quotes (also after a backslash), any other control character, an unclosed quote."""
    q, i = None, 0
    while i < len(cmd):
        c = cmd[i]
        if (ord(c) < 32 and c not in "\n\t") or c == "\x7f":
            return True
        if q == "'":
            q = None if c == "'" else q
        elif q == '"':
            if c == "\\":
                i += 1
            elif c == '"':
                q = None
        elif c == "\n":
            return True
        elif c == "\\":
            if cmd[i + 1:i + 2] == "\n":
                return True
            i += 1
        elif c in "'\"":
            q = c
        i += 1
    return q is not None


def permit_self(hook, client=None):
    """True when the PermissionRequest is for this client itself and nothing else — then the hook allows it at once,
    locally (Codex escalates `kokpit.py say …` out of its sandbox for the network). Strict, it is a security boundary:
    Bash; no `$` or backtick anywhere; tokenised by shlex (posix, punctuation_chars) without a single shell operator;
    exactly [KOKPIT_PROJECT=… / KOKPIT_LANG=…] python3|python|/abs/python3[.N] -I <this file> [-p P] <known command> …;
    the file is compared by realpath with `client` (default: this file). Pure."""
    if not isinstance(hook, dict) or hook.get("tool_name") != "Bash" or not isinstance(hook.get("tool_input"), dict):
        return False
    cmd = hook["tool_input"].get("command")
    if not isinstance(cmd, str) or not cmd.strip() or len(cmd) > PERMIT_STDIN_MAX or "$" in cmd or "`" in cmd or _shell_breaks(cmd):
        return False
    try:
        lex = shlex.shlex(cmd, posix=True, punctuation_chars=True)
        lex.whitespace_split, lex.commenters = True, ""
        toks = list(lex)
    except ValueError:
        return False
    if any(t and all(c in "();<>|&" for c in t) for t in toks):
        return False
    i = 0
    while i < len(toks) and "=" in toks[i] and toks[i].split("=", 1)[0] in PERMIT_SELF_ENV:
        i += 1
    if len(toks) < i + 4:
        return False
    py = toks[i]
    if py not in ("python3", "python") and not (os.path.isabs(py) and re.fullmatch(r"python3(\.\d+)?", os.path.basename(py))):
        return False
    if toks[i + 1] != "-I":
        return False
    cwd = hook.get("cwd") if isinstance(hook.get("cwd"), str) and os.path.isabs(hook.get("cwd")) else os.getcwd()
    if os.path.realpath(os.path.join(cwd, os.path.expanduser(toks[i + 2]))) != os.path.realpath(client or __file__):
        return False
    rest = toks[i + 3:]
    if rest[:1] in (["-p"], ["--project"]):
        rest = rest[2:]
    return bool(rest) and rest[0] in PERMIT_SELF_CMDS


class PermitAbort(BaseException):
    """SIGTERM / SIGINT while waiting: withdraw the request, print nothing."""


class PermitMoved:
    """Has the session moved on past the prompt — answered at the computer? Normally Claude Code ends the hook then; a
    hook started from Windows through wsl.exe is not told (no signal, no end of stdin), and its card would stay in
    Kokpit for hours. So: the tool call asked about is found in the session's transcript (same tool, same input) and
    the prompt is over once that very call has a result — allowed, refused or interrupted. Results of other calls
    (several tools at once) mean nothing. Only reads the file, only its end; unknown, unreadable or another format =
    never moved on (the hook waits as before)."""
    TAIL = 4_000_000   # bytes read at the start (a long session's transcript has hundreds of MB), and at most per look

    def __init__(self, hook):
        self.tool, self.input = hook.get("tool_name"), hook.get("tool_input")
        self.path, self.pos, self.rest = self._path(hook), None, b""
        self.calls, self.results, self.old = [], set(), set()
        self._read()
        self.old = set(self.results)  # the same call made and finished earlier is not this one

    @staticmethod
    def _path(hook):
        p = hook.get("transcript_path")
        if not isinstance(p, str) or not p:
            return None
        win = re.match(r"([A-Za-z]):[\\/](.*)", p, re.S)
        if win and os.name != "nt":  # Claude Code on Windows, this hook in WSL
            p = "/mnt/%s/%s" % (win.group(1).lower(), win.group(2).replace("\\", "/"))
        agent = hook.get("agent_id")  # a subagent's calls are in its own file
        if isinstance(agent, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,80}", agent) and p.endswith(".jsonl"):
            sub = os.path.join(p[:-6], "subagents", "agent-%s.jsonl" % agent)
            if os.path.isfile(sub):
                return sub
        return p

    def _read(self):
        try:
            if not self.path or not os.path.isfile(self.path):
                return
            with open(self.path, "rb") as f:
                size = f.seek(0, 2)
                if self.pos is None or size < self.pos or size - self.pos > self.TAIL:
                    self.pos, self.rest = max(0, size - self.TAIL), b""
                f.seek(self.pos)
                data = f.read(self.TAIL)
            self.pos += len(data)
            *lines, self.rest = (self.rest + data).split(b"\n")
            for line in lines:
                if b'"tool_use"' in line or b'"tool_result"' in line:
                    self._line(line)
        except Exception:
            pass

    def _line(self, line):
        try:
            content = json.loads(line.decode("utf-8"))["message"]["content"]
        except Exception:
            return  # a line cut at the start of the tail, or another kind of record
        for b in content if isinstance(content, list) else []:
            if not isinstance(b, dict):
                continue
            if b.get("type") == "tool_result" and isinstance(b.get("tool_use_id"), str):
                self.results.add(b["tool_use_id"])
            elif b.get("type") == "tool_use" and isinstance(b.get("id"), str) and b.get("name") == self.tool and self._same(b.get("input")):
                self.calls.append(b["id"])

    def _same(self, given):
        if given == self.input:
            return True
        cmd = self.input.get("command") if isinstance(self.input, dict) else None
        return isinstance(cmd, str) and isinstance(given, dict) and given.get("command") == cmd

    def __call__(self):
        self._read()
        mine = [c for c in self.calls if c not in self.old]
        return bool(mine) and mine[-1] in self.results


def _permit_final(e):
    """A refusal of Kokpit that asking again will not change (token revoked, the request gone); else transient."""
    return isinstance(e, KokpitError) and 400 <= (e.status or 0) < 500 and e.status not in (408, 425, 429)


def permit_ask(cfg, tool, kind, summary, wait, clock=None, sleep=None, terminal=None, moved=None):
    """Ask Kokpit and wait for the owner — no deadline but the local cap `wait` (the hook's own timeout normally ends it
    first). Asks every 2 s in the first minute, then every 5 s; each question keeps the request alive in Kokpit. A
    network error, a timeout or a 5xx is asked again; only a final refusal (401, 404 …) gives up. Returns the decision
    JSON or None. An answer counts only when its id and nonce are ours; whenever none is taken, the request is
    withdrawn (also on SIGTERM / SIGINT / SIGHUP).
    `terminal` (a reason of PERMIT_TERMINAL): a prompt only the terminal may allow — Kokpit shows that it waits, and
    the only answer taken from it is a deny; an "allow" is no decision here, whatever Kokpit says.
    `moved` (PermitMoved): true once the prompt was answered at the computer — the request is withdrawn."""
    clock, sleep = clock or time.monotonic, sleep or time.sleep
    start = clock()
    deadline = start + wait
    nonce = secrets.token_urlsafe(24)
    body = {"nonce": nonce, "tool": tool, "kind": kind, "summary": summary}
    if terminal:
        body["terminal"] = terminal  # an older Kokpit refuses the field (400): nothing is shown there, as before
    r = api(cfg, "POST", "/permits", body, timeout=max(1, min(15, wait)))
    pid = r.get("id") if isinstance(r, dict) else None
    if not isinstance(pid, str) or not PERMIT_ID.fullmatch(pid):
        return None
    taken = False
    old = {}

    def stop(signum, frame):
        raise PermitAbort()
    try:
        import signal
        for s in (signal.SIGTERM, signal.SIGINT, getattr(signal, "SIGHUP", None)):
            if s is None:
                continue
            try:
                old[s] = signal.signal(s, stop)
            except (ValueError, OSError):
                pass  # not the main thread: no handler
        print(tr("Kokpit: majitel v Kokpitu vidí, že tenhle dotaz čeká v terminálu; odtamtud ho může jen zamítnout.") if terminal
              else tr("Kokpit: žádost o povolení čeká v Kokpitu, dokud na ni majitel neodpoví."), file=sys.stderr, flush=True)
        while True:
            left = deadline - clock()
            if left <= 0:
                return None
            sleep(min(PERMIT_POLL_FAST if clock() - start < PERMIT_POLL_FAST_FOR else PERMIT_POLL, left))
            left = deadline - clock()
            if left <= 0:
                return None
            if moved and moved():
                return None  # answered at the computer: nobody waits for Kokpit any more
            try:
                g = api(cfg, "GET", "/permits/" + pid, timeout=max(1, min(10, left)))
            except Exception as e:
                if _permit_final(e):
                    return None
                continue  # offline, asleep, a timeout, a 5xx, a broken answer: ask again (Kokpit keeps the request)
            if clock() >= deadline:
                return None  # past the local cap: the terminal decides
            if not isinstance(g, dict) or g.get("id") != pid or g.get("nonce") != nonce:
                return None
            if g.get("status") == "pending":
                continue
            if g.get("status") == "answered" and g.get("answer") in ("allow", "deny"):
                if terminal and g["answer"] != "deny":
                    return None  # never allowed from afar: the terminal decides
                taken = True
                return permit_decision(g["answer"], terminal=bool(terminal))
            return None  # withdrawn, expired, taken by someone else, unknown
    finally:
        try:
            import signal
            for s, h in old.items():
                signal.signal(s, h)
        except Exception:
            pass
        if not taken:
            try:
                api(cfg, "DELETE", "/permits/" + pid, timeout=3)
            except BaseException:
                pass


def _permit(argv, stdin):
    global LANG
    if getattr(stdin, "isatty", lambda: False)():
        return None
    data = stdin.buffer.read(PERMIT_STDIN_MAX + 1) if hasattr(stdin, "buffer") else stdin.read(PERMIT_STDIN_MAX + 1)
    if len(data) > PERMIT_STDIN_MAX:
        return None
    hook = json.loads(data.decode("utf-8") if isinstance(data, bytes) else data)
    if not isinstance(hook, dict) or hook.get("hook_event_name") != "PermissionRequest":
        return None
    if permit_self(hook):  # this client's own command: allowed here, nothing asked (not an answer from Kokpit)
        return permit_decision("allow")
    if os.environ.get("KOKPIT_PERMITS") == "0":
        return None
    if hook.get("permission_mode") not in PERMIT_MODES:
        return None
    cwd = hook.get("cwd")
    if not (isinstance(cwd, str) and os.path.isabs(cwd) and os.path.isdir(cwd)):
        cwd = os.getcwd()
    target = permit_target(argv, cwd)
    loaded = _permit_config(target[0], target[2]) if target else None
    if not loaded or loaded[1].get("permits") is not True:
        return None
    cfg, raw = loaded
    LANG = env_lang() or norm_lang(raw.get("lang")) or cached_lang(cfg[0]) or "en"
    v = permit_verdict(hook, cwd)
    if not v:
        return None
    if v[0] == "ask":
        return permit_ask(cfg, hook["tool_name"], v[1], v[2], permit_wait(raw), moved=PermitMoved(hook))
    # only the terminal may allow it: Kokpit shows that the session waits there, and may deny
    return permit_ask(cfg, hook["tool_name"], v[1], v[3] if v[3] is not None else PERMIT_NO_SUMMARY, permit_wait(raw), terminal=v[2], moved=PermitMoved(hook))


def permit(argv, stdin=None):
    """`kokpit.py [-p P] permit` — the PermissionRequest hook. stdout: the decision JSON or nothing; always exit 0."""
    out, real = None, sys.stdout
    try:
        with contextlib.redirect_stdout(sys.stderr):  # nothing but the decision may reach stdout
            out = _permit(argv, stdin if stdin is not None else sys.stdin)
    except BaseException:
        out = None
    if out:
        try:
            real.write(out + "\n")
            real.flush()
        except Exception:
            pass
    return 0


def permits_switch(argv, on):
    """`kokpit.py [-p P] permits on|off` — the project's local opt-in (`"permits": true` in its config). Only on the
    owner's explicit word. The file stays private (mode 600), is replaced atomically and its token is never printed."""
    target = permit_target(argv, os.getcwd())
    if not target:
        die(tr("Který projekt? Použij -p PROJEKT nebo KOKPIT_PROJECT (soubory v ~/.kokpit/: {files})", files="…"))
    path, project, folder = target
    loaded = _permit_config(path, folder)
    if not loaded:
        die(tr("Nastavení projektu {project} se nepodařilo přečíst ({path}).", project=project, path=path))
    raw = dict(loaded[1])
    raw["permits"] = bool(on)
    tmp = path + ".%d.tmp" % os.getpid()
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(raw, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    finally:
        if os.path.lexists(tmp):
            os.unlink(tmp)
    print(tr("Povolování příkazů z Kokpitu pro projekt {project}: zapnuto. Hook PermissionRequest viz CONNECT.md.", project=project) if on
          else tr("Povolování příkazů z Kokpitu pro projekt {project}: vypnuto.", project=project))
    return 0


# The project's tabs ("karty") by their API names; English names work too.
TAB_ALIASES = {"now": "ted", "messages": "zpravy", "tasks": "ukoly", "todos": "ukoly", "posts": "prispevky", "groups": "skupiny", "comments": "komentare", "leads": "poptavky", "growth": "rust", "ideas": "navrhy", "numbers": "cisla",
               "dates": "terminy", "status": "stav", "log": "zaznam"}


TAB_ENGLISH = {"ted": "now", "zpravy": "messages", "ukoly": "tasks", "prispevky": "posts", "skupiny": "groups", "komentare": "comments", "poptavky": "leads", "rust": "growth", "navrhy": "ideas", "cisla": "numbers",
               "terminy": "dates", "stav": "status", "zaznam": "log"}


def tabs_shown(tabs):
    """Tab names as this run prints them: the API's (Czech) names in Czech, the English ones in English — both are
    accepted back by `tabs …`."""
    return " ".join(str(t) if lang() == "cs" else TAB_ENGLISH.get(str(t), str(t)) for t in tabs or [])


def tab_names(args):
    """`tabs zpravy ukoly stav`, `tabs messages,tasks,status` → the API's names (unknown ones go as they are: the server says which)."""
    out = []
    for x in args:
        for n in x.replace(",", " ").split():
            n = TAB_ALIASES.get(n.lower(), n.lower())
            if n not in out:
                out.append(n)
    return out


def setup_todo():
    return tr("PRVNÍ NASTAVENÍ: projekt je v Kokpitu nový — projdi ho, nastav jeho vzhled (logo z repozitáře: kokpit.py logo SOUBOR, "
              "jinak jeden výstižný emoji: kokpit.py icon 🏺), zvol karty (kokpit.py tabs …), pošli první stav "
              "a pak kokpit.py setup-done. Postup: CONNECT.md §1b (kokpit.py setup ukáže, co je nastavené).")


def logo_line(r):
    if not r.get("logo"):
        return tr("logo: žádné (logo z repozitáře nahraješ: kokpit.py logo SOUBOR)")
    by = r.get("logo_by")
    if by == "session":
        return tr("logo: ano (nahrála ho relace)")
    if by == "folder":
        return tr("logo: ano (ze složky; relace ho smí vyměnit)")
    return tr("logo: ano (nahrál ho majitel — relace ho nemění)")


def icon_line(r):
    icon = r.get("icon")
    return tr("ikona: {icon}", icon=icon) if icon else tr("ikona: žádná (kokpit.py icon 🏺 — jeden emoji, který říká, o čem projekt je)")


def setup_lines(r):
    """`kokpit.py setup`: the first setup's state, the tabs, the logo — from GET /api/v1/project."""
    st = r.get("setup") or "done"
    if st == "waiting":
        state = tr("první nastavení: čeká na tebe")
    elif st == "running":
        state = tr("první nastavení: probíhá (samo skončí {at} UTC)", at=str(r.get("setup_done_at") or "")[:16].replace("T", " "))
    else:
        state = tr("první nastavení: hotové")
    tabs = r.get("tabs")
    lines = [state,
             tr("karty: {tabs}", tabs=tabs_shown(tabs)) if tabs else tr("karty: výchozí Kokpitu (všechny kromě jira)"),
             tr("všechny karty: {all}", all=tabs_shown(r.get("tabs_all"))),
             logo_line(r), icon_line(r)]
    if st != "done":
        lines.append(setup_todo())
    return lines


def main():
    global LANG, CONFIG_AGENT
    argv = sys.argv[1:]
    # the PermissionRequest hook first, before anything that could print or fail: its stdout is the decision or nothing
    if argv[:1] == ["permit"] or (len(argv) >= 3 and argv[0] in ("-p", "--project") and argv[2] == "permit"):
        return permit(argv)
    if argv[:1] == ["codex-hook"] or (len(argv) >= 3 and argv[0] in ("-p", "--project") and argv[2] == "codex-hook"):
        return codex_hook(argv)  # a hook of Codex: silent, exit 0, no network
    LANG = guess_lang(argv)
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(help_text())
        return 0
    if len(argv) >= 3 and argv[0] in ("-p", "--project") and argv[2] == "image":
        argv = argv[2:]
    if argv[0] == "image":
        if len(argv) < 2:
            die(tr("kokpit.py image SOUBOR [max_px]"))
        print(image(argv[1], int(argv[2]) if len(argv) > 2 else 360))
        return 0
    if argv[0] == "connect":
        return connect(argv[1:])
    if argv[0] == "guard" or (len(argv) >= 3 and argv[0] in ("-p", "--project") and argv[2] == "guard"):
        return guard(argv)
    if argv[0] == "permits" or (len(argv) >= 3 and argv[0] in ("-p", "--project") and argv[2] == "permits"):
        rest = argv[1:] if argv[0] == "permits" else argv[3:]
        if rest not in (["on"], ["off"]):
            die(tr("kokpit.py [-p PROJEKT] permits on|off"))
        return permits_switch(argv, rest[0] == "on")
    if argv[0] == "codex-setup" or (len(argv) >= 3 and argv[0] in ("-p", "--project") and argv[2] == "codex-setup"):
        return codex_setup(argv)
    if argv[0] == "trust":
        if len(argv) != 2:
            die(tr("kokpit.py trust https://<adresa kokpitu>"))
        return trust(argv[1])
    explicit = argv[0] in ("-p", "--project") or os.environ.get("KOKPIT_PROJECT")
    in_folder = None if explicit else folder_config()
    if in_folder:  # the folder says which project it is — no -p needed
        cfg, raw = read_config(in_folder, fix_mode=True)
        # A folder can come from anywhere (a cloned repository): its file is obeyed only for a Kokpit this computer
        # already knows — otherwise a stranger's file could feed the session "messages from the owner".
        if cfg[0] not in trusted_urls():
            die(tr("Složka má {file} pro {url}, a tomuhle Kokpitu tenhle počítač zatím nevěří.\n"
                   "Je-li to Kokpit majitele (ověř u něj, nerozhoduj sám): kokpit.py trust {url}", file=FOLDER_FILE, url=cfg[0]), 2)
        project = re.sub(r"[^a-z0-9-]", "", str(raw.get("project", "")).lower()) or "slozka"
    else:
        project, argv = pick_project(argv)
        if not argv:
            die(help_text())
        cfg = load_config(project)
        raw = _peek(os.path.join(HOME, project + ".json"))
    LANG = pick_lang(raw, cfg[0], cfg)
    CONFIG_AGENT = raw.get("agent") if isinstance(raw, dict) else ""
    cmd, a = CMD_ALIASES.get(argv[0], argv[0]), argv[1:]
    typed, a = a, [FLAG_ALIASES.get(cmd, {}).get(x, x) for x in a]  # `typed`: as written, for messages
    q = lambda k: urllib.parse.quote(k, safe="")
    try:
        if cmd == "upsert":
            with open(a[0], encoding="utf-8") as f:
                body = json.load(f)
            for r in api(cfg, "PUT", "/items", body)["results"]:
                print(f"{r['action']:9} {r['key']} ({r['status']})")
            usage_fresh(cfg)
        elif cmd == "list":
            params = {}
            if len(a) > 0:
                params["kind"] = a[0]
            if len(a) > 1:
                params["status"] = a[1]
            for r in api(cfg, "GET", "/items" + ("?" + urllib.parse.urlencode(params) if params else ""))["items"]:
                print(f"{r['kind']:9} {r['status']:9} {str(r['key'] or '-'):28} {str(r['owner'] or ''):7} {str(r['area'] or ''):4} "
                      f"p{r['priority']} {str(r['due'] or ''):10} {r['title'][:70]}"
                      + (f"  [model: {model_of(r)}]" if model_of(r) else "") + (f"  [effort: {effort_of(r)}]" if effort_of(r) else ""))
        elif cmd == "prubeh" and not a:
            # without arguments: what this project's sessions still have open in Kokpit (and the note for `guard` is set right)
            rows = api(cfg, "GET", "/progress")["progress"]
            progress_sync(project, rows)
            en = lang() == "en"
            for r in rows:
                state = next((k for k, v in STATE_ALIASES.items() if v == r["stav"]), r["stav"]) if en else r["stav"]
                print(f"{state:14} {_ago(int(r.get('minutes') or 0)):>7}  {str(r['item']):36} " + (f"[{r['prace']}] " if str(r["prace"]) != "1" else "")
                      + ((f"“{r['nazev']}” " if en else f"„{r['nazev']}“ ") if r.get("nazev") else "") + f"— {r['veta']}")
            if not rows:
                print(tr("Žádný řádek průběhu není otevřený."))
        elif cmd == "prubeh":
            body, i = {"item": a[0]}, 1
            if i < len(a) and not a[i].startswith("--"):
                body["veta"] = a[i]; i += 1
            while i < len(a):
                flag, val = a[i], (a[i + 1] if i + 1 < len(a) else None)
                if val is None:
                    die(tr("{flag}: chybí hodnota", flag=typed[i]))
                if flag == "--stav":
                    body["stav"] = STATE_ALIASES.get(val, val)
                elif flag == "--pct":
                    body["pct"] = None if val in ("-", "") else int(val)
                elif flag == "--prace":
                    body["prace"] = val
                elif flag == "--nazev":
                    body["nazev"] = val
                elif flag == "--krok":
                    body.setdefault("krok", []).append(val)
                elif flag == "--krok-hotovo":
                    body.setdefault("krok_hotovo", []).append(val)
                else:
                    die(tr("neznámý přepínač {flag}", flag=flag))
                i += 2
            try:
                r = api(cfg, "POST", "/progress", body)["progress"]
            except KokpitError as e:
                if e.status == 404:
                    progress_forget(project, a[0])
                raise
            progress_note(project, r)
            kroky = r.get("kroky") or []
            en = lang() == "en"
            state = next((k for k, v in STATE_ALIASES.items() if v == r["stav"]), r["stav"]) if en else r["stav"]
            pct = None if r["stav"] == "hotovo" else r.get("pct")  # done is 100 % on the page whatever the last estimate was
            print(tr("průběh [{work}]", work=r["prace"]) + ((f" “{r['nazev']}”" if en else f" „{r['nazev']}“") if r.get("nazev") else "")
                  + f" {state}" + (f" {pct} %" if pct is not None else "") + f" — {r['veta']}"
                  + (tr(" (kroky {done}/{all})", done=sum(1 for k in kroky if k["hotovo"]), all=len(kroky)) if kroky else ""))
        elif cmd == "settings":
            st = api(cfg, "GET", "/settings")["settings"]
            print(f"NASTAVENÍ: {settings_line(st)}" + (tr(" (změněno {at})", at=st["changed_at"]) if st.get("changed_at") else tr(" (nikdy neměněno)")))
        elif cmd == "pending":
            print(json.dumps(api(cfg, "GET", "/pending")["pending"], ensure_ascii=False, indent=1))
        elif cmd == "seen":
            if not a:
                die(tr("kokpit.py seen ID [ID…] (id zprávy z pending)"))
            for mid in a:
                api(cfg, "POST", f"/messages/{q(mid)}/seen")
                print(tr("přečteno {id}", id=mid))
        elif cmd == "answered":
            if not a:
                die(tr("kokpit.py answered ID [ID…] (id tvé otázky z řádku „čeká tvoje otázka“)"))
            for mid in a:
                try:
                    api(cfg, "POST", f"/messages/{q(mid)}/answered")
                except KokpitError as e:
                    if e.status == 409:  # he has written nothing since the question: only his answer closes it
                        print(tr("NEZAVŘENO {id} — majitel od té otázky nic nenapsal; zavře ji až jeho odpověď.", id=mid))
                        return 3
                    if e.status == 404 and e.code == "http_404":  # a Kokpit older than this command
                        print(tr("Tenhle Kokpit to ještě neumí (starší verze): otázku zavře jen odpověď majitele na ni."))
                        return 3
                    raise
                print(tr("zodpovězeno {id} — otázka majiteli přestala čekat", id=mid))
        elif cmd == "claim":
            if len(a) != 2:
                die(tr("kokpit.py claim KLÍČ ČAS (answered_at z pending)"))
            try:
                r = api(cfg, "POST", f"/items/{q(a[0])}/claim", {"answered_at": a[1]})
            except KokpitError as e:
                if e.status == 409:
                    print(tr("NEPŘEVZATO — odpověď se mezitím změnila nebo byla vzata zpět. Nic neprovádět."))
                    return 3
                raise
            print(json.dumps(r, ensure_ascii=False))
            usage_fresh(cfg)
        elif cmd == "done":
            if len(a) != 2:
                die(tr('kokpit.py done KLÍČ "výsledek"'))
            api(cfg, "POST", f"/items/{q(a[0])}/done", {"result": a[1]})
            print(tr("hotovo {key}", key=a[0]))
            progress_remind(cfg, project)
            usage_fresh(cfg)
        elif cmd == "set":
            fields = {}
            for p in a[1:]:
                k, _, v = p.partition("=")
                fields[k] = coerce(k, v)
            r = api(cfg, "POST", f"/items/{q(a[0])}/set", fields)["item"]
            print(f"{r['key']}: {r['status']}")
        elif cmd == "drop":
            api(cfg, "POST", f"/items/{q(a[0])}/set", {"status": "dropped"})
            print(tr("staženo {key}", key=a[0]))
        elif cmd == "log":
            api(cfg, "POST", "/log", {"title": a[0], **({"area": a[1]} if len(a) > 1 and a[1] else {})})
            print(tr("zapsáno"))
        elif cmd == "tile":
            if len(a) < 4:
                die(tr('kokpit.py tile KLÍČ SKUPINA "štítek" "hodnota" [tón] [poznámka] [odkaz]'))
            body = {"value": a[3]}
            if len(a) > 4 and a[4]:
                body["tone"] = a[4]
            if len(a) > 5 and a[5]:
                body["note"] = a[5]
            if len(a) > 6 and a[6]:
                body["href"] = a[6]
            r = api(cfg, "PUT", "/items", [{"key": a[0], "kind": "tile", "grp": a[1], "title": a[2], "body": body}])["results"][0]
            print(f"{r['action']} {r['key']}")
        elif cmd == "board":
            if len(a) != 1:
                die(tr("kokpit.py board SOUBOR.json   (Čísla · Přehled, celý najednou)"))
            with open(a[0], encoding="utf-8") as f:
                body = json.load(f)
            r = api(cfg, "PUT", "/board", body)
            print(tr("přehled čísel uložen {at}", at=r.get("updated_at", "")))
        elif cmd == "rozbor":
            if len(a) != 1:
                die(tr("kokpit.py rozbor SOUBOR.json   (Rozbor dne v Číslech; týž den nahradí)"))
            with open(a[0], encoding="utf-8") as f:
                body = json.load(f)
            r = api(cfg, "PUT", "/rozbor", body)
            print(tr("rozbor dne {den} uložen", den=r.get("den", "")))
        elif cmd == "metrics":
            with open(a[0], encoding="utf-8") as f:
                body = json.load(f)
            r = api(cfg, "PUT", "/metrics", body)
            print(tr("čísla: {metrics}, body historie: {points}, odebráno: {removed}", metrics=r["metrics"], points=r["points"], removed=r["removed"]))
        elif cmd == "say":
            msg, i, imgs = {}, 0, []
            while i < len(a):
                if a[i] in ("--odpovedi", "--souvisi", "--odpoved-na", "--obrazek", "--odkaz", "--popis", "--mail") and i + 1 < len(a):
                    k, v = a[i], a[i + 1]
                    if k == "--odpovedi":
                        msg["odpovedi"] = [x.strip() for x in v.split("|") if x.strip()]
                    elif k == "--souvisi":
                        msg["souvisi"] = v
                    elif k == "--odpoved-na":  # the owner's message this one answers (its `id:` from the watcher)
                        msg["odpoved_na"] = v
                    elif k == "--obrazek":
                        imgs.append(v)
                    elif k == "--mail":  # a draft e-mail shown as a card: {"od", "komu", "predmet", "text", "pocet"?}
                        with open(v, encoding="utf-8") as f:
                            msg["mail"] = json.load(f)
                    elif k == "--odkaz":
                        msg.setdefault("odkaz", {})["href"] = v
                    else:
                        msg.setdefault("odkaz", {})["label"] = v
                    i += 2
                elif "text" not in msg:
                    msg["text"] = a[i]
                    i += 1
                else:
                    die(tr('kokpit.py say "text" [--odpovedi "A|B"] [--souvisi KLÍČ] [--odpoved-na ID] [--obrazek SOUBOR] [--odkaz URL [--popis TEXT]] [--mail SOUBOR.json]'))
            if not msg.get("text"):
                die(tr('kokpit.py say "text" …'))
            if imgs:
                secret_check(msg)  # before a picture is uploaded for a message that will not be sent
                msg["obrazky"] = [{"popis": "", "asset": upload(cfg, f)["asset"]} for f in imgs]
            r = api(cfg, "POST", "/messages", msg)
            print(tr("odesláno ({at})", at=r["created_at"]))
            question_remind(r)
            progress_remind(cfg, project)
            usage_fresh(cfg)
        elif cmd == "asset":
            if len(a) != 1:
                die(tr("kokpit.py asset SOUBOR"))
            r = upload(cfg, a[0])
            print(r["asset"])
            print(f"{r['width']}×{r['height']}, {round(r['bytes'] / 1024)} kB", file=sys.stderr)
        elif cmd == "heartbeat":
            r = api(cfg, "POST", "/heartbeat", {"agent": agent_name()})
            print(tr("známka života {at}", at=r["heartbeat_at"]))
            if r.get("setup") in ("waiting", "running"):
                print(setup_todo())
        elif cmd == "setup":
            for line in setup_lines(api(cfg, "GET", "/project")):
                print(line)
        elif cmd == "setup-done":
            api(cfg, "PATCH", "/project", {"setup_done": True})
            print(tr("první nastavení hotové — Kokpit teď ukazuje projekt celý"))
        elif cmd == "tabs":
            if not a:
                for line in setup_lines(api(cfg, "GET", "/project"))[1:3]:
                    print(line)
            else:
                want = tab_names(a)
                r = api(cfg, "PATCH", "/project", {"tabs": want})
                print(tr("karty: {tabs}", tabs=tabs_shown(r["tabs"])))
        elif cmd == "icon":
            if not a:
                print(icon_line(api(cfg, "GET", "/project")))
            elif len(a) != 1:
                die(tr("kokpit.py icon EMOJI   (jeden emoji, např. 🏺; icon - ikonu smaže)"))
            else:
                r = api(cfg, "PATCH", "/project", {"icon": None if a[0] == "-" else a[0]})
                print(icon_line(r))
                if r.get("icon") and r.get("logo"):
                    print(tr("(projekt má logo — ikona se ukáže, jen když logo nebude)"))
        elif cmd == "logo":
            if len(a) != 1:
                die(tr("kokpit.py logo SOUBOR   (PNG, JPEG nebo WebP do 3,9 MB; SVG ne)"))
            why = logo_problem(a[0])
            if why:
                die(why)
            r = upload(cfg, a[0], endpoint="/project/logo")
            print(logo_line(r))
        elif cmd == "usage" and a[:1] in (["on"], ["off"]):
            flag = os.path.join(HOME, "usage.on")
            if a[0] == "on":
                os.makedirs(HOME, exist_ok=True)
                with open(flag, "w", encoding="utf-8") as f:
                    f.write("")
                print(tr("Měření spotřeby je na tomhle počítači zapnuté: Claude, Codex a Antigravity, které tu jsou přihlášené (hlídač ji pošle do Kokpitu každých ~5 minut)."))
            else:
                with contextlib.suppress(FileNotFoundError):
                    os.remove(flag)
                print(tr("Měření spotřeby je na tomhle počítači vypnuté."))
        elif cmd == "usage":
            send = "--neposilat" not in a
            try:
                fig, answer = usage_tick(cfg, force=True, send=send)
            except UsageUnavailable as e:
                print(tr("Spotřebu se nepodařilo zjistit (Claude: {why}; Codex ani Antigravity tu nejsou přihlášené)", why=e), file=sys.stderr)
                return 6
            print(usage_line(fig))
            if answer is not None:
                print(tr("uloženo v Kokpitu") if answer.get("stored") else tr("Kokpit má novější údaj ({at})", at=answer.get("measured_at")))
        elif cmd == "guide":
            ptr, ignored = pointers_of(cfg[0], raw)
            for key in ignored:
                print(tr("{key}: jiný server než {url} — nevšímám si ho", key=key, url=cfg[0]), file=sys.stderr)
            print(tr("návod: {url}", url=ptr["navod"]))
            print(tr("klient: {url}", url=ptr["klient"]))
            print(tr("stáhnout: curl -fsS '{url}' (bez přihlášení, nic tajného)", url=ptr["navod"]))
        elif cmd == "watch":
            folder = None
            if "--obrazky-slozka" in a:
                i = a.index("--obrazky-slozka")
                if i + 1 >= len(a):
                    die(tr("--obrazky-slozka chce cestu"))
                folder = a[i + 1]
            if "--codex" in a:  # started by `codex-hook`, not by an agent
                i = a.index("--codex")
                if i + 1 >= len(a) or not CODEX_THREAD.fullmatch(a[i + 1]):
                    die(tr("--codex chce id relace Codexu"))
                return watch(cfg, project, folder, codex=a[i + 1])
            return watch(cfg, project, folder)
        else:
            die(help_text())
    except KokpitError as e:
        show_error(e)
        return 4
    except urllib.error.URLError as e:
        print(tr("Síť: {reason}", reason=e.reason), file=sys.stderr)
        return 5
    return 0



# English for every tr() text (test_kokpit.py fails on a missing one). Markers the agent's rules key on stay Czech
# with an English gloss: ZPRÁVA OD MAJITELE, ODPOVĚĎ MAJITELE, NEPŘEVZATO, NEODESLÁNO, NASTAVENÍ:.
EN = {
    "{key}: jiný server než {url} — nevšímám si ho": "{key}: another server than {url} — ignored",
    "návod: {url}": "guide: {url}",
    "klient: {url}": "client: {url}",
    "stáhnout: curl -fsS '{url}' (bez přihlášení, nic tajného)": "fetch: curl -fsS '{url}' (no login, nothing secret)",
    "PRVNÍ NASTAVENÍ: projdi projekt, nastav logo nebo ikonu (kokpit.py logo SOUBOR / icon 🏺), zvol karty (kokpit.py tabs …), pošli první stav a pak kokpit.py setup-done — CONNECT.md §1b.":
        "PRVNÍ NASTAVENÍ (first setup): look through the project, set its logo or icon (kokpit.py logo FILE / icon 🏺), choose its tabs (kokpit.py tabs …), post the first status, then kokpit.py setup-done — CONNECT.md §1b.",
    "PRVNÍ NASTAVENÍ: projekt je v Kokpitu nový — projdi ho, nastav jeho vzhled (logo z repozitáře: kokpit.py logo SOUBOR, "
    "jinak jeden výstižný emoji: kokpit.py icon 🏺), zvol karty (kokpit.py tabs …), pošli první stav "
    "a pak kokpit.py setup-done. Postup: CONNECT.md §1b (kokpit.py setup ukáže, co je nastavené).":
        "PRVNÍ NASTAVENÍ (first setup): the project is new in Kokpit — look through it, set its look (the repository's logo: "
        "kokpit.py logo FILE, else one fitting emoji: kokpit.py icon 🏺), choose its tabs (kokpit.py tabs …), "
        "post the first status, then kokpit.py setup-done. How: CONNECT.md §1b (kokpit.py setup shows what is set).",
    "první nastavení: čeká na tebe": "first setup: waiting for you",
    "první nastavení: probíhá (samo skončí {at} UTC)": "first setup: running (ends by itself at {at} UTC)",
    "první nastavení: hotové": "first setup: done",
    "karty: {tabs}": "tabs: {tabs}",
    "karty: výchozí Kokpitu (všechny kromě jira)": "tabs: Kokpit's default (all but jira)",
    "všechny karty: {all}": "all tabs: {all}",
    "logo: žádné (logo z repozitáře nahraješ: kokpit.py logo SOUBOR)": "logo: none (upload the repository's logo: kokpit.py logo FILE)",
    "logo: ano (nahrála ho relace)": "logo: yes (uploaded by a session)",
    "logo: ano (ze složky; relace ho smí vyměnit)": "logo: yes (from the folder; a session may replace it)",
    "logo: ano (nahrál ho majitel — relace ho nemění)": "logo: yes (uploaded by the owner — a session never changes it)",
    "ikona: {icon}": "icon: {icon}",
    "ikona: žádná (kokpit.py icon 🏺 — jeden emoji, který říká, o čem projekt je)": "icon: none (kokpit.py icon 🏺 — one emoji that says what the project is about)",
    "kokpit.py icon EMOJI   (jeden emoji, např. 🏺; icon - ikonu smaže)": "kokpit.py icon EMOJI   (one emoji, e.g. 🏺; icon - clears it)",
    "(projekt má logo — ikona se ukáže, jen když logo nebude)": "(the project has a logo — the icon shows only when there is none)",
    "kokpit.py logo SOUBOR   (PNG, JPEG nebo WebP do 3,9 MB; SVG ne)": "kokpit.py logo FILE   (PNG, JPEG or WebP up to 3.9 MB; not SVG)",
    "Soubor se nedá přečíst: {why}": "Cannot read the file: {why}",
    "SVG Kokpit nebere (jen PNG, JPEG nebo WebP). Převeď ho na PNG (např. rsvg-convert -w 256 logo.svg -o logo.png), "
    "nebo místo loga nastav ikonu: kokpit.py icon 🏺":
        "Kokpit does not take SVG (only PNG, JPEG or WebP). Convert it to PNG (e.g. rsvg-convert -w 256 logo.svg -o logo.png), "
        "or set an icon instead of a logo: kokpit.py icon 🏺",
    "ICO Kokpit nebere (jen PNG, JPEG nebo WebP). Vezmi PNG verzi ikony, nebo místo loga nastav ikonu: kokpit.py icon 🏺":
        "Kokpit does not take ICO (only PNG, JPEG or WebP). Use a PNG version of the icon, or set an icon instead of a logo: kokpit.py icon 🏺",
    "Logo může mít nejvýš 3,9 MB.": "A logo can be at most 3.9 MB.",
    "Soubor je prázdný.": "The file is empty.",
    "první nastavení hotové — Kokpit teď ukazuje projekt celý": "first setup done — Kokpit now shows the whole project",
    "Měření spotřeby je na tomhle počítači zapnuté: Claude, Codex a Antigravity, které tu jsou přihlášené (hlídač ji pošle do Kokpitu každých ~5 minut).":
        "Measuring usage is on on this computer: Claude, Codex and Antigravity, those signed in here (the watcher sends it to Kokpit every ~5 minutes).",
    "Měření spotřeby je na tomhle počítači vypnuté.": "Measuring usage is off on this computer.",
    "HLÍDAČ KOKPITU NEBĚŽÍ ({project}): majitelovy zprávy by zůstaly nepřečtené. Než skončíš, pusť ho znovu "
    "na pozadí: kokpit.py -p {project} watch":
        "THE KOKPIT WATCHER IS NOT RUNNING ({project}): the owner's messages would stay unread. Before you end, start it "
        "again in the background: kokpit.py -p {project} watch",
    "Který projekt? Použij -p PROJEKT nebo KOKPIT_PROJECT (soubory v ~/.kokpit/: {files})":
        "Which project? Use -p PROJECT or KOKPIT_PROJECT (files in ~/.kokpit/: {files})",
    "žádné": "none",
    "Žádný řádek průběhu není otevřený.": "No progress line is open.",
    "bez zprávy {ago}": "no report for {ago}",
    "OTEVŘENÉ ŘÁDKY PRŮBĚHU ({n}) — majitel je vidí jako rozdělané. Skončila ta práce? Uzavři je (--stav hotovo); běží dál? Napiš, jak to vypadá:":
        "OPEN PROGRESS LINES ({n}) — the owner sees them as unfinished. Is that work over? Close them (--state done); still going? Say how it stands:",
    "ŘÁDEK PRŮBĚHU BEZ ZPRÁVY ({project}): „{name}“ říká majiteli „dělá se“ už {ago}. Než skončíš, napiš, jak to "
    "vypadá, nebo ho uzavři (--stav hotovo | odlozeno | ceka-na-tebe): {cmd}":
        "A PROGRESS LINE WITHOUT A REPORT ({project}): “{name}” has been telling the owner “doing” for {ago}. Before you end, say how "
        "it stands, or close it (--state done | put-aside | waiting-on-you): {cmd}",
    "Tahle složka není připojená: projekt {project} se připojil ve složce {folder}.\n"
    "Patří k němu i tahle složka? Přidej -p {project}. Je to jiný projekt? Připojuje se jen na slovo majitele: kokpit.py connect URL":
        "This folder is not connected: the project {project} was connected in the folder {folder}.\n"
        "Does this folder belong to it too? Add -p {project}. Another project? It is connected only on the owner's word: kokpit.py connect URL",
    "V téhle složce se žádný z nich nepřipojil. Nový projekt se připojuje jen na slovo majitele: kokpit.py connect URL":
        "None of them was connected in this folder. A new project is connected only on the owner's word: kokpit.py connect URL",
    'Chybí {path} — {"url": "https://…", "token": "kk_…"}, práva 600.': 'Missing {path} — {"url": "https://…", "token": "kk_…"}, mode 600.',
    "{path} smí číst jen vlastník: chmod 600 {path}": "{path} must be readable by its owner only: chmod 600 {path}",
    "V konfiguraci chybí token (kk_…).": "The config has no token (kk_…).",
    "Neplatný název projektu.": "Invalid project name.",
    "Adresa Kokpitu musí být https://… (http jen pro localhost a 127.0.0.1).":
        "The Kokpit address must be https://… (http only for localhost and 127.0.0.1).",
    "Adresa Kokpitu nesmí obsahovat jméno, heslo, cestu, dotaz ani kotvu.":
        "The Kokpit address must not contain a user name, password, path, query or fragment.",
    "důvěřuji: {url}": "trusted: {url}",
    "kokpit.py connect [URL] [--name NÁZEV] [--agent JMÉNO]": "kokpit.py connect [URL] [--name NAME] [--agent NAME]",
    "Kam se připojit? Napiš adresu Kokpitu: kokpit.py connect https://…": "Connect where? Give the Kokpit's address: kokpit.py connect https://…",
    " (znám: {urls})": " (known: {urls})",
    "{path} je odkaz — odmítnuto.": "{path} is a link — refused.",
    "Kokpit žádost nepřijal: {msg}": "Kokpit did not accept the request: {msg}",
    "Síť: {reason}": "Network: {reason}",
    "KOKPIT — připojení složky Kokpitu k projektu Kokpit": "KOKPIT — connecting Kokpit's own folder to the project Kokpit",
    "KOKPIT — připojení složky jako projekt „{name}“": "KOKPIT — connecting this folder as the project “{name}”",
    "  1. Otevři: {link}": "  1. Open: {link}",
    "  2. Zkontroluj kód: {code}": "  2. Check the code: {code}",
    "  3. Klepni na „Připojit“. Čekám na potvrzení (15 minut)…": "  3. Tap “Connect”. Waiting for the confirmation (15 minutes)…",
    "  3. Klepni na „Přidat projekt“. Čekám na potvrzení (15 minut)…": "  3. Tap “Add project”. Waiting for the confirmation (15 minutes)…",
    "Kokpit vrátil neplatný název projektu — nic jsem neuložil.": "Kokpit returned an invalid project name — nothing was saved.",
    "PŘIPOJENO: projekt „{slug}“ ({file}). Dál: kokpit.py -p {project} list":
        "CONNECTED: project “{slug}” ({file}). Next: kokpit.py -p {project} list",
    "ODMÍTNUTO — majitel připojení odmítl. Nic se nepřidalo.": "REFUSED — the owner refused the connection. Nothing was added.",
    "NEPOTVRZENO — žádost vypršela (15 minut). Spusť `kokpit.py connect` znovu.":
        "NOT CONFIRMED — the request expired (15 minutes). Run `kokpit.py connect` again.",
    "Server přesměrovává na {url} — odmítnuto (token se nikam jinam neposílá).":
        "The server redirects to {url} — refused (the token is never sent anywhere else).",
    "Obrázek může mít nejvýš 4 MB.": "An image may have 4 MB at most.",
    "neplatné id obrázku": "invalid image id",
    "      obrázek: {path}": "      image: {path}",
    "      obrázek: nepodařilo se stáhnout ({why})": "      image: download failed ({why})",
    "CHYBA {status} {code}: {msg}": "ERROR {status} {code}: {msg}",
    "Pillow chybí. `python3 -I` nevidí uživatelské balíčky — příkaz `image` spusť bez -I: python3 kokpit.py image SOUBOR":
        "Pillow is missing. `python3 -I` does not see user packages — run the `image` command without -I: python3 kokpit.py image FILE",
    "Obrázek se nevešel do 40 kB ani po zmenšení.": "The image did not fit into 40 kB even after shrinking.",
    "api.anthropic.com odpověděl {code}": "api.anthropic.com answered {code}",
    "api.anthropic.com přesměrovává — odmítnuto": "api.anthropic.com redirects — refused",
    "api.anthropic.com vrátil neznámý tvar odpovědi": "api.anthropic.com returned an unknown answer shape",
    "Claude Code tu není přihlášený": "Claude Code is not signed in here",
    "přihlášení Claude Code vypršelo (obnoví ho běžící relace)": "the Claude Code login expired (a running session renews it)",
    "žádný údaj": "no figure",
    " (obnoví se {time})": " (resets {time})",
    "týden": "week",
    "účet {account}": "account {account}",
    "zdroj {source}": "source {source}",
    "HLÍDAČ KOKPITU: token nesedí ({msg}) — končím.": "KOKPIT WATCHER: the token does not fit ({msg}) — stopping.",
    "HLÍDAČ KOKPITU: Kokpit se od spuštění ani jednou neozval ({n} pokusů: {why}) — končím. Zkontroluj síť "
    "a adresu Kokpitu, pak hlídače pusť znovu.":
        "KOKPIT WATCHER: Kokpit has not answered once since the start ({n} tries: {why}) — stopping. Check the network "
        "and Kokpit's address, then start the watcher again.",
    "(Kokpit byl {n} min nedostupný — síť, uspaný počítač nebo server; hlídač počkal. Co přišlo mezitím, čteš až teď: "
    "řekni to majiteli, když odpovídáš pozdě.)":
        "(Kokpit could not be reached for {n} min — the network, a sleeping computer or the server; the watcher waited. What came "
        "meanwhile you read only now: tell the owner when you answer late.)",
    "KOKPIT ({project}) — majitel změnil nastavení práce:": "KOKPIT ({project}) — the owner changed the work settings:",
    "NASTAVENÍ: {line} — platí pro veškerou další práci, dokud to majitel nezmění":
        "NASTAVENÍ: {line} — applies to all further work until the owner changes it",
    "      změněno: {at}": "      changed: {at}",
    "Postup: práci pomocníkům zadávej s tímto modelem a effort (auto = rozhodni sám); hlavní relaci přepne jen "
    "majitel příkazem /model a /effort v terminálu.":
        "Next: give work to helpers with this model and effort (auto = decide yourself); only the owner switches the main "
        "session, with /model and /effort in the terminal.",
    "Hlídač pak pusť znovu.": "Then start the watcher again.",
    "Hlídač Kokpitu běží dál sám (spustil ho hook Codexu) a další novinky pošle stejnou cestou — nespouštěj ho.":
        "The Kokpit watcher keeps running by itself (a Codex hook started it) and sends what comes next the same way — do not start it.",
    "(zkráceno — celé to vypíše `kokpit.py pending`)": "(cut short — `kokpit.py pending` prints all of it)",
    "(Další položky ({n}) se sem nevešly — hlídač je pošle hned další zprávou.)":
        "(More items ({n}) did not fit here — the watcher sends them in the next message right away.)",
    "program codex nenalezen (PATH, KOKPIT_CODEX_BIN)": "the program codex was not found (PATH, KOKPIT_CODEX_BIN)",
    "codex neodpověděl do {n} s": "codex did not answer within {n} s",
    "předáno Codexu: {n} položek": "handed to Codex: {n} items",
    "nastavení": "settings",
    "předání Codexu se nepovedlo ({why}) — znovu za {n} s": "handing it to Codex failed ({why}) — again in {n} s",
    "--codex chce id relace Codexu": "--codex needs the id of a Codex session",
    "kokpit.py [-p PROJEKT] codex-setup [--no-permit] [--remove]": "kokpit.py [-p PROJECT] codex-setup [--no-permit] [--remove]",
    "{path} se nedá přečíst jako JSON ({why}) — nic jsem neměnil.": "{path} cannot be read as JSON ({why}) — nothing was changed.",
    "{path} má neočekávaný tvar (čekám {\"hooks\": {\"Stop\": [...]}}) — nic jsem neměnil.":
        "{path} has an unexpected shape (expected {\"hooks\": {\"Stop\": [...]}}) — nothing was changed.",
    "{path} není — není co odebrat.": "{path} does not exist — nothing to take out.",
    "{path} už je nastavený — beze změny.": "{path} is already set up — unchanged.",
    "{path} nejde zapsat ({why}). Sandbox Codexu má složku .codex jen pro čtení: tenhle příkaz spusť se svolením "
    "majitele mimo sandbox, nebo ať ho majitel spustí sám v terminálu:\n  cd {folder} && {cmd}":
        "{path} cannot be written ({why}). Codex's sandbox keeps the folder .codex read-only: run this command outside the "
        "sandbox with the owner's approval, or let the owner run it in a terminal:\n  cd {folder} && {cmd}",
    "Hooky Kokpitu odebrány z {path} (ostatní zůstaly).": "Kokpit's hooks taken out of {path} (the others stay).",
    "Zapsáno: {path}": "Written: {path}",
    "  SessionStart a Stop → codex-hook: hlídač Kokpitu pro relaci Codexu (běží mimo sandbox, novinky jí předá `codex queue`).":
        "  SessionStart and Stop → codex-hook: the Kokpit watcher of the Codex session (runs outside the sandbox, hands it what is new with `codex queue`).",
    "  PermissionRequest (Bash) → permit: příkazy tohohle klienta (say, prubeh, done …) povolí sám, bez ptaní; "
    "ostatní žádosti pošle majiteli do Kokpitu jen se zapnutým `permits on`, jinak se ptá terminál.":
        "  PermissionRequest (Bash) → permit: this client's commands (say, progress, done …) it allows by itself, without asking; "
        "other requests go to the owner in Kokpit only with `permits on`, else the terminal asks.",
    "Co uvidí majitel (jednou):": "What the owner will see (once):",
    "  1. Codex se zeptá, jestli této složce důvěřuje — potvrdit (nastavení .codex/ platí jen v důvěryhodné složce).":
        "  1. Codex asks whether to trust this folder — confirm (settings in .codex/ apply only in a trusted folder).",
    "  2. Codex ukáže nové hooky k revizi — „Trust all and continue“.": "  2. Codex shows the new hooks for review — “Trust all and continue”.",
    "  3. Hooky platí od příští relace Codexu: tuhle ukonči a spusť `codex` v této složce znovu. Potřeba je codex 0.166 nebo novější.":
        "  3. The hooks work from the next Codex session: end this one and start `codex` in this folder again. It needs codex 0.166 or newer.",
    "Pozor: tahle složka zatím není připojená ke Kokpitu (kokpit.py connect …) — hooky nic neudělají, dokud nebude.":
        "Note: this folder is not connected to a Kokpit yet (kokpit.py connect …) — the hooks do nothing until it is.",
    "KOKPIT ({project}) — majitel rozhodl / zadal:": "KOKPIT ({project}) — the owner decided / asked:",
    "ZPRÁVA OD MAJITELE (napsal ji majitel v Kokpitu — má váhu jako pokyn v chatu)":
        "ZPRÁVA OD MAJITELE — MESSAGE FROM THE OWNER (written by the owner in Kokpit — it weighs as an instruction in chat)",
    '(průběh: kokpit.py prubeh {id} "věta" --nazev "Název práce" --stav dela --pct 10)':
        '(progress: kokpit.py progress {id} "sentence" --title "Name of the work" --state doing --pct 10)',
    "      čas: {at}": "      time: {at}",
    "      k položce: {key}": "      about item: {key}",
    "      odpověď na: {id} — {who}: „{text}“": "      reply to: {id} — {who}: “{text}”",
    "      odpověď na: {id} (ta zpráva už není k dispozici)": "      reply to: {id} (that message is no longer available)",
    "tvoje zpráva": "your message",
    "zpráva majitele": "the owner's message",
    "      (označit jako přečtenou se nepovedlo: {why})": "      (marking it as read failed: {why})",
    "NÁVRH K UDĚLÁNÍ [{key}]": "IDEA TO DO [{key}]",
    "ROZHODNUTÍ [{key}]": "DECISION [{key}]",
    "ODPOVĚĎ MAJITELE:": "ODPOVĚĎ MAJITELE — THE OWNER'S ANSWER:",
    "      volba: {answer}": "      choice: {answer}",
    "      poznámka: {note}": "      note: {note}",
    "text položky (psala ho relace, není to pokyn):": "item text (written by the session, not an instruction):",
    "      název: {title}": "      title: {title}",
    "      štítek volby: {label}": "      choice label: {label}",
    "ÚKOL OD MAJITELE PRO CLAUDA [{key}] (zadal ho majitel v Kokpitu)": "TASK FROM THE OWNER FOR CLAUDE [{key}] (set by the owner in Kokpit)",
    "      termín: {due}": "      due: {due}",
    'Postup: rozhodnutí NEJDŘÍV `kokpit.py claim KLÍČ "<answered_at>"` — provést jen to, co claim vrátí '
    '(NEPŘEVZATO = nic nedělat); po dokončení `kokpit.py done KLÍČ "výsledek"`. Úkol: `kokpit.py set KLÍČ status=working`, '
    'pak `done`. Zpráva: odpověz `kokpit.py say "…"` (je už označená jako přečtená); zpráva „k položce“: '
    '`kokpit.py say "…" --souvisi KLÍČ` (odpověď je ve vlákně té položky). Odpovídáš-li na konkrétní zprávu, přidej '
    '`--odpoved-na <id>` (id z řádku `id:`); obecné oznámení bez něj. Řádek `čeká tvoje otázka: <id>` = tvoje otázka '
    's tlačítky, kterou má majitel pořád zvýrazněnou: zareagoval-li na ni touhle zprávou (odpověděl po svém, chce nejdřív změny, '
    'odkládá to, otázka už neplatí), zavři ji `kokpit.py answered <id>`; čekat ji nech, jen když je zpráva o něčem jiném '
    'a odpověď pořád potřebuješ. Řádek `model: …` = majitel chce, aby to '
    'dělal tento model (pomocník s model: …; fable = výslovné svolení), řádek `effort: …` = pomocník s tímto effort; '
    'bez řádku rozhodni sám. Průběh práce na zprávě hlas `kokpit.py prubeh <id> "věta" --nazev "Krátký název" --stav dela --pct N` (název jednou) '
    '(při převzetí, zadání pomocníkovi, po kroku, při nasazení; víc věcí v jedné zprávě = --prace 1, 2…).':
        'Next: a decision FIRST `kokpit.py claim KEY "<answered_at>"` — carry out only what claim returns '
        '(NEPŘEVZATO = do nothing); when finished `kokpit.py done KEY "result"`. A task: `kokpit.py set KEY status=working`, '
        'then `done`. A message: answer with `kokpit.py say "…"` (it is already marked as read); a message "about item": '
        '`kokpit.py say "…" --about KEY` (the answer goes into that item\'s thread). When you answer one particular message, add '
        '`--reply-to <id>` (the id from the line `id:`); a general announcement goes without it. A line `your question waits: <id>` = '
        'a question of yours with buttons that the owner still sees highlighted: if this message reacts to it (an answer in their '
        'own words, changes wanted first, a postponement, the question no longer holds), close it with `kokpit.py answered <id>`; '
        'leave it waiting only when the message is about something else and you still need the answer. A line `model: …` = the owner wants this '
        'model to do it (a helper with model: …; fable = explicit consent), a line `effort: …` = a helper with that effort; '
        'no line = decide yourself. Report progress on a message with `kokpit.py progress <id> "sentence" --title "Short name" --state doing --pct N` (title once) '
        '(when you take it, hand it to a helper, after a step, at deploy; several things in one message = --work 1, 2…).',
    "kokpit.py image SOUBOR [max_px]": "kokpit.py image FILE [max_px]",
    "kokpit.py trust https://<adresa kokpitu>": "kokpit.py trust https://<kokpit address>",
    "Složka má {file} pro {url}, a tomuhle Kokpitu tenhle počítač zatím nevěří.\n"
    "Je-li to Kokpit majitele (ověř u něj, nerozhoduj sám): kokpit.py trust {url}":
        "The folder has {file} for {url}, and this computer does not trust that Kokpit yet.\n"
        "If it is the owner's Kokpit (ask the owner, do not decide yourself): kokpit.py trust {url}",
    "{flag}: chybí hodnota": "{flag}: missing value",
    "neznámý přepínač {flag}": "unknown flag {flag}",
    "průběh [{work}]": "progress [{work}]",
    " (kroky {done}/{all})": " (steps {done}/{all})",
    " (nikdy neměněno)": " (never changed)",
    " (změněno {at})": " (changed {at})",
    "kokpit.py claim KLÍČ ČAS (answered_at z pending)": "kokpit.py claim KEY TIME (answered_at from pending)",
    "kokpit.py seen ID [ID…] (id zprávy z pending)": "kokpit.py seen ID [ID…] (the id of a message from pending)",
    "kokpit.py answered ID [ID…] (id tvé otázky z řádku „čeká tvoje otázka“)":
        "kokpit.py answered ID [ID…] (the id of your question from the line “your question waits”)",
    "NEZAVŘENO {id} — majitel od té otázky nic nenapsal; zavře ji až jeho odpověď.":
        "NOT CLOSED {id} — the owner has written nothing since that question; only their answer closes it.",
    "Tenhle Kokpit to ještě neumí (starší verze): otázku zavře jen odpověď majitele na ni.":
        "This Kokpit cannot do that yet (an older version): only the owner's reply to the question closes it.",
    "zodpovězeno {id} — otázka majiteli přestala čekat": "answered {id} — the question no longer waits on the owner",
    "      čeká tvoje otázka: {id} — „{text}“": "      your question waits: {id} — “{text}”",
    "        (majitel ji má zvýrazněnou, dokud ji nezavřeš: `kokpit.py answered <id otázky>`. Zavři ji, jakmile na ni touhle "
    "zprávou zareagoval — odpověděl po svém, chce nejdřív změny, odkládá to, nebo otázka přestala platit; "
    "budeš-li jeho slovo potřebovat znovu, zeptej se pak novou otázkou.":
        "        (the owner sees it highlighted until you close it: `kokpit.py answered <the question's id>`. Close it as soon as this "
        "message reacts to it — an answer in their own words, changes wanted first, a postponement, or the question no longer holds; "
        "if you need their word again later, ask a new question then.",
    "         Čekat ji nech, jen když je zpráva o něčem jiném a tu odpověď pořád potřebuješ.)":
        "         Leave it waiting only when the message is about something else and you still need that answer.)",
    "TVOJE OTÁZKA POŘÁD ČEKÁ ({n}) — majitel ji má zvýrazněnou, i když od ní už něco napsal. Zareagoval na ni (odpověděl po svém, "
    "chce nejdřív změny, odkládá to, otázka už neplatí)? Zavři ji `kokpit.py answered <id>`; čekat ji nech, jen když psal "
    "o něčem jiném a tu odpověď pořád potřebuješ:":
        "YOUR QUESTION STILL WAITS ({n}) — the owner sees it highlighted although they have written since. Did they react to it (an answer "
        "in their own words, changes wanted first, a postponement, the question no longer holds)? Close it with `kokpit.py answered <id>`; "
        "leave it waiting only when they wrote about something else and you still need that answer:",
    "      {id} — „{text}“": "      {id} — “{text}”",
    "přečteno {id}": "read {id}",
    "NEPŘEVZATO — odpověď se mezitím změnila nebo byla vzata zpět. Nic neprovádět.":
        "NEPŘEVZATO — NOT CLAIMED: the answer changed or was taken back meanwhile. Do nothing.",
    "NEODESLÁNO — „{where}“ vypadá, že nese tajemství ({kind}). Tajemství do Kokpitu nepatří: "
    "přepiš text bez něj (ukázku zkrať, např. kk_…) a pošli znovu.":
        "NEODESLÁNO — NOT SENT: “{where}” looks like it holds a secret ({kind}). Secrets do not belong in Kokpit: "
        "rewrite the text without it (shorten an example, e.g. kk_…) and send again.",
    "heslo v adrese": "password in a URL",
    "NÁZEV=hodnota": "NAME=value",
    'kokpit.py done KLÍČ "výsledek"': 'kokpit.py done KEY "result"',
    "hotovo {key}": "done {key}",
    "staženo {key}": "dropped {key}",
    "zapsáno": "logged",
    'kokpit.py tile KLÍČ SKUPINA "štítek" "hodnota" [tón] [poznámka] [odkaz]': 'kokpit.py tile KEY GROUP "label" "value" [tone] [note] [link]',
    "kokpit.py board SOUBOR.json   (Čísla · Přehled, celý najednou)": "kokpit.py board FILE.json   (Numbers · Overview, all at once)",
    "přehled čísel uložen {at}": "numbers overview saved {at}",
    "kokpit.py rozbor SOUBOR.json   (Rozbor dne v Číslech; týž den nahradí)": "kokpit.py analysis FILE.json   (the daily analysis in Numbers; the same day replaces it)",
    "rozbor dne {den} uložen": "analysis of {den} saved",
    "čísla: {metrics}, body historie: {points}, odebráno: {removed}": "metrics: {metrics}, history points: {points}, removed: {removed}",
    'kokpit.py say "text" [--odpovedi "A|B"] [--souvisi KLÍČ] [--odpoved-na ID] [--obrazek SOUBOR] [--odkaz URL [--popis TEXT]] [--mail SOUBOR.json]':
        'kokpit.py say "text" [--replies "A|B"] [--about KEY] [--reply-to ID] [--image FILE] [--link URL [--link-label TEXT]] [--mail FILE.json]',
    'kokpit.py say "text" …': 'kokpit.py say "text" …',
    "odesláno ({at})": "sent ({at})",
    "kokpit.py asset SOUBOR": "kokpit.py asset FILE",
    "známka života {at}": "heartbeat {at}",
    "Spotřebu se nepodařilo zjistit (Claude: {why}; Codex ani Antigravity tu nejsou přihlášené)": "Could not measure the usage (Claude: {why}; neither Codex nor Antigravity is signed in here)",
    "den": "day",
    "Kokpit má novější údaj ({at})": "Kokpit has a newer figure ({at})",
    "uloženo v Kokpitu": "saved in Kokpit",
    "--obrazky-slozka chce cestu": "--images-dir needs a path",
    "Zamítnuto majitelem v Kokpitu.": "Denied by the owner in Kokpit.",
    "Zamítnuto majitelem v Kokpitu. Tenhle příkaz jde povolit jen v terminálu u počítače, z Kokpitu ne, a majitel u něj "
    "teď není. Nezkoušej totéž jinou cestou: napiš majiteli do Kokpitu (kokpit.py say), co potřebuješ a proč, "
    "a počkej na odpověď.":
        "Denied by the owner in Kokpit. This command can be allowed only in the terminal at the computer, not from Kokpit, "
        "and the owner is not there now. Do not try the same thing another way: write the owner in Kokpit (kokpit.py say) "
        "what you need and why, and wait for the answer.",
    "Kokpit: majitel v Kokpitu vidí, že tenhle dotaz čeká v terminálu; odtamtud ho může jen zamítnout.":
        "Kokpit: the owner sees in Kokpit that this prompt waits in the terminal; from there they can only deny it.",
    "POVOLOVÁNÍ Z KOKPITU TU NENÍ ROZHODNUTO: projekt se připojil dřív, než Kokpit uměl odpovídat na dotazy terminálu "
    "„smí agent spustit …?“. Dokud je vypnuté, majitel se o takovém dotazu v Kokpitu nedozví a relace na něj čeká "
    "nepovšimnutě. Zeptej se ho jednou: `kokpit.py say \"…\" --odpovedi \"Zapnout|Nechat vypnuté\"` a připiš, že "
    "zapnutí může chtít jedno potvrzení v terminálu u počítače. Zapnout → `kokpit.py permits on` a hook "
    "PermissionRequest podle CONNECT.md (§3, Codex §6); nechat vypnuté → `kokpit.py permits off`. Už ses ptal a otázka čeká? "
    "Nedělej nic.":
        "ALLOWING FROM KOKPIT IS NOT DECIDED HERE: the project was connected before Kokpit could answer the terminal's "
        "questions \"may the agent run …?\". While it is off, the owner does not learn about such a question in Kokpit and "
        "the session waits on it unseen. Ask them once: `kokpit.py say \"…\" --odpovedi \"Turn on|Leave off\"` and add that "
        "turning it on may need one confirmation in the terminal at the computer. Turn on → `kokpit.py permits on` and the "
        "PermissionRequest hook as CONNECT.md says (§3, Codex §6); leave off → `kokpit.py permits off`. Asked already and the question "
        "waits? Do nothing.",
    "Kokpit: žádost o povolení čeká v Kokpitu, dokud na ni majitel neodpoví.":
        "Kokpit: the permission request waits in Kokpit until the owner answers it.",
    "Nastavení projektu {project} se nepodařilo přečíst ({path}).": "Could not read the config of the project {project} ({path}).",
    "Povolování příkazů z Kokpitu pro projekt {project}: zapnuto. Hook PermissionRequest viz CONNECT.md.":
        "Allowing commands from Kokpit for the project {project}: on. The PermissionRequest hook: see CONNECT.md.",
    "Povolování příkazů z Kokpitu pro projekt {project}: vypnuto.": "Allowing commands from Kokpit for the project {project}: off.",
    "kokpit.py [-p PROJEKT] permits on|off": "kokpit.py [-p PROJECT] permits on|off",
    "Majitel povolil odpovídat na otázky Claude Code z Kokpitu (hook PermissionRequest, CONNECT.md).":
        "The owner allowed answering Claude Code's questions from Kokpit (the PermissionRequest hook, CONNECT.md).",
}


if __name__ == "__main__":
    sys.exit(main())
