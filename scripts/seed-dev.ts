/**
 * Local development seed (never production): the invented demo project "Výletník" (a hiking-trips app in four
 * countries) with the items from db/seed/demo.json (country → area) and the ideas from db/seed/navrhy.json, a few extra
 * states (answered, in progress, done, logs, an overdue event) and invented number curves; plus a small demo project
 * without areas and Kokpit's own project. Everything here is made up.
 *   npm run db:seed            (refuses a non-local DATABASE_URL)
 * Optional files (skipped quietly when unset or missing):
 *   KOKPIT_HISTORY=export.json      daily counts per country (src/lib/history.ts) instead of the invented curves
 *   KOKPIT_LOGO=logo.png            the demo project's logo, processed like an upload
 *   KOKPIT_IDEA_IMAGES=folder/      screenshots named as in db/seed/navrhy.json (else generated placeholders)
 * Writes the projects' API tokens to .dev-tokens.json (git-ignored).
 * KOKPIT_LANG=en seeds the same demo in English (db/seed/*.en.json and the English side of every L(cs, en) below);
 * anything else seeds it in Czech.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import postgres from "postgres";
import { loadEnv } from "./env.ts";
import { historyToMetrics, type HistoryRow } from "../src/lib/history.ts";
import sharp from "sharp";
import { processAsset, processLogo } from "../src/lib/images.ts";

loadEnv();
const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  console.error("Seed jen pro lokální databázi (DATABASE_URL na localhost).");
  process.exit(1);
}
const sql = postgres(url, { max: 1, onnotice: () => {} });

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" });
const today = DAY.format(new Date());
const plus = (d: string, n: number) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const diff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const token = () => `kk_${randomBytes(32).toString("base64url")}`;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const EN = process.env.KOKPIT_LANG?.trim() === "en";
/** The demo's text in the seed's language. */
const L = <T,>(cs: T, en: T): T => (EN ? en : cs);
/** A seed file of db/seed/ in the seed's language (`demo.json` → `demo.en.json`). */
const seedFile = (name: string) => resolve(import.meta.dirname, "..", "db", "seed", EN ? name.replace(/\.json$/, ".en.json") : name);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11-16" → "16. 11." / "16 Nov" */
const dayMonth = (d: string) => L(`${Number(d.slice(8))}. ${Number(d.slice(5, 7))}.`, `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`);

