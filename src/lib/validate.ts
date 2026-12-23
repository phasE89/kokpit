/**
 * Validation of what sessions send through the API (`PUT /items`, `/set`, `/log`, `PUT /metrics`) and what Martin
 * types (todos, projects). Pure; unit tests in test/unit/validate.test.ts. Messages are Czech, each error carries the
 * field path so a session can fix its JSON.
 */
import { parseEffort, parseModel, type EffortId, type ModelId } from "./msgsettings.ts";
import { cleanLine, cleanText } from "./text.ts";
import { t } from "./i18n.ts";
import { agentVars, type AgentVars } from "./agent.ts";
import { safeColor, safeHref, safeHttps, safeImageSrc, IMAGE_MAX_COUNT } from "./safe.ts";
import { isDay, dayDiff } from "./time.ts";
import { MSG_ID_RE } from "./msgreply.ts";
import { KINDS, OPTION_ID, OTHER, type Area, type ItemKind, type ItemStatus, type Owner } from "./model.ts";

export type FieldError = { path: string; message: string };

export const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
export const AREA_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/;
export const METRIC_KEY_RE = /^[a-z0-9][a-z0-9_.-]{0,59}$/;
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Fields of an item a session may send. `undefined` = not sent (keep on update). */
export type ItemInput = {
  key: string;
  kind?: ItemKind;
  title?: string;
  owner?: Owner | null;
  area?: string | null;
  grp?: string | null;
  body?: Record<string, unknown>;
  status?: ItemStatus;
  priority?: number;
  due?: string | null;
  sort?: number;
  result?: string | null;
};

const BODY_FIELDS: Record<ItemKind, string[]> = {
  decision: ["druh", "co", "navrh", "proc", "dopad", "text", "obrazky", "options", "mail"],
  plan: ["stav", "milnik", "milnik_datum", "hotovo", "poznamka", "detail"],
  event: ["poznamka", "co", "proc", "kroky", "odkaz", "cas", "souvisi", "detail"],
  todo: ["poznamka", "co", "proc", "kroky", "odkaz", "cas", "souvisi", "detail"],
  tile: ["value", "tone", "note", "href", "detail"],
  log: [],
  idea: ["skore", "pracnost", "prinos", "oddily", "cisla", "metrika", "obrazky", "stav_poznamka", "souvisi", "volby", "stitek"],
  msg: [],
  ticket: ["jira", "stav", "priorita", "odkaz", "poznamka", "pr", "zmeneno"],
  post: ["stav", "sit", "autor", "text", "video", "obrazky", "cas", "odkaz", "schvaleni", "cisla", "zmereno", "poznamka"],
  thread: ["stav", "sit", "zpravy", "odkaz", "poznamka"],
  group: ["odkaz", "zeme", "clenu", "prispevky", "poznamka"],
  comment: ["kdy", "odkaz", "text", "reakce", "odpovedi", "odpoved", "sit", "poznamka"],
  lead: ["stav", "u_nas", "kdy", "skupina", "text", "odkaz", "poznamka"],
};

/** The social desk (migration 039): states of a conversation, of a post in a group and of a lead. */
export const THREAD_STAV = ["ceka", "odpovezeno", "uzavreno"] as const;
export type ThreadStav = (typeof THREAD_STAV)[number];
export const GROUP_POST_STAV = ["plan", "vyslo", "smazano"] as const;
export type GroupPostStav = (typeof GROUP_POST_STAV)[number];
export const LEAD_STAV = ["nove", "predano", "vyrizeno"] as const;
export type LeadStav = (typeof LEAD_STAV)[number];
export const THREAD_MSGS_MAX = 80;
export const GROUP_POSTS_MAX = 80;

/** A post for a social network (the Příspěvky tab): its state — a draft, waiting for the owner's approval, scheduled,
 *  published. */
export const POST_STAV = ["navrh", "ceka", "naplanovano", "zverejneno"] as const;
export type PostStav = (typeof POST_STAV)[number];

/** Jira ticket: state groups of the Jira tab in this order, and the words shown. */
export const TICKET_STAV = ["rozdelane", "review", "moje", "volne"] as const;
export type TicketStav = (typeof TICKET_STAV)[number];
export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-[1-9]\d{0,8}$/;

function text(errs: FieldError[], path: string, v: unknown, max: number, multi = false): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") { errs.push({ path, message: t("musí být text") }); return undefined; }
  const s = multi ? cleanText(v) : cleanLine(v);
  if (s.length > max) errs.push({ path, message: t("nejvýš {max} znaků", { max }) });
  return s || undefined;
}

const TONES = ["ok", "warn", "bad", "info"];
const cell = (v: unknown) => typeof v === "number" ? Number.isFinite(v) : typeof v === "string";

/**
 * `body.detail` — structured content of the detail panel (tile, event, todo, plan): `souhrn` (≤ 6 big numbers),
 * `serie` (≤ 3 series of daily values, `plan: true` = planned), `radky` (table ≤ 60 rows × 6 columns), `text`, `odkaz`.
 * At most 40 kB. Not part of the first load.
 */
