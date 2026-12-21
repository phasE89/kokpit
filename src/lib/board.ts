/**
 * "Čísla · Přehled" — the board a project's session sends whole (PUT /api/v1/board, migration 017) and the Čísla tab
 * draws in Kokpit's own panels: increments, a daily count the session names, visits, coverage hex map, negotiations,
 * growth, top pages. Aggregates only.
 * Validation here is strict (unknown fields refused, sizes capped) — docs/api.md "Čísla · Přehled".
 */
import { bad } from "./errors.ts";
import { t } from "./i18n.ts";

export type BoardRow = { nazev: string; celkem: number; dnes: number; d7: number; d30: number; rozpad?: { kod: string; d30: number }[] };
export type BoardVisitDay = { den: string; lide: number; pocitac: number; zobrazeni?: number };
export type BoardCell = { x: number; y: number; k: number; okres?: string };
/** A count a day under names the session gives (16. 12. 2026): `rady` 1–4 names, the first is the one charted; every
 *  day carries one whole number per name, in that order. Days follow each other with no gap. */
export type BoardDaily = { nazev: string; rady: string[]; dny: { den: string; n: number[] }[] };
export type Board = {
  stav_k: string;
  prirustky?: { radky: BoardRow[] };
  denne?: BoardDaily;
  navstevnost?: { dny: BoardVisitDay[]; aplikace7?: number };
  pokryti?: {
    viewbox: [number, number, number, number];
    obrys: string;
    r: number;
    bunky: BoardCell[];
    zeme: { kod: string; okresy: number; celkem: number }[];
    top: { okres: string; kod: string; tymy: number }[];
    bez_okresu?: number;
  };
  domluvy?: { ceka: number; domluveno: number; odmitnuto: number; stazeno: number; tydny: { od: string; zadosti: number; domluveno: number; ceka: number }[] };
  rust?: { dny: { den: string; tymy: number; treneri: number }[] };
  stranky?: { radky: { nazev: string; lide: number }[]; celkem: number };
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function only(o: Record<string, unknown>, keys: string[], path: string) {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) throw bad("invalid_board", t("{path}: neznámé pole {fields}", { path, fields: extra.join(", ") }));
}
const int = (v: unknown, path: string, min = -1e9, max = 1e9): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < min || v > max) throw bad("invalid_board", t("{path}: celé číslo", { path }));
  return v;
};
const num = (v: unknown, path: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e7) throw bad("invalid_board", t("{path}: číslo", { path }));
  return Math.round(v * 10) / 10;
};
const str = (v: unknown, path: string, max: number): string => {
  if (typeof v !== "string" || !v.trim() || v.length > max || /[\u0000-\u001f]/.test(v)) throw bad("invalid_board", t("{path}: text 1–{max} znaků", { path, max }));
  return v.trim();
};
const day = (v: unknown, path: string) => { if (typeof v !== "string" || !DAY.test(v)) throw bad("invalid_board", t("{path}: den YYYY-MM-DD", { path })); return v; };
/** The day after `d`; "" when `d` is no day of the calendar (2026-02-30). */
const dayAfter = (d: string): string => {
  const ms = Date.parse(`${d}T12:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d ? new Date(ms + 86_400_000).toISOString().slice(0, 10) : "";
};
const list = <T,>(v: unknown, path: string, max: number, f: (x: unknown, p: string) => T): T[] => {
  if (!Array.isArray(v) || v.length > max) throw bad("invalid_board", t("{path}: seznam nejvýš {max}", { path, max }));
  return v.map((x, i) => f(x, `${path}[${i}]`));
};
const obj = (v: unknown, path: string, keys: string[]) => {
  if (!isObj(v)) throw bad("invalid_board", t("{path}: objekt", { path }));
  only(v, keys, path);
  return v;
};

export function validateBoard(raw: unknown, now = Date.now()): Board {
  const o = obj(raw, "board", ["stav_k", "prirustky", "denne", "navstevnost", "pokryti", "domluvy", "rust", "stranky"]);
  const at = typeof o.stav_k === "string" ? Date.parse(o.stav_k) : NaN;
  if (!Number.isFinite(at) || at > now + 5 * 60_000) throw bad("invalid_board", t("stav_k: čas měření ISO 8601"));
  const b: Board = { stav_k: new Date(at).toISOString() };
  if (o.prirustky !== undefined) {
    const p = obj(o.prirustky, "prirustky", ["radky"]);
    b.prirustky = { radky: list(p.radky, "prirustky.radky", 12, (x, q) => {
      const r = obj(x, q, ["nazev", "celkem", "dnes", "d7", "d30", "rozpad"]);
      return { nazev: str(r.nazev, `${q}.nazev`, 40), celkem: int(r.celkem, `${q}.celkem`), dnes: int(r.dnes, `${q}.dnes`), d7: int(r.d7, `${q}.d7`), d30: int(r.d30, `${q}.d30`),
        ...(r.rozpad !== undefined ? { rozpad: list(r.rozpad, `${q}.rozpad`, 6, (y, s) => { const z = obj(y, s, ["kod", "d30"]); return { kod: str(z.kod, `${s}.kod`, 4), d30: int(z.d30, `${s}.d30`) }; }) } : {}) };
    }) };
  }
  if (o.denne !== undefined) {
    const d = obj(o.denne, "denne", ["nazev", "rady", "dny"]);
    const rady = list(d.rady, "denne.rady", 4, (x, q) => str(x, q, 40));
    if (!rady.length) throw bad("invalid_board", t("denne.rady: 1–4 názvy"));
    let expected = "";
    b.denne = { nazev: str(d.nazev, "denne.nazev", 40), rady, dny: list(d.dny, "denne.dny", 60, (x, q) => {
      const z = obj(x, q, ["den", "n"]);
      const den = day(z.den, `${q}.den`), after = dayAfter(den);
      if (!after || (expected && den !== expected)) throw bad("invalid_board", t("{path}: dny jdou po sobě, žádný nechybí", { path: `${q}.den` }));
      expected = after;
      const n = list(z.n, `${q}.n`, 4, (y, r) => int(y, r, 0));
      if (n.length !== rady.length) throw bad("invalid_board", t("{path}: jedno číslo ke každému názvu v rady", { path: `${q}.n` }));
      return { den, n };
    }) };
  }
  if (o.navstevnost !== undefined) {
    const n = obj(o.navstevnost, "navstevnost", ["dny", "aplikace7"]);
    b.navstevnost = { dny: list(n.dny, "navstevnost.dny", 60, (x, q) => {
      const d = obj(x, q, ["den", "lide", "pocitac", "zobrazeni"]);
      return { den: day(d.den, `${q}.den`), lide: int(d.lide, `${q}.lide`, 0), pocitac: int(d.pocitac, `${q}.pocitac`, 0), ...(d.zobrazeni !== undefined ? { zobrazeni: int(d.zobrazeni, `${q}.zobrazeni`, 0) } : {}) };
    }), ...(n.aplikace7 !== undefined ? { aplikace7: int(n.aplikace7, "navstevnost.aplikace7", 0) } : {}) };
  }
  if (o.pokryti !== undefined) {
    const c = obj(o.pokryti, "pokryti", ["viewbox", "obrys", "r", "bunky", "zeme", "top", "bez_okresu"]);
    const vb = list(c.viewbox, "pokryti.viewbox", 4, (x, q) => num(x, q));
    if (vb.length !== 4 || vb[2] <= 0 || vb[3] <= 0) throw bad("invalid_board", t("pokryti.viewbox: [x, y, šířka, výška]"));
    if (typeof c.obrys !== "string" || c.obrys.length > 120_000 || !/^[MLZ0-9 .\-]*$/.test(c.obrys)) throw bad("invalid_board", t("pokryti.obrys: cesta jen z M, L, Z a čísel"));
    b.pokryti = {
      viewbox: vb as [number, number, number, number], obrys: c.obrys, r: num(c.r, "pokryti.r"),
      bunky: list(c.bunky, "pokryti.bunky", 1500, (x, q) => { const z = obj(x, q, ["x", "y", "k", "okres"]); return { x: num(z.x, `${q}.x`), y: num(z.y, `${q}.y`), k: int(z.k, `${q}.k`, 1), ...(z.okres !== undefined ? { okres: str(z.okres, `${q}.okres`, 60) } : {}) }; }),
      zeme: list(c.zeme, "pokryti.zeme", 6, (x, q) => { const z = obj(x, q, ["kod", "okresy", "celkem"]); return { kod: str(z.kod, `${q}.kod`, 4), okresy: int(z.okresy, `${q}.okresy`, 0), celkem: int(z.celkem, `${q}.celkem`, 1) }; }),
      top: list(c.top, "pokryti.top", 10, (x, q) => { const z = obj(x, q, ["okres", "kod", "tymy"]); return { okres: str(z.okres, `${q}.okres`, 60), kod: str(z.kod, `${q}.kod`, 4), tymy: int(z.tymy, `${q}.tymy`, 0) }; }),
      ...(c.bez_okresu !== undefined ? { bez_okresu: int(c.bez_okresu, "pokryti.bez_okresu", 0) } : {}),
    };
  }
  if (o.domluvy !== undefined) {
    const d = obj(o.domluvy, "domluvy", ["ceka", "domluveno", "odmitnuto", "stazeno", "tydny"]);
    b.domluvy = { ceka: int(d.ceka, "domluvy.ceka", 0), domluveno: int(d.domluveno, "domluvy.domluveno", 0), odmitnuto: int(d.odmitnuto, "domluvy.odmitnuto", 0), stazeno: int(d.stazeno, "domluvy.stazeno", 0),
      tydny: list(d.tydny, "domluvy.tydny", 16, (x, q) => { const w = obj(x, q, ["od", "zadosti", "domluveno", "ceka"]); return { od: day(w.od, `${q}.od`), zadosti: int(w.zadosti, `${q}.zadosti`, 0), domluveno: int(w.domluveno, `${q}.domluveno`, 0), ceka: int(w.ceka, `${q}.ceka`, 0) }; }) };
  }
  if (o.rust !== undefined) {
    const r = obj(o.rust, "rust", ["dny"]);
    b.rust = { dny: list(r.dny, "rust.dny", 120, (x, q) => { const d = obj(x, q, ["den", "tymy", "treneri"]); return { den: day(d.den, `${q}.den`), tymy: int(d.tymy, `${q}.tymy`, 0), treneri: int(d.treneri, `${q}.treneri`, 0) }; }) };
  }
  if (o.stranky !== undefined) {
    const s = obj(o.stranky, "stranky", ["radky", "celkem"]);
    b.stranky = { radky: list(s.radky, "stranky.radky", 12, (x, q) => { const z = obj(x, q, ["nazev", "lide"]); return { nazev: str(z.nazev, `${q}.nazev`, 40), lide: int(z.lide, `${q}.lide`, 0) }; }), celkem: int(s.celkem, "stranky.celkem", 0) };
  }
  if (JSON.stringify(b).length > 250_000) throw bad("invalid_board", t("board je větší než 250 kB"));
  return b;
}

/**
 * What the "denne" panel draws. `days`: the last 30 days of the first series, each with the same day a week earlier
 * (`prev`, null where the board does not reach that far back). `rady`: every series as the sum of the last 7 days and
 * of the 7 before (`pred`, null with fewer than 14 days — no arrow is drawn then).
 */
export function dailyView(d: BoardDaily): { days: { den: string; n: number; prev: number | null }[]; rady: { nazev: string; d7: number; pred: number | null }[] } {
  const all = d.dny, L = all.length, from = Math.max(0, L - 30);
  const sum = (k: number, a: number, z: number) => all.slice(Math.max(0, a), z).reduce((s, x) => s + x.n[k], 0);
  return {
    days: all.slice(from).map((x, i) => ({ den: x.den, n: x.n[0], prev: from + i >= 7 ? all[from + i - 7].n[0] : null })),
    rady: d.rady.map((nazev, k) => ({ nazev, d7: sum(k, L - 7, L), pred: L >= 14 ? sum(k, L - 14, L - 7) : null })),
  };
}

/**
 * "Rozbor dne" (21. 12. 2026, the owner to the social-media session: "klidně ve stránce Čísla dělej i nějaký zajímavý
 * analýzy jednou denně"): a short written analysis a day on top of the Čísla tab — a headline, 1–6 points, one
 * recommendation, up to 6 figures. One per day per project (PUT /api/v1/rozbor, migration 037; the same day again
 * replaces it), the last 14 are shown. Text, so the same rule as the board: never names of people or contacts.
 */
export type Analysis = { den: string; nadpis: string; body: string[]; doporuceni?: string; cisla?: { label: string; value: string; note?: string }[] };
export const ANALYSES_SHOWN = 14;

export function validateAnalysis(raw: unknown, now = Date.now()): Analysis {
  const o = obj(raw, "rozbor", ["den", "nadpis", "body", "doporuceni", "cisla"]);
  const den = day(o.den, "den");
  if (!dayAfter(den)) throw bad("invalid_board", t("{path}: den YYYY-MM-DD", { path: "den" }));
  // a day of the future: at most tomorrow (another time zone), never later
  if (den > new Date(now + 36 * 3600_000).toISOString().slice(0, 10)) throw bad("invalid_board", t("den: nejvýš zítřek"));
  const body = list(o.body ?? [], "body", 6, (x, q) => str(x, q, 400));
  const a: Analysis = { den, nadpis: str(o.nadpis, "nadpis", 160), body };
  if (o.doporuceni !== undefined) a.doporuceni = str(o.doporuceni, "doporuceni", 400);
  if (o.cisla !== undefined) a.cisla = list(o.cisla, "cisla", 6, (x, q) => {
    const c = obj(x, q, ["label", "value", "note"]);
    return { label: str(c.label, `${q}.label`, 40), value: str(c.value, `${q}.value`, 24), ...(c.note !== undefined ? { note: str(c.note, `${q}.note`, 60) } : {}) };
  });
  return a;
}