/** A tiny PNG (solid colour with a round inner mark) as a data URI — stands in for a club logo. */
function crest(rgb: [number, number, number], inner: [number, number, number]): string {
  const W = 64;
  const raw = Buffer.alloc((W * 3 + 1) * W);
  for (let y = 0; y < W; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const inside = Math.hypot(x - 32, y - 30) < 18;
      const c = inside ? inner : rgb;
      raw.set(c, y * (W * 3 + 1) + 1 + x * 3);
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** A generated stand-in for a screenshot: a header bar in the project's colour and rows of grey "text". */
function mockScreen(w: number, h: number, k: number): Promise<Buffer> {
  const bg = ["#e8ecf3", "#fdf3e2", "#e9f6ee", "#fdecec"][k % 4];
  const rows = Math.floor((h - 220) / 38);
  const svg = `<svg width="${w}" height="${h}"><rect x="40" y="60" width="${w - 80}" height="90" rx="16" fill="#1f4d3a"/>${Array.from({ length: rows }, (_, r) =>
    `<rect x="40" y="${200 + r * 38}" width="${Math.round((w - 80) * (0.4 + ((r * 97) % 50) / 100))}" height="14" rx="7" fill="#5c6f82"/>`).join("")}</svg>`;
  return sharp({ create: { width: w, height: h, channels: 3, background: bg } }).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}

type SeedItem = { key: string; kind: string; country?: string; owner?: string; grp?: string; title: string; priority?: number; due?: string; sort?: number; status?: string; body?: Record<string, unknown> };

await sql.begin(async (tx) => {
  await tx`delete from projects where slug in ('vyletnik', 'ukazka') or is_self`;
  // Kokpit's own project (migration 021), already connected: the app would otherwise make it with its "connect" task
  await tx`insert into projects (slug, name, color, description, sort, tabs, is_self, token_hash, token_hint, token_created_at, heartbeat_at)
    values ('kokpit', 'Kokpit', '#4B55C8', ${L("Tenhle Kokpit: vzhled, karty, opravy a aktualizace", "This Kokpit: look, cards, fixes and updates")}, 30,
      ${['ted', 'zpravy', 'ukoly', 'navrhy', 'stav', 'zaznam']}, true, ${hash(token())}, 'self', now(), ${minutesAgo(40)})`;
  await tx`delete from audit_log`;
  await tx`delete from login_attempts`;

  const tVy = token();
  const [vy] = await tx`insert into projects (slug, name, color, color2, description, sort, areas, links, primary_metric, token_hash, token_hint, token_created_at, heartbeat_at)
    values ('vyletnik', 'Výletník', '#1F4D3A', '#E8A33D', ${L("Výlety turistických oddílů — Česko, Slovensko, Rakousko, Polsko", "Hiking-club trips — Czechia, Slovakia, Austria, Poland")}, 10,
      ${tx.json([{ code: "CZ", label: L("Česko", "Czechia"), flag: "CZ" }, { code: "SK", label: L("Slovensko", "Slovakia"), flag: "SK" }, { code: "AT", label: L("Rakousko", "Austria"), flag: "AT" }, { code: "PL", label: L("Polsko", "Poland"), flag: "PL" }] as never)},
      ${tx.json([{ label: "vyletnik.example", href: "https://vyletnik.example" }, { label: "turistnik.example", href: "https://turistnik.example" }, { label: "wanderfreund.example", href: "https://wanderfreund.example" }, { label: L("Správa", "Admin"), href: "https://vyletnik.example/sprava" },{ label: "Vercel", href: "https://vercel.com/dashboard" }, { label: "Resend", href: "https://resend.com/emails" }] as never)},
      'routes', ${hash(tVy)}, ${tVy.slice(-4)}, now(), ${minutesAgo(3)})
    returning id`;

  const seed = JSON.parse(readFileSync(seedFile("demo.json"), "utf8")) as SeedItem[];
  // the joint-club decision gets two logo images, so the expanded row shows pictures
  const joint = seed.find((s) => s.key === "dva-oddily");
  if (joint?.body) joint.body.obrazky = [{ popis: L("Vrbice/Lipová 1921 (návrh)", "Vrbice/Lipová 1921 (draft)"), src:crest([31, 77, 58], [232, 163, 61]) }, { popis: "Klub turistů Lipová 1921", src: crest([40, 90, 160], [255, 255, 255]) }];
  // richer detail for a few seeded items (the shapes sessions will send — client/NAPOJENI.md)
  const patch = (key: string, f: (s: SeedItem) => void) => { const s = seed.find((x) => x.key === key); if (s) f(s); };
  patch("e-mail-hodnoceni", (s) => {
    s.title = L("Odejde mail „Prosba o minutku“ 83 vedoucím s iPhonem", "“Got a minute?” email goes to 83 leaders with iPhones");
    s.body = {
      cas: "08:32", souvisi: "c-hodnoceni-doruceni",
      co: L("Krátká prosba o hodnocení aplikace v App Storu. Dostane ji 83 vedoucích výletů, kteří mají aplikaci v iPhonu (71 česky, 12 slovensky). Je naplánovaná u Resendu, odchází po jednom mezi 8:32 a 8:51.",
        "A short request to rate the app in the App Store. It goes to 83 trip leaders who have the app on an iPhone (71 in Czech, 12 in Slovak). It's scheduled in Resend and goes out one by one between 8:32 and 8:51."),
      proc: L("Hodnocení v App Storu rozhoduje, jestli aplikaci najdou další vedoucí. Zatím jich je málo.",
        "App Store ratings decide whether other leaders find the app. So far we have very few."),
      kroky: L(["Nic nedělat, mail odejde sám.", "Chceš-li ho zastavit, napiš Claudovi do středy 8:00 — zruší naplánované odeslání u Resendu."],
        ["Nothing to do; the email goes out on its own.", "To stop it, write to Claude by Wednesday 8:00 — Claude will cancel the scheduled send in Resend."]),
      odkaz: { label: L("Naplánované maily v Resendu", "Scheduled emails in Resend"), href: "https://resend.com/emails" },
    };
  });
  patch("c-hodnoceni-doruceni", (s) => { s.title = L("Zkontrolovat doručení mailu „Prosba o minutku“", "Check delivery of the “Got a minute?” email"); s.body = { ...(s.body ?? {}), souvisi: "e-mail-hodnoceni" }; });
  patch("s-pripominky", (s) => {
    const actual: [string, number, number][] = [["2026-11-16", 50, 40], ["2026-11-17", 80, 90], ["2026-11-18", 90, 90], ["2026-11-19", 90, 90], ["2026-11-20", 90, 90],
      ["2026-11-23", 130, 130], ["2026-11-24", 149, 148], ["2026-11-25", 130, 130], ["2026-11-26", 130, 130], ["2026-11-27", 130, 130]];
    const plan: [string, number, number][] = [["2026-11-30", 130, 119], ["2026-12-01", 130, 0], ["2026-12-02", 130, 0], ["2026-12-03", 130, 0], ["2026-12-04", 130, 0], ["2026-12-07", 130, 0], ["2026-12-08", 76, 0]];
    const sentCz = actual.reduce((t, r) => t + r[1], 0), sentSk = actual.reduce((t, r) => t + r[2], 0);
    const leftCz = plan.reduce((t, r) => t + r[1], 0), leftSk = plan.reduce((t, r) => t + r[2], 0);
    s.body = {
      value: L("běží každý pracovní den", "running every working day"), tone: "ok",
      detail: {
        souhrn: [
          { label: L("Dnes", "Today"), value: 260, note: "130 CZ · 130 SK" },
          { label: L("V pondělí", "Monday"), value: 249, note: "130 CZ · 119 SK" },
          { label: L("Zbývá", "Remaining"), value: leftCz + leftSk, note: L("do út 8. 12.", "until Tue 8 Dec") },
          { label: L("Odesláno", "Sent"), value: sentCz + sentSk, note: `${sentCz} CZ · ${sentSk} SK` },
        ],
        serie: [
          { label: "CZ", body: [...actual.map(([den, cz]) => ({ den, value: cz })), ...plan.map(([den, cz]) => ({ den, value: cz, plan: true }))] },
          { label: "SK", body: [...actual.map(([den, , sk]) => ({ den, value: sk })), ...plan.filter((r) => r[2] > 0).map(([den, , sk]) => ({ den, value: sk, plan: true }))] },
        ],
        radky: {
          sloupce: [L("Den", "Day"), "CZ", "SK", ""],
          radky: [...actual.map(([den, cz, sk]) => [dayMonth(den), cz, sk, ""]),
                  ...plan.map(([den, cz, sk]) => [dayMonth(den), cz, sk, L("plán", "plan")])],
        },
        text: L("Posílá se každý pracovní den dopoledne, nejpozději do 17:00; o víkendu ne. Slovenské oddíly dojdou v pondělí 30. 11., české v úterý 8. 12. Zastavit: napiš Claudovi.",
          "Goes out every working-day morning, by 17:00 at the latest; never at weekends. The Slovak clubs run out on Monday 30 Nov, the Czech ones on Tuesday 8 Dec. To stop it, write to Claude."),
      },
    };
  });
  // bulk e-mails as a timeline: what went out which day (popis) and the weekly rhythm (pasma)
  const bulk: [string, number, string, boolean?][] = [["2026-08-14", 412, L("Výzva vedoucím", "Call to leaders")], ["2026-09-03", 690, L("Vypište termíny", "Post your dates")], ["2026-09-04", 300, L("Vypište termíny", "Post your dates")],
    ["2026-09-22", 380, L("Akce", "Events")], ["2026-10-29", 140, L("Slovensko", "Slovakia")], ["2026-11-05", 270, L("Malá prosba", "A small favour")], ["2026-11-06", 416, L("Malá prosba", "A small favour")],
    ["2026-11-09", 520, L("Výlety na zimu", "Winter trips")], ["2026-11-23", 27, L("Android testeři", "Android testers")], ["2026-11-24", 151, L("Pozvánky vedoucím", "Leader invites")], ["2026-12-02", 83, L("Prosba o minutku", "Got a minute?"), true]];
  const extraTiles: SeedItem[] = [{ key: "s-maily-hromadne", kind: "tile", grp: L("Maily", "Emails"), title: L("Hromadné maily", "Bulk emails"), body: {
    value: L("naposledy út 24. 11.", "last sent Tue 24 Nov"), tone: "info", note: L("další st 2. 12.", "next Wed 2 Dec"),
    detail: {
      souhrn: [{ label: L("Za 30 dní", "Last 30 days"), value: 5, note: L("kampaní", "campaigns") }, { label: L("Odesláno", "Sent"), value: 1384, note: L("za 30 dní", "in 30 days") }],
      pasma: { okno_dni: 112, label: L("Rytmus po týdnech", "Weekly rhythm"), max: 2, min: 2 },
      serie: [{ label: L("Maily", "Emails"), body: bulk.map(([den, value, popis, plan]) => ({ den, value, popis, ...(plan ? { plan: true } : {}) })) }],
      radky: { sloupce: L(["Den", "Kampaň", "Komu"], ["Day", "Campaign", "Recipients"]), radky: bulk.map(([den, v, popis]) => [dayMonth(den), popis, v]) },
      text: L("Jeden týden nic, jiný dva maily — strop četnosti zakladatel zrušil 10. 11. Hlídáme, aby nešly víc než dva za týden.",
        "Nothing one week, two emails the next — the founder lifted the frequency cap on 10 Nov. We make sure no more than two go out in a week."),
    } } }];
  const extra: SeedItem[] = [...extraTiles,
    { key: "logo-jedlova", kind: "decision", country: "CZ", title: L("Nové logo pro TO Jedlová: vyměnit?", "New logo for TO Jedlová: swap it?"), priority: 0,
      body: L({ druh: "rozhodnutí", dopad: "Vedoucí poslal logo ve vyšším rozlišení.", co: "Vedoucí nahrál nové logo oddílu.", navrh: "Vyměnit, staré je rozmazané.", proc: "Nové je ostřejší a je to totéž logo.", options: [{ id: "vymenit", label: "Vyměnit logo", tone: "primary" }, { id: "nechat", label: "Nechat staré" }] },
        { druh: "rozhodnutí", dopad: "The leader sent the logo in a higher resolution.", co: "The leader uploaded a new club logo.", navrh: "Swap it; the old one is blurry.", proc: "The new one is sharper and it's the same logo.", options: [{ id: "vymenit", label: "Swap the logo", tone: "primary" }, { id: "nechat", label: "Keep the old one" }] }) },
    { key: "odpoved-bukovec", kind: "decision", country: "CZ", title: L("Odpověď vedoucímu z Bukovce (věk účastníků)", "Reply to the Bukovec leader (participants' age)"), priority: 0,
      body: L({ druh: "odpověď", dopad: "Vedoucí se ptá, proč mu kategorie nesedí s názvem.", co: "Vedoucí napsal do zpráv správci.", navrh: "Poslat krátkou odpověď s návodem.", text: "Ahoj Petře,\n\nnázev skupiny „Junioři“ a kategorie Dospělí se rozcházejí, protože…\n\nMartin", options: [{ id: "poslat", label: "Poslat odpověď", tone: "primary" }, { id: "upravit", label: "Upravit text" }] },
        { druh: "odpověď", dopad: "The leader asks why the category doesn't match the group name.", co: "The leader messaged the admins.", navrh: "Send a short reply with instructions.", text: "Hi Petr,\n\nthe group name “Juniors” and the Adults category don't match because…\n\nMartin", options: [{ id: "poslat", label: "Send the reply", tone: "primary" }, { id: "upravit", label: "Edit the text" }] }) },
  ];
  for (const s of [...seed, ...extra]) {
    await tx`insert into items (project_id, kind, key, owner, area, grp, title, body, status, priority, due, sort, created_by, created_at)
      values (${vy.id}, ${s.kind}, ${s.key}, ${s.owner ?? null}, ${s.country ?? null}, ${s.grp ?? null}, ${s.title}, ${tx.json((s.body ?? {}) as never)},
              ${s.status ?? "open"}, ${s.priority ?? 0}, ${s.due ?? null}, ${s.sort ?? 0}, 'claude', ${minutesAgo(60 * 5 + Math.floor(Math.random() * 600))})`;
  }
  // states: one answered (waiting on Claude), one being executed, one done; one overdue event; one todo due today
  await tx`insert into items (project_id, kind, key, area, title, body, status, answer, answered_at, created_at) values
    (${vy.id}, 'decision', 'dvojity-ucet', 'CZ', ${L("Dvojí účet vedoucího z Benešova: sloučit?", "Benešov leader has two accounts: merge them?")}, ${tx.json({ dopad: L("Vedoucí nevidí své výlety.", "The leader can't see his trips."), navrh: L("Sloučit účty.", "Merge the accounts."), options: [{ id: "sloucit", label: L("Sloučit", "Merge"), tone: "primary" }, { id: "nechat", label: L("Nechat", "Leave them") }] } as never)}, 'answered', 'sloucit', ${minutesAgo(18)}, ${minutesAgo(400)}),
    (${vy.id}, 'decision', 'mail-sk-vedoucim', 'SK', ${L("Mail slovenským vedoucím o zimních výletech", "Email to Slovak leaders about winter trips")}, ${tx.json({ dopad: L("Zimní výlety se plní.", "Winter trips are filling up."), navrh: L("Poslat ve čtvrtek ráno.", "Send it on Thursday morning."), options: [{ id: "poslat", label: L("Poslat ve čtvrtek", "Send on Thursday"), tone: "primary" }] } as never)}, 'working', 'poslat', ${minutesAgo(50)}, ${minutesAgo(900)})`;
  await tx`insert into items (project_id, kind, key, area, title, body, status, answer, answered_at, result, done_at, created_at) values
    (${vy.id}, 'decision', 'logo-javornik', 'CZ', ${L("Logo pro TO Javorník", "Logo for TO Javorník")}, ${tx.json({ navrh: L("Doplnit logo z webu oddílu.", "Add the logo from the club's website."), options: [{ id: "doplnit", label: L("Doplnit", "Add it"), tone: "primary" }] } as never)}, 'done', 'doplnit', ${minutesAgo(200)}, ${L("Logo doplněno, e-mail vedoucímu odeslán.", "Logo added, email sent to the leader.")}, ${minutesAgo(150)}, ${minutesAgo(1500)})`;
  await tx`insert into items (project_id, kind, key, title, body, due, created_at) values
    (${vy.id}, 'event', 'e-dph', ${L("Odeslat podklady k DPH za listopad", "Send the November VAT paperwork")}, ${tx.json({ poznamka: L("Faktury Vercel, Supabase, Resend.", "Invoices from Vercel, Supabase and Resend.") } as never)}, ${plus(today, -2)}, ${minutesAgo(5000)})`;
  await tx`insert into items (project_id, kind, key, owner, area, title, body, due, priority, created_by, created_at) values
    (${vy.id}, 'todo', 'm-dnes1', 'martin', 'SK', ${L("Zavolat vedoucímu z Banské Bystrice kvůli přechodu", "Call the Banská Bystrica leader about the ridge crossing")}, ${tx.json({ poznamka: L("Chce vědět, jestli může přihlásit dvě skupiny.", "He wants to know if he can sign up two groups.") } as never)}, ${today}, 0, 'martin', ${minutesAgo(3000)}),
    (${vy.id}, 'todo', 'm-claude1', 'claude', null, ${L("Připrav přehled, kolik tras přibylo za listopad", "Put together how many routes were added in November")}, ${tx.json({} as never)}, null, 0, 'martin', ${minutesAgo(40)})`;
  const logs: [number, string, string | null, string | null][] = [
    [30, L("Hlídač Správy: 2 nové žádosti schváleny", "Admin watcher: 2 new requests approved"), null, "CZ"],
    [95, L("Nasazeno: Kokpit správce", "Deployed: admin dashboard"), L("Kontrola po nasazení 49 z 49.", "Post-deploy check 49 of 49."), null],
    [240, L("Logo doplněno: TO Lieskovec", "Logo added: TO Lieskovec"), L("E-mail vedoucímu odeslán.", "Email sent to the leader."), "SK"],
    [60 * 20, L("Souhrn výletů odeslán 412 vedoucím", "Trip digest sent to 412 leaders"), null, null],
    [60 * 26, L("Rakousko: 14 nových tras za den", "Austria: 14 new routes in a day"), null, "AT"],
    [60 * 30, L("Android 1.0.2 sestaven a podepsán", "Android 1.0.2 built and signed"), L("Čeká na nahrání do Google Play.", "Waiting to be uploaded to Google Play."), "AT"],
    [60 * 50, L("Audit 23. 11.: dávka 8 nasazena", "Audit of 23 Nov: batch 8 deployed"), null, null],
  ];
  for (const [m, title, result, area] of logs)
    await tx`insert into items (project_id, kind, title, result, area, status, created_at) values (${vy.id}, 'log', ${title}, ${result}, ${area}, 'done', ${minutesAgo(m)})`;

  // --- number history (invented curves; KOKPIT_HISTORY below can replace them with an export) ---
  const start = "2026-09-01";
  const days = diff(start, today);
  const noise = (k: number, seed: number) => (Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453) % 1;
  const curve = (k: number, from: number, to: number, startDay: number, total: number) => {
    if (k < startDay) return 0;
    const t = (k - startDay) / Math.max(1, total - startDay);
    return Math.round(from + (to - from) * (1 - Math.exp(-3.2 * t)) / (1 - Math.exp(-3.2)));
  };
  const skStart = diff(start, "2026-10-16"), atStart = diff(start, "2026-11-19");
  const series: Record<string, Record<string, (k: number) => number>> = {
    routes: { CZ: (k) => curve(k, 140, 960, 0, days), SK: (k) => curve(k, 20, 290, skStart, days), AT: (k) => curve(k, 6, 58, atStart, days), PL: () => 0 },
    clubs: { CZ: (k) => curve(k, 110, 470, 0, days), SK: (k) => curve(k, 15, 140, skStart, days), AT: (k) => curve(k, 4, 33, atStart, days), PL: () => 0 },
    leaders: { CZ: (k) => curve(k, 160, 760, 0, days), SK: (k) => curve(k, 22, 228, skStart, days), AT: (k) => curve(k, 6, 43, atStart, days), PL: () => 0 },
  };
  const points: { key: string; area: string; day: string; value: number }[] = [];
  for (let k = 0; k <= days; k++) {
    const day = plus(start, k);
    for (const [key, areas] of Object.entries(series)) for (const [area, f] of Object.entries(areas)) points.push({ key, area, day, value: f(k) });
    points.push({ key: "trips", area: "", day, value: Math.max(0, Math.round(curve(k, 10, 214, 0, days) + 12 * noise(k, 1))) });
    points.push({ key: "slots", area: "", day, value: Math.max(0, Math.round(curve(k, 40, 380, 0, days) + 30 * noise(k, 2))) });
    points.push({ key: "queue", area: "", day, value: Math.max(0, Math.round(6 + 5 * noise(k, 3))) });
  }
  const lastOf = (key: string, area: string) => points.filter((p) => p.key === key && p.area === area).at(-1)?.value ?? 0;
  const label: Record<string, [string, number, string]> = { routes: [L("Trasy s popisem", "Routes with a description"), 1, "up"], clubs: [L("Oddíly s vedoucím", "Clubs with a leader"), 2, "up"], leaders: [L("Vedoucí", "Leaders"), 3, "up"], trips: [L("Uskutečněné výlety", "Trips held"), 4, "up"], slots: [L("Vypsané termíny", "Dates posted"), 5, "up"], queue: [L("Ve frontě Správy", "In the admin queue"), 6, "down"] };
  const metrics: Record<string, unknown>[] = [];
  for (const key of ["routes", "clubs", "leaders"]) {
    let sum = 0;
    for (const area of ["CZ", "SK", "AT", "PL"]) { const v = lastOf(key, area); sum += v; metrics.push({ key, area, label: label[key][0], grp: L("Růst", "Growth"), value: v, unit: "", good: "up", sort: label[key][1], cumulative: true }); }
    metrics.push({ key, area: "", label: label[key][0], grp: L("Růst", "Growth"), value: sum, unit: "", good: "up", sort: label[key][1], cumulative: true });
  }
  for (const key of ["trips", "slots", "queue"]) metrics.push({ key, area: "", label: label[key][0], grp: L("Provoz", "Operations"), value: lastOf(key, ""), unit: "", good: label[key][2], sort: label[key][1], cumulative: key === "trips" });
  // a history export (daily counts per country, src/lib/history.ts) replaces the invented curves when given
  const historyPath = process.env.KOKPIT_HISTORY;
  if (historyPath && existsSync(historyPath)) {
    const real = historyToMetrics(JSON.parse(readFileSync(historyPath, "utf8")) as HistoryRow[]);
    metrics.splice(0, metrics.length, ...real.metrics.map((m) => ({ unit: "", ...m, area: m.area ?? "" })));
    points.splice(0, points.length, ...real.points.map((p) => ({ ...p, area: p.area ?? "" })));
    console.log(`historie: ${historyPath}`);
  }
  await tx`insert into metrics (project_id, key, area, label, grp, value, unit, good, sort, cumulative, updated_at)
    select ${vy.id}, x.key, x.area, x.label, x.grp, x.value, x.unit, x.good, x.sort, coalesce(x.cumulative, false), ${minutesAgo(12)}
    from jsonb_to_recordset(${tx.json(metrics as never)}) as x(key text, area text, label text, grp text, value float8, unit text, good text, sort int, cumulative boolean)`;
  await tx`insert into metric_points (project_id, key, area, day, value)
    select ${vy.id}, x.key, x.area, x.day, x.value from jsonb_to_recordset(${tx.json(points as never)}) as x(key text, area text, day date, value float8)`;

  // --- a second, demo project (no areas) ---
  const tUk = token();
  const [uk] = await tx`insert into projects (slug, name, color, description, sort, token_hash, token_hint, token_created_at, heartbeat_at, primary_metric)
    values ('ukazka', ${L("Ukázkový projekt", "Sample project")}, '#0E8A7A', ${L("Druhý projekt pro vyzkoušení přepínání (jen lokálně)", "A second project to try switching between projects (local only)")}, 20, ${hash(tUk)}, ${tUk.slice(-4)}, now(), ${minutesAgo(190)}, 'visits')
    returning id`;
  await tx`insert into items (project_id, kind, key, title, body, priority, created_at) values
    (${uk.id}, 'decision', 'u-cena', ${L("Zdražit předplatné od ledna?", "Raise the subscription price from January?")}, ${tx.json(L(
      { dopad: "Rozhodnutí potřebuju do pátku kvůli fakturám.", co: "Náklady na hosting vzrostly.", navrh: "Zvednout cenu o 10 %.", proc: "Pokryje to nové náklady.", options: [{ id: "ano", label: "Zdražit o 10 %", tone: "primary" }, { id: "ne", label: "Nechat", tone: "neutral" }, { id: "zrusit", label: "Zrušit tarif", tone: "danger" }] },
      { dopad: "I need a decision by Friday because of the invoices.", co: "Hosting costs have gone up.", navrh: "Raise the price by 10%.", proc: "That covers the new costs.", options: [{ id: "ano", label: "Raise by 10%", tone: "primary" }, { id: "ne", label: "Keep the price", tone: "neutral" }, { id: "zrusit", label: "Drop the plan", tone: "danger" }] }) as never)}, 2, ${minutesAgo(800)})`;
  await tx`insert into items (project_id, kind, key, title, body, due, created_at) values
    (${uk.id}, 'event', 'u-vydani', ${L("Vydání verze 2.0", "Version 2.0 release")}, '{}'::jsonb, ${plus(today, 5)}, ${minutesAgo(900)}),
    (${uk.id}, 'event', 'u-schuzka', ${L("Schůzka s grafikem", "Meeting with the designer")}, '{}'::jsonb, ${plus(today, 1)}, ${minutesAgo(900)})`;
  await tx`insert into items (project_id, kind, key, title, body, created_at) values
    (${uk.id}, 'plan', 'u-plan', ${L("Plán na zimu", "Winter plan")}, ${tx.json({ stav: L("Běží", "On track"), milnik: L("Vydat verzi 2.0", "Ship version 2.0"), milnik_datum: plus(today, 5), hotovo: L(["Nový web", "Platby kartou"], ["New website", "Card payments"]), poznamka: L("Po vydání zkontrolovat konverze.", "Check conversions after the release.") } as never)}, ${minutesAgo(900)})`;
  await tx`insert into items (project_id, kind, key, owner, title, body, due, created_by, created_at) values
    (${uk.id}, 'todo', 'u-t1', 'martin', ${L("Poslat grafikovi podklady", "Send the designer the materials")}, '{}'::jsonb, ${plus(today, 1)}, 'martin', ${minutesAgo(900)})`;
  // for Přehled's own panels: work going on, a tile that burns, a log line, a message (already read) — in this project,
  // so the Výletník scenarios (its Zprávy, its unread count) stay as they were
  const [ukWork] = await tx`insert into items (project_id, kind, key, owner, title, body, created_by, created_at) values
    (${uk.id}, 'todo', 'u-c1', 'claude', ${L("Připrav poznámky k vydání 2.0", "Prepare the 2.0 release notes")}, '{}'::jsonb, 'claude', ${minutesAgo(120)}) returning id`;
  await tx`insert into progress (project_id, item_id, slot, stav, veta, pct, kroky, nazev, created_at, updated_at) values
    (${uk.id}, ${ukWork.id}, '1', 'dela', ${L("Píšu seznam změn a kontroluji odkazy", "Writing the changelog and checking links")}, 60,
     ${tx.json([{ nazev: L("Seznam změn", "Changelog"), hotovo: true }, { nazev: L("Odkazy", "Links"), hotovo: false }, { nazev: L("Náhled", "Preview"), hotovo: false }] as never)},
     ${L("Poznámky k vydání 2.0", "Release notes for 2.0")}, ${minutesAgo(90)}, ${minutesAgo(6)})`;
  await tx`insert into items (project_id, kind, key, grp, title, body, created_at) values
    (${uk.id}, 'tile', 'u-zalohy', ${L("Provoz", "Operations")}, ${L("Zálohy databáze", "Database backups")}, ${tx.json({ value: L("poslední před 3 dny", "last one 3 days ago"), tone: "bad", note: L("noční záloha selhala", "the nightly backup failed") } as never)}, ${minutesAgo(300)})`;
  await tx`insert into items (project_id, kind, title, result, status, created_at) values
    (${uk.id}, 'log', ${L("Nová úvodní stránka nasazena", "New home page deployed")}, ${L("Kontrola po nasazení v pořádku.", "Post-deploy check passed.")}, 'done', ${minutesAgo(75)})`;
  await tx`insert into items (project_id, kind, title, body, status, done_at, created_by, created_at) values
    (${uk.id}, 'msg', ${L("Úvodní stránka je venku.", "The home page is live.")}, ${tx.json({ text: L("Úvodní stránka je venku. Načítá se o třetinu rychleji, formulář předplatného funguje i na telefonu.", "The home page is live. It loads a third faster, and the subscription form works on phones too.") } as never)}, 'done', ${minutesAgo(70)}, 'claude', ${minutesAgo(70)})`;
  await tx`update projects set messages_seen_at = now() where id = ${uk.id}`;
  const visits: { key: string; area: string; day: string; value: number }[] = [];
  for (let k = 0; k <= 120; k++) visits.push({ key: "visits", area: "", day: plus(today, k - 120), value: Math.round(220 + k * 1.4 + 60 * Math.sin(k / 3.5) + 25 * noise(k, 7)) });
  await tx`insert into metric_points (project_id, key, area, day, value)
    select ${uk.id}, x.key, x.area, x.day, x.value from jsonb_to_recordset(${tx.json(visits as never)}) as x(key text, area text, day date, value float8)`;
  await tx`insert into metrics (project_id, key, area, label, grp, value, good, sort, updated_at) values
    (${uk.id}, 'visits', '', ${L("Návštěvy za den", "Visits per day")}, 'Web', ${visits.at(-1)?.value ?? 0}, 'up', 1, ${minutesAgo(60)}),
    (${uk.id}, 'subs', '', ${L("Předplatitelé", "Subscribers")}, 'Web', 412, 'up', 2, ${minutesAgo(60)})`;

  // the project logo (KOKPIT_LOGO, optional), processed like an upload
  const logoPath = process.env.KOKPIT_LOGO;
  if (logoPath && existsSync(logoPath)) {
    const logo = await processLogo(readFileSync(logoPath));
    await tx`update projects set logo = ${logo.data}, logo_type = ${logo.type}, logo_hash = ${logo.hash}, logo_by = 'owner' where id = ${vy.id}`;
  }
  // ideas (Návrhy) with images: screenshots from KOKPIT_IDEA_IMAGES when given, else generated placeholders
  type SeedIdea = { key: string; grp: string; title: string; img?: string; imgs?: string[]; state: string; result?: string; body: Record<string, unknown> };
  const seedIdeas = JSON.parse(readFileSync(seedFile("navrhy.json"), "utf8")) as SeedIdea[];
  const imgDir = process.env.KOKPIT_IDEA_IMAGES;
  for (const [n, idea] of seedIdeas.entries()) {
    const body = { ...idea.body };
    const files = (idea.imgs ?? (idea.img ? [idea.img] : [])).map((f) => (imgDir ? resolve(imgDir, f) : ""));
    const obrazky = [];
    for (const [k, file] of files.entries()) {
      // a missing shot is replaced by a generated mock screen: 780 × 1400 phone shots for the four-image idea,
      // 1280 × 860 desktop shots for the rest
      const input = file && existsSync(file) ? readFileSync(file) : idea.imgs ? await mockScreen(780, 1400, k) : await mockScreen(1280, 860, n);
      const a = await processAsset(input);
      const [row] = await tx`insert into assets (project_id, mime, data, thumb, width, height, bytes, hash)
        values (${vy.id}, 'image/webp', ${a.data}, ${a.thumb}, ${a.width}, ${a.height}, ${a.data.length}, ${a.hash}) returning id::text`;
      obrazky.push({ popis: idea.imgs ? L(["Registrace", "Připomínka", "Přehled", "Účastníci"], ["Sign-up", "Reminder", "Overview", "Participants"])[k] ?? "" : "", asset: String(row.id) });
    }
    if (obrazky.length) body.obrazky = obrazky;
    const answer = ["udelat", "pozdeji", "nedelat"].includes(idea.state) ? idea.state : null;
    const status = answer ? "answered" : idea.state === "working" ? "working" : idea.state === "done" ? "done" : "open";
    await tx`insert into items (project_id, kind, key, grp, title, body, status, answer, answered_at, result, done_at, sort, created_at)
      values (${vy.id}, 'idea', ${idea.key}, ${idea.grp}, ${idea.title}, ${tx.json(body as never)}, ${status},
              ${answer ?? (status === "working" ? "udelat" : null)}, ${answer || status === "working" ? minutesAgo(300 + n * 30) : null},
              ${idea.result ?? null}, ${status === "done" ? minutesAgo(60 * 24 * 7) : null}, ${n}, ${minutesAgo(60 * 24 * 18)})`;
  }

  // messages (Zprávy): a short conversation, the last Claude message unread
  const msgs: [number, "claude" | "martin", Record<string, unknown>][] = [
    [60 * 26, "claude", { text: L("Dobré ráno. Připomínky oddílům běží dál, dnes odešlo 260 (130 CZ, 130 SK). Slovenské oddíly dojdou v pondělí.",
      "Good morning. Club reminders keep going out: 260 today (130 CZ, 130 SK). The Slovak clubs run out on Monday."), souvisi: "s-pripominky" }],
    [60 * 25, "martin", { text: L("Díky. Pošli mi pak, kolik se jich ozvalo.", "Thanks. Let me know later how many replied.") }],
    [60 * 3, "claude", { text: L("Ozvalo se **14 oddílů**:\n\n- 9 si založilo účet\n- 3 se ptají na akce\n- 2 chtějí odhlásit\n\nTěm dvěma mám odepsat a vyřadit je z dalších připomínek?",
      "**14 clubs** replied:\n\n- 9 created an account\n- 3 are asking about events\n- 2 want to unsubscribe\n\nShall I reply to those two and take them off future reminders?"), odpovedi: L(["Ano", "Ne", "Ukaž mi je"], ["Yes", "No", "Show me"]) }],
  ];
  for (const [ago, who, body] of msgs) {
    await tx`insert into items (project_id, kind, title, body, status, done_at, created_by, created_at)
      values (${vy.id}, 'msg', ${String(body.text).split("\n")[0].slice(0, 120)}, ${tx.json(body as never)}, 'done', ${minutesAgo(ago)}, ${who}, ${minutesAgo(ago)})`;
  }
  await tx`update projects set messages_seen_at = ${minutesAgo(60 * 20)} where id = ${vy.id}`;
  // "Od tvé poslední návštěvy" (024): everything seeded counts as seen — the block shows only what comes after
  await tx`update settings set visit_mark = now() where id = 1`;

  // tokens only for the main development database (e2e seeds its own throw-away database)
  if (new URL(url).pathname === "/kokpit")
    writeFileSync(resolve(import.meta.dirname, "..", ".dev-tokens.json"), JSON.stringify({ vyletnik: tVy, ukazka: tUk }, null, 2), { mode: 0o600 });
});
console.log("seed hotový (tokeny v .dev-tokens.json)");
await sql.end();