export function validateDetail(v: unknown, errs: FieldError[], p: string): Record<string, unknown> | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isObj(v)) { errs.push({ path: p, message: t("musí být objekt {souhrn?, serie?, pasma?, radky?, text?, odkaz?}") }); return undefined; }
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v)) if (!["souhrn", "serie", "pasma", "radky", "text", "odkaz", "rozesilky"].includes(k)) errs.push({ path: `${p}.${k}`, message: t("neznámé pole (souhrn, serie, pasma, radky, text, odkaz, rozesilky)") });
  // mass mails per day and batch for the Termíny calendar: {den, pocet, text: "132 připomínek oddílům (CZ)", nazev?, plan?}
  if (v.rozesilky !== undefined) {
    if (!Array.isArray(v.rozesilky) || v.rozesilky.length > 400) errs.push({ path: `${p}.rozesilky`, message: t("seznam nejvýš 400 × {den, pocet, text, nazev?, plan?}") });
    else out.rozesilky = v.rozesilky.map((b, j) => {
      const q = `${p}.rozesilky[${j}]`;
      if (!isObj(b) || !isDay(b.den) || typeof b.pocet !== "number" || !Number.isInteger(b.pocet) || b.pocet < 0 || b.pocet > 1_000_000
          || (b.plan !== undefined && typeof b.plan !== "boolean")) {
        errs.push({ path: q, message: t("{den: YYYY-MM-DD, pocet: celé číslo, text: ≤ 60 znaků, nazev?: ≤ 40, plan?: true}") });
        return null;
      }
      const txt = text(errs, `${q}.text`, b.text, 60);
      if (!txt) { errs.push({ path: `${q}.text`, message: t("chybí") }); return null; }
      const nazev = b.nazev === undefined || b.nazev === null ? null : text(errs, `${q}.nazev`, b.nazev, 40);
      return { den: b.den, pocet: b.pocet, text: txt, ...(nazev ? { nazev } : {}), ...(b.plan ? { plan: true } : {}) };
    }).filter(Boolean);
  }
  if (v.pasma !== undefined && v.pasma !== null) {
    const m = v.pasma;
    const int = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;
    if (!isObj(m) || !int(m.okno_dni, 7, 371) || (m.min !== undefined && !int(m.min, 1, 52)) || (m.max !== undefined && !int(m.max, 0, 50))
        || Object.keys(m).some((k) => !["min", "max", "okno_dni", "label"].includes(k))) {
      errs.push({ path: `${p}.pasma`, message: t("{okno_dni: 7–371, label, min?: týdny bez události 1–52, max?: události za týden 0–50}") });
    } else {
      const label = text(errs, `${p}.pasma.label`, m.label, 80);
      if (!label) errs.push({ path: `${p}.pasma.label`, message: t("chybí") });
      out.pasma = { okno_dni: m.okno_dni, label, ...(m.min !== undefined ? { min: m.min } : {}), ...(m.max !== undefined ? { max: m.max } : {}) };
    }
  }
  if (v.souhrn !== undefined) {
    if (!Array.isArray(v.souhrn) || v.souhrn.length > 6) errs.push({ path: `${p}.souhrn`, message: t("seznam nejvýš 6 čísel {label, value, note?, tone?}") });
    else out.souhrn = v.souhrn.map((s, i) => {
      const q = `${p}.souhrn[${i}]`;
      if (!isObj(s)) { errs.push({ path: q, message: t("objekt {label, value}") }); return null; }
      const label = text(errs, `${q}.label`, s.label, 40);
      if (!label) errs.push({ path: `${q}.label`, message: t("chybí") });
      if (!cell(s.value) || String(s.value).length > 24) errs.push({ path: `${q}.value`, message: t("číslo nebo krátký text") });
      if (s.tone !== undefined && !TONES.includes(String(s.tone))) errs.push({ path: `${q}.tone`, message: "ok | warn | bad | info" });
      return { label, value: typeof s.value === "string" ? cleanLine(s.value) : s.value, ...(s.note ? { note: text(errs, `${q}.note`, s.note, 80) } : {}), ...(s.tone ? { tone: s.tone } : {}) };
    }).filter(Boolean);
  }
  if (v.serie !== undefined) {
    if (!Array.isArray(v.serie) || v.serie.length > 3) errs.push({ path: `${p}.serie`, message: t("nejvýš 3 řady {label, unit?, body: [{den, value, plan?}]}") });
    else out.serie = v.serie.map((s, i) => {
      const q = `${p}.serie[${i}]`;
      if (!isObj(s) || !Array.isArray(s.body) || s.body.length > 120) { errs.push({ path: q, message: t("řada {label, body: [...]} s nejvýš 120 dny") }); return null; }
      const label = text(errs, `${q}.label`, s.label, 30);
      if (!label) errs.push({ path: `${q}.label`, message: t("chybí") });
      const body = s.body.map((b, j) => {
        if (!isObj(b) || !isDay(b.den) || typeof b.value !== "number" || !Number.isFinite(b.value) || (b.plan !== undefined && typeof b.plan !== "boolean")) {
          errs.push({ path: `${q}.body[${j}]`, message: t("{den: YYYY-MM-DD, value: číslo, plan?: true, popis?: ≤ 40 znaků}") });
          return null;
        }
        const popis = b.popis === undefined || b.popis === null ? null : text(errs, `${q}.body[${j}].popis`, b.popis, 40);
        return { den: b.den, value: b.value, ...(b.plan ? { plan: true } : {}), ...(popis ? { popis } : {}) };
      }).filter(Boolean);
      return { label, ...(s.unit ? { unit: text(errs, `${q}.unit`, s.unit, 12) } : {}), body };
    }).filter(Boolean);
  }
  if (v.radky !== undefined) {
    const r = v.radky;
    if (!isObj(r) || !Array.isArray(r.sloupce) || !Array.isArray(r.radky) || r.sloupce.length < 1 || r.sloupce.length > 6 || r.radky.length > 60
        || !r.radky.every((row) => Array.isArray(row) && row.length === (r.sloupce as unknown[]).length && row.every(cell))) {
      errs.push({ path: `${p}.radky`, message: t("tabulka {sloupce: [≤ 6 názvů], radky: [[…], …] ≤ 60 řádků, stejně buněk jako sloupců}") });
    } else {
      out.radky = {
        sloupce: r.sloupce.map((c, i) => text(errs, `${p}.radky.sloupce[${i}]`, c, 30) ?? ""),
        radky: r.radky.map((row) => (row as unknown[]).map((c) => (typeof c === "string" ? cleanLine(c).slice(0, 60) : c))),
      };
    }
  }
  if (v.text !== undefined) { const txt = text(errs, `${p}.text`, v.text, 2000, true); if (txt) out.text = txt; }
  if (v.odkaz !== undefined) {
    const href = isObj(v.odkaz) ? safeHref(v.odkaz.href) : null;
    if (!href) errs.push({ path: `${p}.odkaz.href`, message: t("jen https://… nebo vlastní cesta /…") });
    else out.odkaz = { label: (isObj(v.odkaz) && text(errs, `${p}.odkaz.label`, v.odkaz.label, 80)) || href, href };
  }
  if (JSON.stringify(out).length > 40_000) errs.push({ path: p, message: t("detail je větší než 40 kB") });
  return out;
}

