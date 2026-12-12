/**
 * "Čísla · Přehled" — the board a project's session sends whole (PUT /api/v1/board, migration 017) and the Čísla tab
 * draws in Kokpit's own panels: increments, visits, coverage hex map, negotiations, growth, top pages. Aggregates only.
 * Validation here is strict (unknown fields refused, sizes capped) — docs/api.md "Čísla · Přehled".
 */
import { bad } from "./errors.ts";
import { t } from "./i18n.ts";

export type BoardRow = { nazev: string; celkem: number; dnes: number; d7: number; d30: number; rozpad?: { kod: string; d30: number }[] };
export type BoardVisitDay = { den: string; lide: number; pocitac: number; zobrazeni?: number };
export type BoardCell = { x: number; y: number; k: number; okres?: string };
export type Board = {
  stav_k: string;
  prirustky?: { radky: BoardRow[] };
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
  const o = obj(raw, "board", ["stav_k", "prirustky", "navstevnost", "pokryti", "domluvy", "rust", "stranky"]);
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