/** Body by kind: unknown fields refused (a typo like „dopat“ would silently vanish otherwise). */
export function validateBody(kind: ItemKind, body: unknown, errs: FieldError[], p = "body"): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (!isObj(body)) { errs.push({ path: p, message: t("musí být objekt") }); return {}; }
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(body)) {
    if (!BODY_FIELDS[kind].includes(k)) errs.push({ path: `${p}.${k}`, message: t("u druhu {kind} není (povolené: {allowed})", { kind, allowed: BODY_FIELDS[kind].join(", ") || t("pole::nic") }) });
  }
  const put = (k: string, v: unknown) => { if (v !== undefined) out[k] = v; };
  // the social desk's fields (039)
  const oneOf = (k: string, values: readonly string[]) => {
    if (!values.includes(body[k] as string)) errs.push({ path: `${p}.${k}`, message: t("jeden z: {values}", { values: values.join(", ") }) });
    else out[k] = body[k];
  };
  const link = (k: string) => {
    if (body[k] === undefined || body[k] === null) return;
    const h = safeHttps(body[k]);
    if (!h) errs.push({ path: `${p}.${k}`, message: t("jen https://… (nejvýš 500 znaků)") });
    else out[k] = h;
  };
  const count = (k: string, max: number) => {
    if (body[k] === undefined || body[k] === null) return;
    if (typeof body[k] !== "number" || !Number.isInteger(body[k]) || (body[k] as number) < 0 || (body[k] as number) > max) errs.push({ path: `${p}.${k}`, message: t("celé číslo ≥ 0") });
    else out[k] = body[k];
  };
  /** A moment: "YYYY-MM-DD" or with a time and zone; stored as sent. */
  const moment = (v: unknown, path: string, required: boolean): string | undefined => {
    if (v === undefined || v === null) { if (required) errs.push({ path, message: t("chybí (datum YYYY-MM-DD, může být i s časem)") }); return undefined; }
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(v) || !Number.isFinite(Date.parse(v.slice(0, 10)))) {
      errs.push({ path, message: t("datum YYYY-MM-DD (může být i s časem)") }); return undefined;
    }
    return v;
  };
  if (body.detail !== undefined && BODY_FIELDS[kind].includes("detail")) put("detail", validateDetail(body.detail, errs, `${p}.detail`));
  switch (kind) {
    case "decision": {
      put("druh", text(errs, `${p}.druh`, body.druh, 40));
      put("co", text(errs, `${p}.co`, body.co, 6000, true));
      put("navrh", text(errs, `${p}.navrh`, body.navrh, 6000, true));
      put("proc", text(errs, `${p}.proc`, body.proc, 6000, true));
      put("dopad", text(errs, `${p}.dopad`, body.dopad, 300));
      put("text", text(errs, `${p}.text`, body.text, 20000, true));
      if (body.mail !== undefined && body.mail !== null) put("mail", validateMail(body.mail, errs, `${p}.mail`));
      if (body.obrazky !== undefined) {
        if (!Array.isArray(body.obrazky)) errs.push({ path: `${p}.obrazky`, message: t("musí být seznam") });
        else {
          if (body.obrazky.length > IMAGE_MAX_COUNT) errs.push({ path: `${p}.obrazky`, message: t("nejvýš {n} obrázky", { n: IMAGE_MAX_COUNT }) });
          out.obrazky = validateImages(body.obrazky.slice(0, IMAGE_MAX_COUNT), errs, `${p}.obrazky`);
        }
      }
      if (body.options !== undefined) {
        if (!Array.isArray(body.options)) errs.push({ path: `${p}.options`, message: t("musí být seznam") });
        else {
          if (body.options.length > 8) errs.push({ path: `${p}.options`, message: t("nejvýš 8 voleb") });
          const ids = new Set<string>();
          out.options = body.options.map((o, i) => {
            const q = `${p}.options[${i}]`;
            if (!isObj(o)) { errs.push({ path: q, message: t("musí být objekt {id, label, tone}") }); return null; }
            const id = o.id;
            if (typeof id !== "string" || !OPTION_ID.test(id)) errs.push({ path: `${q}.id`, message: t("krátký řetězec (1–40 znaků: písmena, číslice, - _ . :), bez mezer na kraji") });
            else if (id === OTHER) errs.push({ path: `${q}.id`, message: t("„other“ je vyhrazené pro „Napsat jinak…“") });
            else if (ids.has(id)) errs.push({ path: `${q}.id`, message: t("opakuje se") });
            else ids.add(id);
            const label = text(errs, `${q}.label`, o.label, 120);
            if (!label) errs.push({ path: `${q}.label`, message: t("chybí") });
            if (o.tone !== undefined && o.tone !== "primary" && o.tone !== "neutral" && o.tone !== "danger")
              errs.push({ path: `${q}.tone`, message: "primary | neutral | danger" });
            return { id, label, ...(o.tone ? { tone: o.tone } : {}) };
          }).filter(Boolean);
        }
      }
      break;
    }
    case "plan": {
      put("stav", text(errs, `${p}.stav`, body.stav, 120));
      put("milnik", text(errs, `${p}.milnik`, body.milnik, 300));
      if (body.milnik_datum !== undefined && body.milnik_datum !== null) {
        if (!isDay(body.milnik_datum)) errs.push({ path: `${p}.milnik_datum`, message: t("datum YYYY-MM-DD") });
        else out.milnik_datum = body.milnik_datum;
      }
      if (body.hotovo !== undefined) {
        if (!Array.isArray(body.hotovo) || body.hotovo.length > 60) errs.push({ path: `${p}.hotovo`, message: t("seznam textů, nejvýš 60") });
        else out.hotovo = body.hotovo.map((h, i) => text(errs, `${p}.hotovo[${i}]`, h, 300)).filter(Boolean);
      }
      put("poznamka", text(errs, `${p}.poznamka`, body.poznamka, 4000, true));
      break;
    }
    case "event":
    case "todo": {
      put("poznamka", text(errs, `${p}.poznamka`, body.poznamka, 4000, true));
      put("co", text(errs, `${p}.co`, body.co, 4000, true));
      put("proc", text(errs, `${p}.proc`, body.proc, 4000, true));
      if (body.kroky !== undefined && body.kroky !== null) {
        if (!Array.isArray(body.kroky) || body.kroky.length > 20) errs.push({ path: `${p}.kroky`, message: t("seznam krátkých kroků, nejvýš 20") });
        else out.kroky = body.kroky.map((k, i) => text(errs, `${p}.kroky[${i}]`, k, 300)).filter(Boolean);
      }
      if (body.odkaz !== undefined && body.odkaz !== null) {
        const o = body.odkaz;
        const href = isObj(o) ? safeHref(o.href) : null;
        if (!href) errs.push({ path: `${p}.odkaz.href`, message: t("odkaz {label, href}: href jen https://… nebo vlastní cesta /…") });
        else out.odkaz = { label: (isObj(o) && text(errs, `${p}.odkaz.label`, o.label, 80)) || href, href };
      }
      if (body.cas !== undefined && body.cas !== null) {
        if (typeof body.cas !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.cas)) errs.push({ path: `${p}.cas`, message: t("čas HH:MM (např. 08:32)") });
        else out.cas = body.cas;
      }
      if (body.souvisi !== undefined && body.souvisi !== null) {
        if (typeof body.souvisi !== "string" || !KEY_RE.test(body.souvisi)) errs.push({ path: `${p}.souvisi`, message: t("klíč jiné položky v projektu") });
        else out.souvisi = body.souvisi;
      }
      break;
    }
    case "tile": {
      if (typeof body.value === "number" && Number.isFinite(body.value)) out.value = body.value;
      else put("value", text(errs, `${p}.value`, body.value, 80));
      if (body.tone !== undefined && body.tone !== null) {
        if (!["ok", "warn", "bad", "info"].includes(String(body.tone))) errs.push({ path: `${p}.tone`, message: "ok | warn | bad | info" });
        else out.tone = body.tone;
      }
      put("note", text(errs, `${p}.note`, body.note, 500, true));
      if (body.href !== undefined && body.href !== null) {
        const h = safeHref(body.href);
        if (!h) errs.push({ path: `${p}.href`, message: t("jen https://… nebo vlastní cesta /…") });
        else out.href = h;
      }
      break;
    }
    case "log":
      break;
    case "ticket": {
      if (typeof body.jira !== "string" || !JIRA_KEY_RE.test(body.jira)) errs.push({ path: `${p}.jira`, message: t("klíč ticketu z Jiry, např. WEB-1234") });
      else out.jira = body.jira;
      if (!TICKET_STAV.includes(body.stav as TicketStav)) errs.push({ path: `${p}.stav`, message: t("jeden z: {values}", { values: TICKET_STAV.join(", ") }) });
      else out.stav = body.stav;
      put("priorita", text(errs, `${p}.priorita`, body.priorita, 30));
      for (const k of ["odkaz", "pr"] as const) {
        if (body[k] === undefined || body[k] === null) continue;
        const h = safeHttps(body[k]);
        if (!h) errs.push({ path: `${p}.${k}`, message: t("jen https://… (nejvýš 500 znaků)") });
        else out[k] = h;
      }
      put("poznamka", text(errs, `${p}.poznamka`, body.poznamka, 4000, true));
      if (body.zmeneno !== undefined && body.zmeneno !== null) {
        const z = body.zmeneno;
        if (typeof z !== "string" || !/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(z) || !Number.isFinite(Date.parse(z.slice(0, 10))))
          errs.push({ path: `${p}.zmeneno`, message: t("datum YYYY-MM-DD (může být i s časem)") });
        else out.zmeneno = z;
      }
      break;
    }
    case "post": {
      if (!POST_STAV.includes(body.stav as PostStav)) errs.push({ path: `${p}.stav`, message: t("jeden z: {values}", { values: POST_STAV.join(", ") }) });
      else out.stav = body.stav;
      put("sit", text(errs, `${p}.sit`, body.sit, 30));
      put("autor", text(errs, `${p}.autor`, body.autor, 60));
      put("text", text(errs, `${p}.text`, body.text, 5000, true));
      if (body.video !== undefined && body.video !== null) {
        const h = safeHttps(body.video);
        if (!h) errs.push({ path: `${p}.video`, message: t("jen https://… (nejvýš 500 znaků)") });
        else out.video = h;
      }
      if (body.obrazky !== undefined) {
        if (!Array.isArray(body.obrazky) || body.obrazky.length > 6) errs.push({ path: `${p}.obrazky`, message: t("nejvýš 6 obrázků {popis, asset}") });
        else out.obrazky = validateImages(body.obrazky, errs, `${p}.obrazky`, true);
      }
      if (body.cas !== undefined && body.cas !== null) {
        if (typeof body.cas !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.cas)) errs.push({ path: `${p}.cas`, message: t("čas HH:MM (např. 08:32)") });
        else out.cas = body.cas;
      }
      if (body.odkaz !== undefined && body.odkaz !== null) {
        const h = safeHttps(body.odkaz);
        if (!h) errs.push({ path: `${p}.odkaz`, message: t("jen https://… (nejvýš 500 znaků)") });
        else out.odkaz = h;
      }
      if (body.schvaleni !== undefined && body.schvaleni !== null) {
        if (typeof body.schvaleni !== "string" || !KEY_RE.test(body.schvaleni)) errs.push({ path: `${p}.schvaleni`, message: t("klíč rozhodnutí, kterým majitel příspěvek schvaluje") });
        else out.schvaleni = body.schvaleni;
      }
      if (body.cisla !== undefined && body.cisla !== null) out.cisla = smallNumbers(body.cisla, errs, `${p}.cisla`, 6);
      if (body.zmereno !== undefined && body.zmereno !== null) {
        const z = body.zmereno;
        if (typeof z !== "string" || !/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(z) || !Number.isFinite(Date.parse(z.slice(0, 10))))
          errs.push({ path: `${p}.zmereno`, message: t("datum YYYY-MM-DD (může být i s časem)") });
        else out.zmereno = z;
      }
      put("poznamka", text(errs, `${p}.poznamka`, body.poznamka, 1000, true));
      break;
    }
    case "thread": {
      oneOf("stav", THREAD_STAV);
      put("sit", text(errs, `${p}.sit`, body.sit, 30));
      link("odkaz");
      if (!Array.isArray(body.zpravy) || body.zpravy.length > THREAD_MSGS_MAX) errs.push({ path: `${p}.zpravy`, message: t("nejvýš {max} zpráv {kdo: oni | my, kdy, text}", { max: THREAD_MSGS_MAX }) });
      else out.zpravy = body.zpravy.map((m, i) => {
        const q = `${p}.zpravy[${i}]`;
        if (!isObj(m) || (m.kdo !== "oni" && m.kdo !== "my")) { errs.push({ path: q, message: t("{kdo: oni | my, kdy, text}") }); return null; }
        const txt = text(errs, `${q}.text`, m.text, 4000, true);
        if (!txt) errs.push({ path: `${q}.text`, message: t("chybí") });
        return { kdo: m.kdo, kdy: moment(m.kdy, `${q}.kdy`, true), text: txt };
      }).filter(Boolean);
      put("poznamka", text(errs, `${p}.poznamka`, body.poznamka, 1000, true));
      break;
    }
    case "group": {
      link("odkaz");
      if (body.zeme !== undefined && body.zeme !== null) {
        if (typeof body.zeme !== "string" || !/^[A-Za-z]{2}$/.test(body.zeme)) errs.push({ path: `${p}.zeme`, message: t("kód země, dvě písmena (cz, sk, at)") });
        else out.zeme = body.zeme.toLowerCase();
      }
      count("clenu", 100_000_000);
      if (body.prispevky !== undefined) {
        if (!Array.isArray(body.prispevky) || body.prispevky.length > GROUP_POSTS_MAX) errs.push({ path: `${p}.prispevky`, message: t("nejvýš {max} příspěvků {kdy, text, stav, odkaz?, reakce?, komentare?}", { max: GROUP_POSTS_MAX }) });
        else out.prispevky = body.prispevky.map((m, i) => {
          const q = `${p}.prispevky[${i}]`;
          if (!isObj(m) || !GROUP_POST_STAV.includes(m.stav as GroupPostStav)) { errs.push({ path: q, message: t("{kdy, text, stav: plan | vyslo | smazano, odkaz?, reakce?, komentare?, poznamka?}") }); return null; }
          const txt = text(errs, `${q}.text`, m.text, 3000, true);
          if (!txt) errs.push({ path: `${q}.text`, message: t("chybí") });
          const o: Record<string, unknown> = { kdy: moment(m.kdy, `${q}.kdy`, true), text: txt, stav: m.stav };
          if (m.odkaz !== undefined && m.odkaz !== null) { const h = safeHttps(m.odkaz); if (!h) errs.push({ path: `${q}.odkaz`, message: t("jen https://… (nejvýš 500 znaků)") }); else o.odkaz = h; }
          for (const k of ["reakce", "komentare"] as const) if (m[k] !== undefined && m[k] !== null) {
            if (typeof m[k] !== "number" || !Number.isInteger(m[k]) || (m[k] as number) < 0 || (m[k] as number) > 100_000_000) errs.push({ path: `${q}.${k}`, message: t("celé číslo ≥ 0") });
            else o[k] = m[k];
          }
          const note = text(errs, `${q}.poznamka`, m.poznamka, 300);
          if (note) o.poznamka = note;
          return o;
        }).filter(Boolean);
      }
      put("poznamka", text(errs, `${p}.poznamka`, body.poznamka, 1000, true));
      break;
    }
    case "comment": {
      out.kdy = moment(body.kdy, `${p}.kdy`, true);
      link("odkaz");
      const txt = text(errs, `${p}.text`, body.text, 4000, true);
      if (!txt) errs.push({ path: `${p}.text`, message: t("chybí") });
      else out.text = txt;
      count("reakce", 100_000_000);
      count("odpovedi", 100_000);
      put("odpoved", text(errs, `${p}.odpoved`, body.odpoved, 2000, true));
      put("sit", text(errs, `${p}.sit`, body.sit, 30));
      put("poznamka", text(errs, `${p}.poznamka`, body.poznamka, 1000, true));
      break;
    }
    case "lead": {
      oneOf("stav", LEAD_STAV);
      if (body.u_nas !== undefined && body.u_nas !== null) {
        if (typeof body.u_nas !== "boolean") errs.push({ path: `${p}.u_nas`, message: "true | false" });
        else out.u_nas = body.u_nas;
      }
      out.kdy = moment(body.kdy, `${p}.kdy`, true);
      put("skupina", text(errs, `${p}.skupina`, body.skupina, 120));
      put("text", text(errs, `${p}.text`, body.text, 3000, true));
      link("odkaz");
      put("poznamka", text(errs, `${p}.poznamka`, body.poznamka, 1000, true));
      break;
    }
    case "idea": {
      if (body.skore !== undefined && body.skore !== null) {
        if (typeof body.skore !== "number" || !Number.isInteger(body.skore) || body.skore < 1 || body.skore > 10) errs.push({ path: `${p}.skore`, message: t("celé číslo 1–10") });
        else out.skore = body.skore;
      }
      put("pracnost", text(errs, `${p}.pracnost`, body.pracnost, 12));
      put("prinos", text(errs, `${p}.prinos`, body.prinos, 300));
      if (body.oddily !== undefined) {
        if (!Array.isArray(body.oddily) || body.oddily.length > 12) errs.push({ path: `${p}.oddily`, message: t("seznam nejvýš 12 oddílů {nadpis, text}") });
        else out.oddily = body.oddily.map((o, i) => {
          if (!isObj(o)) { errs.push({ path: `${p}.oddily[${i}]`, message: t("objekt {nadpis, text}") }); return null; }
          const nadpis = text(errs, `${p}.oddily[${i}].nadpis`, o.nadpis, 80);
          const txt = text(errs, `${p}.oddily[${i}].text`, o.text, 6000, true);
          if (!nadpis || !txt) errs.push({ path: `${p}.oddily[${i}]`, message: t("nadpis i text jsou povinné") });
          return { nadpis, text: txt };
        }).filter(Boolean);
      }
      if (body.cisla !== undefined) out.cisla = smallNumbers(body.cisla, errs, `${p}.cisla`, 8);
      if (body.metrika !== undefined && body.metrika !== null) {
        const m = body.metrika;
        if (!isObj(m) || !cell(m.ted) || !cell(m.cil)) errs.push({ path: `${p}.metrika`, message: "{label, ted, cil}" });
        else {
          const label = text(errs, `${p}.metrika.label`, m.label, 120);
          if (!label) errs.push({ path: `${p}.metrika.label`, message: t("chybí") });
          out.metrika = { label, ted: typeof m.ted === "string" ? cleanLine(m.ted).slice(0, 24) : m.ted, cil: typeof m.cil === "string" ? cleanLine(m.cil).slice(0, 24) : m.cil };
        }
      }
      if (body.obrazky !== undefined) {
        if (!Array.isArray(body.obrazky) || body.obrazky.length > 6) errs.push({ path: `${p}.obrazky`, message: t("nejvýš 6 obrázků {popis, asset}") });
        else out.obrazky = validateImages(body.obrazky, errs, `${p}.obrazky`, true);
      }
      put("stav_poznamka", text(errs, `${p}.stav_poznamka`, body.stav_poznamka, 1000, true));
      if (body.volby !== undefined && body.volby !== null) {
        if (!isObj(body.volby)) errs.push({ path: `${p}.volby`, message: t("objekt {udelat?, pozdeji?, nedelat?}") });
        else {
          const v: Record<string, string> = {};
          for (const [k, val] of Object.entries(body.volby)) {
            if (!["udelat", "pozdeji", "nedelat"].includes(k)) { errs.push({ path: `${p}.volby.${k}`, message: t("jen udelat, pozdeji, nedelat") }); continue; }
            if (typeof val === "string" && !cleanLine(val)) { errs.push({ path: `${p}.volby.${k}`, message: t("1–24 znaků") }); continue; }
            const txt = text(errs, `${p}.volby.${k}`, val, 24);
            if (txt) v[k] = txt;
          }
          out.volby = v;
        }
      }
      if (body.stitek !== undefined && body.stitek !== null) {
        if (typeof body.stitek === "string" && !cleanLine(body.stitek)) errs.push({ path: `${p}.stitek`, message: t("1–24 znaků") });
        else put("stitek", text(errs, `${p}.stitek`, body.stitek, 24));
      }
      if (body.souvisi !== undefined && body.souvisi !== null) {
        if (typeof body.souvisi !== "string" || !KEY_RE.test(body.souvisi)) errs.push({ path: `${p}.souvisi`, message: t("klíč jiné položky v projektu") });
        else out.souvisi = body.souvisi;
      }
      break;
    }
  }
  return out;
}

/** A few numbers of an idea or a post: `[{label, value, note?}]`, at most `max`. */
function smallNumbers(v: unknown, errs: FieldError[], p: string, max: number) {
  if (!Array.isArray(v) || v.length > max) { errs.push({ path: p, message: t("nejvýš {max} čísel {label, value, note?}", { max }) }); return undefined; }
  return v.map((c, i) => {
    if (!isObj(c) || !cell(c.value) || String(c.value).length > 24) { errs.push({ path: `${p}[${i}]`, message: t("{label, value: číslo nebo krátký text, note?}") }); return null; }
    const label = text(errs, `${p}[${i}].label`, c.label, 60);
    if (!label) errs.push({ path: `${p}[${i}].label`, message: t("chybí") });
    return { label, value: typeof c.value === "string" ? cleanLine(c.value) : c.value, ...(c.note ? { note: text(errs, `${p}[${i}].note`, c.note, 120) } : {}) };
  }).filter(Boolean);
}

/** Images of a decision, idea or post: `{popis, src}` (data URI ≤ 40 kB) or `{popis, asset}` (id from POST /assets). */
function validateImages(list: unknown[], errs: FieldError[], p: string, assetOnly = false) {
  return list.map((o, i) => {
    const popis = isObj(o) ? text(errs, `${p}[${i}].popis`, o.popis, 200) ?? "" : "";
    if (isObj(o) && typeof o.asset === "string") {
      if (!/^[0-9a-f-]{36}$/.test(o.asset)) errs.push({ path: `${p}[${i}].asset`, message: t("id obrázku z POST /api/v1/assets") });
      return { popis, asset: o.asset };
    }
    const src = !assetOnly && isObj(o) ? safeImageSrc(o.src) : null;
    if (!src) errs.push({ path: `${p}[${i}]`, message: assetOnly ? t("{popis, asset} — id z POST /api/v1/assets (kokpit.py asset SOUBOR)") : t("{popis, asset} nebo {popis, src: data:image/…;base64 do 40 kB}") });
    return { popis, src: src ?? "" };
  });
}

/** Asset ids referenced by a body (images of decisions and ideas). */
export function assetRefs(body: Record<string, unknown> | undefined): string[] {
  const out: string[] = [];
  for (const o of Array.isArray(body?.obrazky) ? body.obrazky : []) if (isObj(o) && typeof o.asset === "string") out.push(o.asset);
  return out;
}

const STATUS_BY_KIND: Record<ItemKind, ItemStatus[]> = {
  // answered / working / done of a decision only through Martin's answer, claim and done
  decision: ["open", "dropped"],
  todo: ["open", "working", "done", "dropped"],
  event: ["open", "done", "dropped"],
  plan: ["open", "dropped"],
  tile: ["open", "dropped"],
  log: ["open", "done"],
  idea: ["open", "done", "dropped"],
  msg: [],
  ticket: ["open", "done", "dropped"],
  post: ["open", "done", "dropped"],
  thread: ["open", "done", "dropped"],
  group: ["open", "done", "dropped"],
  comment: ["open", "done", "dropped"],
  lead: ["open", "done", "dropped"],
};

/**
 * One item of `PUT /items`. `areas` = codes of the project's areas (area must be one of them; a project without
 * areas accepts none). `today` = Prague day for the due-date range.
 */
export function validateItem(raw: unknown, areas: Area[], today: string, i = 0): { item: ItemInput | null; errors: FieldError[] } {
  const errs: FieldError[] = [];
  const p = `items[${i}]`;
  if (!isObj(raw)) return { item: null, errors: [{ path: p, message: t("musí být objekt") }] };
  const known = ["key", "kind", "title", "owner", "area", "grp", "body", "status", "priority", "due", "sort", "result"];
  for (const k of Object.keys(raw)) if (!known.includes(k)) errs.push({ path: `${p}.${k}`, message: t("neznámé pole (povolené: {allowed})", { allowed: known.join(", ") }) });

  const key = raw.key;
  if (typeof key !== "string" || !KEY_RE.test(key)) errs.push({ path: `${p}.key`, message: t("povinný klíč: písmena, číslice, . _ : -, 1–200 znaků") });
  const out: ItemInput = { key: typeof key === "string" ? key : "" };

  if (raw.kind !== undefined) {
    if (!KINDS.includes(raw.kind as ItemKind)) errs.push({ path: `${p}.kind`, message: raw.kind === "msg" ? t("zprávy jen přes POST /api/v1/messages") : t("jeden z: {values}", { values: KINDS.join(", ") }) });
    else out.kind = raw.kind as ItemKind;
  }
  if (raw.title !== undefined) {
    const title = cleanLine(raw.title);
    if (!title || title.length > 300) errs.push({ path: `${p}.title`, message: t("1–300 znaků") });
    else out.title = title;
  }
  if (raw.owner !== undefined) {
    if (raw.owner !== null && raw.owner !== "martin" && raw.owner !== "claude") errs.push({ path: `${p}.owner`, message: "martin | claude" });
    else out.owner = raw.owner as Owner | null;
  }
  if (raw.area !== undefined) {
    if (raw.area === null || raw.area === "") out.area = null;
    else if (typeof raw.area !== "string" || !areas.some((a) => a.code === raw.area))
      errs.push({ path: `${p}.area`, message: areas.length ? t("jedna z oblastí projektu: {areas}", { areas: areas.map((a) => a.code).join(", ") }) : t("projekt nemá oblasti — vynech") });
    else out.area = raw.area;
  }
  if (raw.grp !== undefined) {
    const g = raw.grp === null ? "" : cleanLine(raw.grp);
    if (g.length > 80) errs.push({ path: `${p}.grp`, message: t("nejvýš 80 znaků") });
    out.grp = g || null;
  }
  if (raw.priority !== undefined) {
    if (raw.priority !== 0 && raw.priority !== 1 && raw.priority !== 2) errs.push({ path: `${p}.priority`, message: t("0 běžné, 1 důležité, 2 spěchá") });
    else out.priority = raw.priority;
  }
  if (raw.due !== undefined) {
    if (raw.due === null) out.due = null;
    else if (!isDay(raw.due)) errs.push({ path: `${p}.due`, message: t("datum YYYY-MM-DD") });
    else if (Math.abs(dayDiff(today, raw.due)) > 3 * 366) errs.push({ path: `${p}.due`, message: t("mimo rozumný rozsah (± 3 roky)") });
    else out.due = raw.due;
  }
  if (raw.sort !== undefined) {
    if (!Number.isInteger(raw.sort) || Math.abs(raw.sort as number) > 1_000_000) errs.push({ path: `${p}.sort`, message: t("celé číslo") });
    else out.sort = raw.sort as number;
  }
  if (raw.result !== undefined) {
    if (raw.result === null) out.result = null;
    else {
      const r = cleanText(raw.result);
      if (r.length > 4000) errs.push({ path: `${p}.result`, message: t("nejvýš 4000 znaků") });
      out.result = r || null;
    }
  }
  if (raw.body !== undefined) {
    if (!out.kind) errs.push({ path: `${p}.body`, message: t("s body pošli i kind (tvar body závisí na druhu)") });
    else {
      out.body = validateBody(out.kind, raw.body, errs, `${p}.body`);
      if (JSON.stringify(out.body).length > 300_000) errs.push({ path: `${p}.body`, message: t("příliš velké (nejvýš ~300 kB)") });
    }
  }
  if (raw.status !== undefined) {
    if (!out.kind) errs.push({ path: `${p}.status`, message: t("se stavem pošli i kind") });
    else if (!STATUS_BY_KIND[out.kind].includes(raw.status as ItemStatus))
      errs.push({ path: `${p}.status`, message: out.kind === "decision" || out.kind === "idea"
        ? t("u druhu {kind} jen: {allowed} (převzetí a hotovo přes /claim a /done)", { kind: out.kind, allowed: STATUS_BY_KIND[out.kind].join(", ") })
        : t("u druhu {kind} jen: {allowed}", { kind: out.kind, allowed: STATUS_BY_KIND[out.kind].join(", ") }) });
    else out.status = raw.status as ItemStatus;
  }
  return { item: errs.length ? null : out, errors: errs };
}

/** Fields allowed in `POST /items/{key}/set`. */
export const SET_FIELDS = ["status", "result", "priority", "due", "title", "sort", "owner", "area", "grp"] as const;

/** Status changes through `/set`: a session may also give back a claimed decision (working → answered/open). */
export const SET_STATUS: Record<ItemKind, ItemStatus[]> = {
  decision: ["open", "answered", "dropped"],
  todo: ["open", "working", "done", "dropped"],
  event: ["open", "done", "dropped"],
  plan: ["open", "dropped"],
  tile: ["open", "dropped"],
  log: ["open", "done"],
  idea: ["open", "answered", "done", "dropped"],
  msg: [],
  ticket: ["open", "done", "dropped"],
  post: ["open", "done", "dropped"],
  thread: ["open", "done", "dropped"],
  group: ["open", "done", "dropped"],
  comment: ["open", "done", "dropped"],
  lead: ["open", "done", "dropped"],
};

// ---------------------------------------------------------------------------------------------------------------
// Martin's todo form
// ---------------------------------------------------------------------------------------------------------------

/** `model`: who should do a task for Claude (null = Auto; a task for Martin never has one). Absent in the input = `undefined` (an edit keeps the stored model). */
export type TodoInput = { title: string; owner: Owner; area: string | null; due: string | null; note: string | null; priority?: number; model?: ModelId | null; effort?: EffortId | null };

/** `agent`: the words for the project's agent (src/lib/agent.ts); generic when not given. */
export function validateTodo(raw: unknown, areas: Area[], today: string, agent: AgentVars = agentVars({ kind: "generic" })): { todo: TodoInput | null; error: string | null } {
  if (!isObj(raw)) return { todo: null, error: t("Úkol: chybí údaje.") };
  const title = cleanLine(raw.title);
  if (!title) return { todo: null, error: t("Úkol: napiš, co je potřeba udělat.") };
  if (title.length > 300) return { todo: null, error: t("Úkol: název má nejvýš 300 znaků.") };
  const owner = String(raw.owner ?? "martin").toLowerCase();
  if (owner !== "martin" && owner !== "claude") return { todo: null, error: t("Úkol: komu — mně, nebo {agent3}.", agent) };
  let area: string | null = null;
  if (raw.area) {
    if (typeof raw.area !== "string" || !areas.some((a) => a.code === raw.area)) return { todo: null, error: t("Úkol: taková oblast v projektu není.") };
    area = raw.area;
  }
  let due: string | null = null;
  if (raw.due) {
    if (!isDay(raw.due)) return { todo: null, error: t("Úkol: termín není platné datum.") };
    const d = dayDiff(today, raw.due);
    if (d < -366 || d > 3 * 366) return { todo: null, error: t("Úkol: termín je mimo rozumný rozsah.") };
    due = raw.due;
  }
  const note = cleanText(raw.note ?? "");
  if (note.length > 2000) return { todo: null, error: t("Úkol: poznámka má nejvýš 2 000 znaků.") };
  const priority = raw.priority === 1 || raw.priority === 2 ? raw.priority : 0;
  let model: ModelId | null | undefined;
  if (raw.model !== undefined) {
    const m = parseModel(raw.model);
    if (m.error) return { todo: null, error: t("Úkol: {error}", { error: m.error }) };
    model = owner === "claude" ? m.model : null;
  } else if (owner !== "claude") model = null;
  let effort: EffortId | null | undefined;
  if (raw.effort !== undefined) {
    const e = parseEffort(raw.effort);
    if (e.error) return { todo: null, error: t("Úkol: {error}", { error: e.error }) };
    effort = owner === "claude" ? e.effort : null;
  } else if (owner !== "claude") effort = null;
  return { todo: { title, owner: owner as Owner, area, due, note: note || null, priority, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }, error: null };
}

// ---------------------------------------------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------------------------------------------

export type ProjectInput = {
  slug: string; name: string; color: string; color2: string | null; description: string;
  areas: Area[]; links: { label: string; href: string }[];
};

/** Areas typed as lines "CZ Česko" or "CZ | Česko | CZ" (code, label, flag). */
export function parseAreaLines(s: string): { areas: Area[]; error: string | null } {
  const areas: Area[] = [];
  for (const line of cleanText(s).split("\n").map((l) => l.trim()).filter(Boolean)) {
    const parts = line.includes("|") ? line.split("|").map((x) => x.trim()) : [line.split(/\s+/)[0], line.split(/\s+/).slice(1).join(" ")];
    const code = parts[0];
    if (!AREA_RE.test(code)) return { areas: [], error: t("Oblast „{code}“: kód jen písmena a číslice (např. CZ).", { code }) };
    if (areas.some((a) => a.code === code)) return { areas: [], error: t("Oblast {code} je tam dvakrát.", { code }) };
    const flag = (parts[2] || (/^[A-Z]{2}$/.test(code) ? code : "")).toUpperCase();
    areas.push({ code, label: (parts[1] || code).slice(0, 40), flag: /^[A-Z]{2}$/.test(flag) ? flag : null });
  }
  if (areas.length > 12) return { areas: [], error: t("Nejvýš 12 oblastí.") };
  return { areas, error: null };
}

/** Links typed as lines "Název | https://…". */
export function parseLinkLines(s: string): { links: { label: string; href: string }[]; error: string | null } {
  const links: { label: string; href: string }[] = [];
  for (const line of cleanText(s).split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [label, href] = line.includes("|") ? line.split("|").map((x) => x.trim()) : [line, line];
    const h = safeHref(href);
    if (!h) return { links: [], error: t("Odkaz „{href}“: jen https://… nebo vlastní cesta.", { href }) };
    links.push({ label: (label || h).slice(0, 60), href: h });
  }
  if (links.length > 30) return { links: [], error: t("Nejvýš 30 odkazů.") };
  return { links, error: null };
}

export function validateProject(raw: Record<string, unknown>): { project: ProjectInput | null; error: string | null } {
  const slug = cleanLine(raw.slug).toLowerCase();
  if (!SLUG_RE.test(slug)) return { project: null, error: t("Adresa projektu: malá písmena bez diakritiky, číslice a pomlčky (např. muj-projekt).") };
  const name = cleanLine(raw.name);
  if (!name || name.length > 80) return { project: null, error: t("Název: 1–80 znaků.") };
  const color = safeColor(raw.color);
  if (!color) return { project: null, error: t("Barva ve tvaru #RRGGBB.") };
  const color2 = raw.color2 ? safeColor(raw.color2) : null;
  if (raw.color2 && !color2) return { project: null, error: t("Druhá barva ve tvaru #RRGGBB, nebo prázdná.") };
  const description = cleanLine(raw.description);
  if (description.length > 300) return { project: null, error: t("Popis má nejvýš 300 znaků.") };
  const a = parseAreaLines(String(raw.areas ?? ""));
  if (a.error) return { project: null, error: a.error };
  const l = parseLinkLines(String(raw.links ?? ""));
  if (l.error) return { project: null, error: l.error };
  return { project: { slug, name, color, color2, description, areas: a.areas, links: l.links }, error: null };
}

// ---------------------------------------------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------------------------------------------

export type MetricInput = { key: string; area: string; label: string; grp: string; value: number; unit: string; good: "up" | "down" | "none"; sort: number; cumulative: boolean | null };
export type PointInput = { key: string; area: string; day: string; value: number };

export function validateMetrics(raw: unknown, areas: Area[], today: string): { metrics: MetricInput[]; points: PointInput[]; deleteMissing: boolean; errors: FieldError[] } {
  const errs: FieldError[] = [];
  const metrics: MetricInput[] = [];
  const points: PointInput[] = [];
  if (!isObj(raw)) return { metrics, points, deleteMissing: false, errors: [{ path: "", message: t("tělo musí být objekt {metrics, points}") }] };
  const area = (v: unknown, path: string): string | null => {
    if (v === undefined || v === null || v === "") return "";
    if (typeof v === "string" && areas.some((a) => a.code === v)) return v;
    errs.push({ path, message: areas.length ? t("oblast jen: {areas} (celek = vynech)", { areas: areas.map((a) => a.code).join(", ") }) : t("projekt nemá oblasti — vynech") });
    return null;
  };
  const ms = raw.metrics ?? [];
  if (!Array.isArray(ms) || ms.length > 500) errs.push({ path: "metrics", message: t("seznam, nejvýš 500") });
  else ms.forEach((m, i) => {
    const p = `metrics[${i}]`;
    if (!isObj(m)) { errs.push({ path: p, message: t("musí být objekt") }); return; }
    const key = String(m.key ?? "");
    if (!METRIC_KEY_RE.test(key)) errs.push({ path: `${p}.key`, message: t("malá písmena, číslice, _ . -") });
    const a = area(m.area, `${p}.area`);
    const label = cleanLine(m.label);
    if (!label || label.length > 80) errs.push({ path: `${p}.label`, message: t("1–80 znaků") });
    if (typeof m.value !== "number" || !Number.isFinite(m.value)) errs.push({ path: `${p}.value`, message: t("číslo") });
    const good = m.good ?? "up";
    if (good !== "up" && good !== "down" && good !== "none") errs.push({ path: `${p}.good`, message: "up | down | none" });
    const unit = cleanLine(m.unit ?? "");
    if (unit.length > 16) errs.push({ path: `${p}.unit`, message: t("nejvýš 16 znaků") });
    const grp = cleanLine(m.grp ?? "");
    if (grp.length > 60) errs.push({ path: `${p}.grp`, message: t("nejvýš 60 znaků") });
    if (m.sort !== undefined && (!Number.isInteger(m.sort) || Math.abs(m.sort as number) > 1_000_000)) errs.push({ path: `${p}.sort`, message: t("celé číslo, nejvýš ±1 000 000") });
    const cumulative = m.cumulative ?? null;
    if (cumulative !== null && typeof cumulative !== "boolean") errs.push({ path: `${p}.cumulative`, message: t("true | false (průběžný součet)") });
    if (a !== null) metrics.push({ key, area: a, label, grp, value: Number(m.value), unit, good: good as MetricInput["good"], sort: Number(m.sort ?? 0), cumulative: typeof cumulative === "boolean" ? cumulative : null });
  });
  const ps = raw.points ?? [];
  if (!Array.isArray(ps) || ps.length > 20000) errs.push({ path: "points", message: t("seznam, nejvýš 20 000 bodů") });
  else ps.forEach((m, i) => {
    const p = `points[${i}]`;
    if (!isObj(m)) { errs.push({ path: p, message: t("musí být objekt {key, area, day, value}") }); return; }
    const key = String(m.key ?? "");
    if (!METRIC_KEY_RE.test(key)) errs.push({ path: `${p}.key`, message: t("malá písmena, číslice, _ . -") });
    const a = area(m.area, `${p}.area`);
    if (!isDay(m.day) || dayDiff(today, m.day as string) > 1 || dayDiff(m.day as string, today) > 3 * 366)
      errs.push({ path: `${p}.day`, message: t("datum YYYY-MM-DD, nejvýš 3 roky zpět a ne v budoucnu") });
    if (typeof m.value !== "number" || !Number.isFinite(m.value)) errs.push({ path: `${p}.value`, message: t("číslo") });
    if (a !== null) points.push({ key, area: a, day: String(m.day), value: Number(m.value) });
  });
  if (errs.length > 50) errs.length = 50;
  return { metrics, points, deleteMissing: raw.delete_missing === true, errors: errs };
}

// ---------------------------------------------------------------------------------------------------------------
// Messages (POST /api/v1/messages from the session, the Zprávy tab from Martin)
// ---------------------------------------------------------------------------------------------------------------

export const MSG_MAX = { claude: 4000, martin: 20000, images: 4, replies: 4, reply: 40 };

/**
 * A session's message: `{text, obrazky?, odkaz?, souvisi?, odpovedi?, odpoved_na?}` (`odpoved_na` = the id of the message it answers). Text: paragraphs, "- " bullets, "1. ",
 * **bold** (rendered as text, never HTML). Quick replies only on Claude's messages.
 */
/**
 * A proposed e-mail shown as an e-mail card (zakladatel 4. 12. 2026): `{od, komu, predmet, text, pocet?}` — plain text
 * (no HTML; the page never inserts HTML), `pocet` = how many recipients when it goes to many (a bulk mail).
 */
export function validateMail(v: unknown, errs: FieldError[], p: string): Record<string, unknown> | undefined {
  if (!isObj(v)) { errs.push({ path: p, message: t("objekt {od, komu, predmet, text, pocet?}") }); return undefined; }
  for (const k of Object.keys(v)) if (!["od", "komu", "predmet", "text", "pocet"].includes(k)) errs.push({ path: `${p}.${k}`, message: t("neznámé pole (od, komu, predmet, text, pocet)") });
  const out: Record<string, unknown> = {};
  const od = text(errs, `${p}.od`, v.od, 200);
  const komu = text(errs, `${p}.komu`, v.komu, 300);
  const predmet = text(errs, `${p}.predmet`, v.predmet, 300);
  const body = text(errs, `${p}.text`, v.text, 20000, true);
  if (!komu) errs.push({ path: `${p}.komu`, message: t("chybí příjemce") });
  if (!predmet) errs.push({ path: `${p}.predmet`, message: t("chybí předmět") });
  if (!body) errs.push({ path: `${p}.text`, message: t("chybí text") });
  if (od) out.od = od;
  if (komu) out.komu = komu;
  if (predmet) out.predmet = predmet;
  if (body) out.text = body;
  if (v.pocet !== undefined && v.pocet !== null) {
    if (typeof v.pocet !== "number" || !Number.isInteger(v.pocet) || v.pocet < 1 || v.pocet > 100000) errs.push({ path: `${p}.pocet`, message: t("celé číslo 1–100 000") });
    else out.pocet = v.pocet;
  }
  return out;
}

export function validateMessage(raw: unknown): { body: Record<string, unknown> | null; errors: FieldError[] } {
  const errs: FieldError[] = [];
  if (!isObj(raw)) return { body: null, errors: [{ path: "", message: t("objekt {text, obrazky?, odkaz?, souvisi?, odpovedi?, odpoved_na?}") }] };
  for (const k of Object.keys(raw)) if (!["text", "obrazky", "odkaz", "souvisi", "odpovedi", "odpoved_na", "mail"].includes(k)) errs.push({ path: k, message: t("neznámé pole (text, obrazky, odkaz, souvisi, odpovedi, odpoved_na, mail)") });
  const out: Record<string, unknown> = {};
  if (raw.mail !== undefined && raw.mail !== null) { const m = validateMail(raw.mail, errs, "mail"); if (m) out.mail = m; }
  const txt = text(errs, "text", raw.text, MSG_MAX.claude, true);
  if (!txt) errs.push({ path: "text", message: t("chybí text zprávy") });
  else out.text = txt;
  if (raw.obrazky !== undefined && raw.obrazky !== null) {
    if (!Array.isArray(raw.obrazky) || raw.obrazky.length > MSG_MAX.images) errs.push({ path: "obrazky", message: t("nejvýš {n} obrázky {popis, asset}", { n: MSG_MAX.images }) });
    else if (raw.obrazky.length) out.obrazky = validateImages(raw.obrazky, errs, "obrazky", true);
  }
  if (raw.odkaz !== undefined && raw.odkaz !== null) {
    const href = isObj(raw.odkaz) ? safeHref(raw.odkaz.href) : null;
    if (!href) errs.push({ path: "odkaz.href", message: t("jen https://… nebo vlastní cesta /…") });
    else out.odkaz = { label: (isObj(raw.odkaz) && text(errs, "odkaz.label", raw.odkaz.label, 80)) || href, href };
  }
  if (raw.souvisi !== undefined && raw.souvisi !== null) {
    if (typeof raw.souvisi !== "string" || !KEY_RE.test(raw.souvisi)) errs.push({ path: "souvisi", message: t("klíč jiné položky v projektu") });
    else out.souvisi = raw.souvisi;
  }
  if (raw.odpovedi !== undefined && raw.odpovedi !== null) {
    if (!Array.isArray(raw.odpovedi) || raw.odpovedi.length > MSG_MAX.replies) errs.push({ path: "odpovedi", message: t("nejvýš {n} krátké odpovědi", { n: MSG_MAX.replies }) });
    else {
      const r = raw.odpovedi.map((x, i) => text(errs, `odpovedi[${i}]`, x, MSG_MAX.reply)).filter((x): x is string => !!x);
      if (r.length) out.odpovedi = [...new Set(r)];
    }
  }
  // the message this one answers: a message id (whether it is a message of this project is checked on write)
  if (raw.odpoved_na !== undefined && raw.odpoved_na !== null && raw.odpoved_na !== "") {
    if (typeof raw.odpoved_na !== "string" || !MSG_ID_RE.test(raw.odpoved_na)) errs.push({ path: "odpoved_na", message: t("id zprávy téhož projektu") });
    else out.odpoved_na = raw.odpoved_na.toLowerCase();
  }
  return { body: errs.length ? null : out, errors: errs };
}
