"use client";
/**
 * Nastavení: appearance, projects (edit, order, archive, API token, main number), sessions (log out, log out
 * everywhere), how a Claude session connects, and the audit log (loaded only when opened).
 */
import { ICONS, ICON_LABEL, ICON_NOTE, iconUrl } from "@/lib/appearance";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { PushSettings } from "./Push";
import { SoundSettings } from "./SoundSettings";
import { RemotePermitsSwitch } from "./Permits";
import { SecondFactor } from "./SecondFactor";
import { useBoard } from "./state";
import { useTheme, type Theme } from "./common";
import { useLook } from "./look";
import { LOOKS, LOOK_LABEL } from "@/lib/look";
import { IconArrowDown, IconArrowUp, IconChevron, IconCopy } from "../Icons";
import {
  approveConnectAction, archiveProjectAction, connectSelfFolderAction, createFolderProjectAction, connectRequestAction, refuseConnectAction, auditAction, createProjectAction, logoutAction, logoutAllAction, moveProjectAction,
  primaryMetricAction, regenerateTokenAction, setAppearanceAction, setNowTicketsAction, setProjectTabsAction, removeLogoAction, setIconAction, updateProjectAction, uploadLogoAction,
  type Result,
} from "@/app/actions";
import { forgetKeptFolder, keepFolder, markPicking, readKeptFolder, takePickingInterrupted } from "@/lib/folderkeep";
import { CONNECT_SAY, FOLDER_FILE, NotWrittenError, folderFileText, verifyFile, writeFolderFile } from "@/lib/folderfile";
import { readReloadedFor } from "@/lib/version";
import { cleanLine } from "@/lib/text";
import { ProjectMark, useAgent } from "./common";
import { UNKNOWN, agentVars } from "@/lib/agent";
import type { AuditEntry } from "@/lib/data/audit";
import type { ConnectRequest } from "@/lib/data/connect";
import { TABS, TAB_LABEL, isTab, isUnconnected, visibleTabs, type Project, type ProjectData, type Tab } from "@/lib/model";
import { metricDefs } from "@/lib/metrics";
import { ago, stamp } from "@/lib/time";
import { LANGS, LANG_LABEL, getLang, t, type Lang } from "@/lib/i18n";

/** This site's address — only in the browser (the server renders "https://…" and hydration must match it). */
const noSub = () => () => {};
const useOrigin = () => useSyncExternalStore(noSub, () => window.location.origin, () => "");

type Form = { slug: string; name: string; color: string; color2: string; description: string; areas: string; links: string };

const formOf = (p?: Project): Form => ({
  slug: p?.slug ?? "",
  name: p?.name ?? "",
  color: p?.color ?? "#4B55C8",
  color2: p?.color2 ?? "",
  description: p?.description ?? "",
  areas: (p?.areas ?? []).map((a) => `${a.code} | ${a.label}${a.flag && a.flag !== a.code ? ` | ${a.flag}` : ""}`).join("\n"),
  links: (p?.links ?? []).map((l) => `${l.label} | ${l.href}`).join("\n"),
});

const slugify = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export function ProjectForm({ project, onSaved }: { project?: Project; onSaved: (r: { slug: string; token?: string }) => void }) {
  const [f, setF] = useState<Form>(formOf(project));
  const [slugTouched, setSlugTouched] = useState(!!project);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof Form, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === "name" && !slugTouched ? { slug: slugify(v) } : {}) }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    start(async () => {
      const r = project ? await updateProjectAction(project.id, f) : await createProjectAction(f);
      if (!r.ok) { setErr(r.error); return; }
      onSaved(r as { slug: string; token?: string });
    });
  };
  const id = project?.id ?? "new";
  return (
    <form onSubmit={submit} className="form-grid" data-unsaved="">
      <div>
        <label className="flabel" htmlFor={`${id}-name`}>{t("projekt::Název")}</label>
        <input id={`${id}-name`} className="field" value={f.name} maxLength={80} required onChange={(e) => set("name", e.target.value)} />
      </div>
      <div>
        <label className="flabel" htmlFor={`${id}-slug`}>{t("Adresa")}</label>
        <input id={`${id}-slug`} className="field" value={f.slug} maxLength={40} required pattern="[a-z0-9](?:[a-z0-9\-]{0,38}[a-z0-9])?"
               onChange={(e) => { setSlugTouched(true); set("slug", e.target.value.toLowerCase()); }} aria-describedby={`${id}-slug-h`} />
        <p className="hint" id={`${id}-slug-h`}>/p/{f.slug || "…"}</p>
      </div>
      <div className="span2">
        <label className="flabel" htmlFor={`${id}-desc`}>{t("Krátký popis")}</label>
        <input id={`${id}-desc`} className="field" value={f.description} maxLength={300} onChange={(e) => set("description", e.target.value)} />
      </div>
      <div>
        <label className="flabel" htmlFor={`${id}-c1`}>{t("Barva projektu")}</label>
        <div className="color-row">
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(f.color) ? f.color : "#4B55C8"} onChange={(e) => set("color", e.target.value.toUpperCase())} aria-label={t("Vybrat barvu")} />
          <input id={`${id}-c1`} className="field" value={f.color} maxLength={7} onChange={(e) => set("color", e.target.value)} />
        </div>
      </div>
      <div>
        <label className="flabel" htmlFor={`${id}-c2`}>{t("Druhá barva")} <span className="sub">{t("(nepovinná)")}</span></label>
        <div className="color-row">
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(f.color2) ? f.color2 : "#E79D20"} onChange={(e) => set("color2", e.target.value.toUpperCase())} aria-label={t("Vybrat druhou barvu")} />
          <input id={`${id}-c2`} className="field" value={f.color2} maxLength={7} placeholder="#E79D20" onChange={(e) => set("color2", e.target.value)} />
        </div>
      </div>
      <details className="fold span2">
        <summary>{t("Oblasti a odkazy")}</summary>
        <div className="form-grid" style={{ marginTop: 6 }}>
      <div>
        <label className="flabel" htmlFor={`${id}-areas`}>{t("Oblasti")}</label>
        <textarea id={`${id}-areas`} className="field" rows={4} value={f.areas} placeholder={`${t("CZ | Česko")}\n${t("SK | Slovensko")}`} onChange={(e) => set("areas", e.target.value)} />
        <p className="hint">{t("Řádek = kód | název (CZ | Česko). Kód státu dostane vlajku.")}</p>
      </div>
      <div>
        <label className="flabel" htmlFor={`${id}-links`}>{t("Odkazy")}</label>
        <textarea id={`${id}-links`} className="field" rows={4} value={f.links} placeholder={"Web | https://…\nVercel | https://vercel.com/…"} onChange={(e) => set("links", e.target.value)} />
        <p className="hint">{t("Řádek = odkaz: název | https://…")}</p>
      </div>
        </div>
      </details>
      {err && <p className="err span2" role="alert">{err}</p>}
      <div className="span2 row-actions" style={{ marginTop: 0 }}>
        <button type="submit" className="btn btn-p" disabled={pending}>{pending ? t("Ukládám…") : project ? t("Uložit") : t("Vytvořit projekt")}</button>
      </div>
    </form>
  );
}

/** Logo: PNG, JPEG or WebP; the server checks the real type, crops to a square and shrinks it. */
export function LogoUpload({ project }: { project: Project }) {
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = `${project.id}-logo`;
  const upload = (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    const fd = new FormData();
    fd.append("logo", file);
    start(async () => { const r = await uploadLogoAction(project.id, fd); if (!r.ok) setErr(r.error); });
  };
  return (
    <div className="logo-row">
      <ProjectMark project={project} size={48} real />
      <div>
        <label htmlFor={id} className="btn btn-o btn-sm">{pending ? t("Nahrávám…") : project.logoHash ? t("Vyměnit logo") : t("Nahrát logo")}</label>
        <input id={id} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={pending}
               onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
        {project.logoHash && <button type="button" className="btn btn-t btn-sm" disabled={pending} onClick={() => start(async () => { await removeLogoAction(project.id); })}>{t("Odebrat")}</button>}
        {err && <p className="err" role="alert">{err}</p>}
        <IconField project={project} />
      </div>
    </div>
  );
}

/**
 * The project's icon: one emoji on its colour when it has no logo (migration 027). Its session usually picks it in the
 * first setup; the owner changes or clears it here. Checked on the server (`src/lib/icon.ts`); Enter or Uložit saves.
 */
function IconField({ project }: { project: Project }) {
  const saved = project.icon ?? "";
  const [v, setV] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) { setSeen(saved); setV(saved); }
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = `${project.id}-icon`;
  const save = (icon: string | null) => {
    setErr(null);
    start(async () => {
      const r = await setIconAction(project.id, icon);
      if (!r.ok) setErr(r.error);
      else setV(r.icon ?? "");
    });
  };
  const next = v.trim();
  return (
    <div className="icon-field">
      <label className="flabel" htmlFor={id}>{t("Ikona")}</label>
      <input id={id} className="field icon-input" value={v} maxLength={16} placeholder="🏺" autoComplete="off" spellCheck={false}
             aria-describedby={`${id}-h`} aria-invalid={err ? true : undefined} disabled={pending}
             onChange={(e) => { setV(e.target.value); setErr(null); }}
             onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (next !== saved) save(next || null); } }} />
      <button type="button" className="btn btn-o btn-sm" disabled={pending || next === saved} onClick={() => save(next || null)}>{t("Uložit")}</button>
      {saved && <button type="button" className="btn btn-t btn-sm" disabled={pending} onClick={() => save(null)}>{t("Smazat")}</button>}
      <p className="hint" id={`${id}-h`}>{project.logoHash ? t("Jeden emoji. Ukáže se, až projekt nebude mít logo.") : t("Jeden emoji, který řekne, o čem projekt je — ukáže se na barvě projektu místo písmene.")}</p>
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

export function TokenOnce({ slug, token }: { slug: string; token: string }) {
  const { projects } = useBoard();
  const a = useAgent(projects.find((p) => p.project.slug === slug)?.project.id);
  const [copied, setCopied] = useState<string | null>(null);
  const origin = useOrigin();
  const config = JSON.stringify({ url: origin, token }, null, 2);
  const copy = async (what: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); } catch { setCopied(null); }
  };
  return (
    <div className="panel token-once" role="status" data-unsaved="">
      <p style={{ fontWeight: 650 }}>{t("Token pro relaci {agent2} — ukáže se jen teď", a)}</p>
      <p className="sub" style={{ marginTop: 2 }}>{t("Ulož ho do souboru")} <code>~/.kokpit/{slug}.json</code> {t("(práva 600). Do chatu ani do repozitáře ho nepiš.")}</p>
      <pre className="token-box" style={{ marginTop: 10, whiteSpace: "pre-wrap" }}>{config}</pre>
      <div className="row-actions">
        <button type="button" className="btn btn-o btn-sm" onClick={() => copy("cfg", config)}><IconCopy size={16} /> {copied === "cfg" ? t("Zkopírováno") : t("Kopírovat soubor")}</button>
        <button type="button" className="btn btn-t btn-sm" onClick={() => copy("tok", token)}>{copied === "tok" ? t("Zkopírováno") : t("Jen token")}</button>
      </div>
    </div>
  );
}

/** Jira tickets as a separate panel on Teď (saved at the tap). */
function NowTicketsChoice({ p }: { p: ProjectData }) {
  const [on, setOn] = useState(p.project.nowTickets);
  const [seen, setSeen] = useState(p.project.nowTickets);
  if (seen !== p.project.nowTickets) { setSeen(p.project.nowTickets); setOn(p.project.nowTickets); }
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <label className="tabs-choice-item">
        <input type="checkbox" checked={on} disabled={pending} onChange={() => {
          const next = !on; setOn(next); setErr(null);
          start(async () => { const r = await setNowTicketsAction(p.project.id, next); if (!r.ok) { setOn(!next); setErr(r.error); } });
        }} />
        <span>{t("Tickety na kartě Teď")}</span>
      </label>
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

/** Which tabs the project shows; saved on the server at each tap (Teď always). */
function TabsChoice({ p }: { p: ProjectData }) {
  const shown = visibleTabs(p.project, p.items);
  const [sel, setSel] = useState<Tab[]>(shown);
  const [seen, setSeen] = useState(shown.join());
  if (seen !== shown.join()) { setSeen(shown.join()); setSel(shown); }
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const flip = (t: Tab) => {
    const next = sel.includes(t) ? sel.filter((x) => x !== t) : TABS.filter((x) => x === t || sel.includes(x));
    setSel(next); setErr(null);
    start(async () => {
      const r = await setProjectTabsAction(p.project.id, next);
      if (!r.ok) { setSel(sel); setErr(r.error); }
    });
  };
  return (
    <fieldset className="tabs-choice" aria-busy={pending}>
      <legend className="flabel">{t("Karty projektu")}</legend>
      <div className="tabs-choice-grid">
        {TABS.map((tb) => (
          <label key={tb} className="tabs-choice-item">
            <input type="checkbox" checked={tb === "ted" || sel.includes(tb)} disabled={tb === "ted"} onChange={() => flip(tb)} />
            <span>{t(TAB_LABEL[tb])}</span>
          </label>
        ))}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
    </fieldset>
  );
}

/**
 * Open rows and a token shown once, kept while Nastavení is on the screen: the first refresh after coming here from
 * another address mounts the page anew, and a token that was just made must not vanish with it.
 */
const kept = { open: new Set<string>(), token: new Map<string, string>(), subs: new Set<() => void>() };
const keptSubscribe = (fn: () => void) => { kept.subs.add(fn); return () => { kept.subs.delete(fn); }; };
/** Change the kept state and tell the rows — also from an action that answers after its row was mounted anew. */
function keptSet(change: () => void) { change(); kept.subs.forEach((fn) => fn()); }
/** Leaving Nastavení (App.tsx, by the address — the page mounted anew is still Nastavení). */
export function forgetSettings() { if (kept.open.size || kept.token.size) keptSet(() => { kept.open.clear(); kept.token.clear(); }); }

/**
 * The project the owner came to Nastavení from (ProjectView notes it): its row opens by itself, once. The page itself
 * opens at its top like every other (the owner: "it opens in the middle") — the open row waits further down.
 */
export const cameFrom: { slug: string | null } = { slug: null };

function ProjectSettings({ p, first, last }: { p: ProjectData; first: boolean; last: boolean }) {
  const { go } = useBoard();
  const id = p.project.id;
  const open = useSyncExternalStore(keptSubscribe, () => kept.open.has(id), () => false);
  const token = useSyncExternalStore(keptSubscribe, () => kept.token.get(id) ?? null, () => null);
  const setOpen = (v: boolean) => keptSet(() => { if (v) kept.open.add(id); else { kept.open.delete(id); kept.token.delete(id); } });
  const setToken = (t: string) => keptSet(() => { kept.token.set(id, t); });
  useEffect(() => {
    if (cameFrom.slug !== p.project.slug) return;
    cameFrom.slug = null;
    if (!p.project.archived) keptSet(() => { kept.open.add(id); });
  }, [p.project.slug, p.project.archived, id]);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const defs = metricDefs(p.metrics);
  const act = (fn: () => Promise<{ ok: boolean; error?: string } & Record<string, unknown>>, after?: (r: Record<string, unknown>) => void) =>
    start(async () => { setMsg(null); const r = await fn(); if (!r.ok) setMsg(r.error ?? t("Nepovedlo se.")); else after?.(r); });
  return (
    <li className="panel" style={{ padding: 0 }}>
      <div className="set-row">
        <ProjectMark project={p.project} size={28} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <strong style={{ display: "block" }}>{p.project.name}{p.project.archived && <span className="tag grey" style={{ marginLeft: 8 }}>{t("odebraný")}</span>}</strong>
          <span className="sub">/p/{p.project.slug} · token …{p.project.tokenHint ?? "—"}</span>
        </span>
        {!p.project.archived && (
          <span style={{ display: "flex" }}>
            <button type="button" className="btn btn-t btn-sm" disabled={first || pending} aria-label={t("Posunout {name} výš", { name: p.project.name })} onClick={() => act(() => moveProjectAction(p.project.id, -1))}><IconArrowUp size={16} /></button>
            <button type="button" className="btn btn-t btn-sm" disabled={last || pending} aria-label={t("Posunout {name} níž", { name: p.project.name })} onClick={() => act(() => moveProjectAction(p.project.id, 1))}><IconArrowDown size={16} /></button>
          </span>
        )}
        <button type="button" className="more-btn" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={t("Upravit {name}", { name: p.project.name })}>
          <span aria-hidden>{t("Upravit")}</span><IconChevron size={15} />
        </button>
      </div>
      {open && (
        <div className="fade-in" style={{ padding: "4px 16px 16px", display: "grid", gap: 18 }}>
          <LogoUpload project={p.project} />
          <TabsChoice p={p} />
          <NowTicketsChoice p={p} />
          <ProjectForm project={p.project} onSaved={(r) => { setOpen(false); if (r.slug !== p.project.slug) go("/nastaveni", { replace: true }); }} />
          {defs.length > 0 && (
            <div>
              <label className="flabel" htmlFor={`${p.project.id}-pm`}>{t("Hlavní číslo v Přehledu")}</label>
              <select id={`${p.project.id}-pm`} className="field" style={{ maxWidth: 360 }} defaultValue={p.project.primaryMetric ?? ""}
                      onChange={(e) => act(() => primaryMetricAction(p.project.id, e.target.value || null))}>
                <option value="">{t("První podle pořadí")}</option>
                {defs.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
              </select>
            </div>
          )}
          <div className="row-actions" style={{ marginTop: 0 }}>
            <button type="button" className="btn btn-o btn-sm" disabled={pending}
                    onClick={() => { if (confirm(t("Nový token? Starý přestane okamžitě fungovat — relaci projektu ho pak musíš předat znovu."))) act(() => regenerateTokenAction(p.project.id), (r) => setToken(String(r.token))); }}>
              {t("Přegenerovat token")}
            </button>
            <button type="button" className={`btn btn-sm ${p.project.archived ? "btn-o" : "btn-d"}`} disabled={pending}
                    onClick={() => {
                      if (p.project.archived || confirm(`${t("Odebrat {name} z Kokpitu?", { name: p.project.name })}\n\n${t("Zmizí z přehledů a jeho token přestane platit. Nic se nemaže — vrátíš ho v Nastavení pod „Odebrané“. Složky projektu na disku se to netýká.")}`))
                        act(() => archiveProjectAction(p.project.id, !p.project.archived), () => setOpen(false));
                    }}>
              {p.project.archived ? t("Vrátit do Kokpitu") : t("Odebrat z Kokpitu")}
            </button>
          </div>
          {token && <TokenOnce slug={p.project.slug} token={token} />}
          {msg && <p className="err" role="alert">{msg}</p>}
        </div>
      )}
    </li>
  );
}

function Audit() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { now } = useBoard();
  const load = () => start(async () => { const r = await auditAction(); if (r.ok) setEntries(r.entries); else setErr(r.error); });
  const WHAT: Record<string, string> = {
    "login.ok": t("přihlášení"), "login.fail": t("špatné heslo"), "login.blocked": t("přihlášení zablokováno brzdou"), "logout.all": t("odhlášení všude"),
    "login.code_fail": t("správné heslo, špatný kód"), "login.code_locked": t("správné heslo, kódy zablokované brzdou"),
    "second_factor.on": t("druhý faktor zapnut"), "second_factor.off": t("druhý faktor vypnut"), "second_factor.codes": t("nové záložní kódy"),
    "decision.answer": t("odpověď"), "decision.takeback": t("vzetí zpět"), "decision.claim": t("převzetí relací"), "decision.done": t("rozhodnutí hotovo"),
    "decision.reworded": t("nové znění — odpověď smazána"), "todo.done": t("úkol hotový"), "todo.add": t("nový úkol"), "todo.edit": t("úprava úkolu"),
    "todo.open": t("úkol vrácen"), "todo.dropped": t("úkol zrušen"), "event.done": t("termín odškrtnut"), "event.open": t("termín vrácen"),
    "project.create": t("nový projekt"), "project.update": t("úprava projektu"), "project.archive": t("odebrání z Kokpitu"), "project.restore": t("návrat do Kokpitu"),
    "project.move": t("pořadí projektů"), "token.create": t("nový token"), "token.regenerate": t("přegenerovaný token"),
    "permit.answer": t("odpověď na žádost o povolení"), "settings.permits": t("povolování příkazů z Kokpitu"), "progress.close": t("vyřízeno, už nečeká na tebe"), "project.setup_done": t("první nastavení projektu hotové"),
  };
  return (
    <details className="fold" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !entries && !pending) load(); }}>
      <summary>{t("Záznam auditu")} <IconChevron size={14} /></summary>
      {pending && <div className="skeleton" style={{ height: 120, marginTop: 8 }} />}
      {err && <p className="err">{err}</p>}
      {entries && (
        <div className="panel table-scroll" style={{ marginTop: 8 }}>
          <table className="table audit">
            <thead><tr><th scope="col">{t("Kdy")}</th><th scope="col">{t("Kdo")}</th><th scope="col">{t("Co")}</th><th scope="col">{t("Projekt · položka")}</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td>{stamp(e.at, now)}</td>
                  <td>{e.actor === "martin" ? t("ty") : e.actor === "anon" ? t("neznámý") : t("relace {id}", { id: e.actor.slice(8) })}</td>
                  <td style={{ color: e.action === "login.fail" || e.action === "login.blocked" || e.action.startsWith("login.code_") ? "var(--red-text)" : undefined }}>{WHAT[e.action] ?? e.action}</td>
                  <td>{[e.project, e.itemKey].filter(Boolean).join(" · ")}{e.ip && e.action.startsWith("login") ? ` ${e.ip}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!entries.length && <p className="sub" style={{ padding: 14 }}>{t("Zatím nic.")}</p>}
        </div>
      )}
    </details>
  );
}

export function Settings() {
  const { projects, pushKey } = useBoard();
  const [theme, setTheme] = useTheme();
  const { look, setLook, icon, setIcon, menu, setMenu } = useLook();
  const [iconNote, setIconNote] = useState(false);
  const [pending, start] = useTransition();
  const live = projects.filter((p) => !p.project.archived);
  const archived = projects.filter((p) => p.project.archived);
  const origin = useOrigin();
  // the whole page is rendered in one language: save it and load the page anew
  const chooseLang = (lang: Lang) => {
    if (lang === getLang()) return;
    start(async () => { await setAppearanceAction({ lang }); window.location.reload(); });
  };
  return (
    <div className="wrap"><div className="page-narrow" style={{ maxWidth: 860 }}>
      <header className="phead"><h1>{t("Nastavení")}</h1></header>
      <section className="section" style={{ marginTop: 16 }}>
        <h2 className="h2" style={{ marginBottom: 8 }}>{t("Vzhled")}</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <div className="seg" role="group" aria-label={t("Styl")}>
          {LOOKS.map((l) => <button key={l} type="button" aria-pressed={look === l} onClick={() => setLook(l)}>{t(LOOK_LABEL[l])}</button>)}
        </div>
        {look === "klasicky" && (
          <div className="seg" role="group" aria-label={t("Vzhled")}>
            {([["system", t("Podle systému")], ["light", t("Světlý")], ["dark", t("Tmavý")]] as [Theme, string][]).map(([th, l]) => (
              <button key={th} type="button" aria-pressed={theme === th} onClick={() => setTheme(th)}>{l}</button>
            ))}
          </div>
        )}
        <div className="seg" role="group" aria-label={t("Jazyk")}>
          {LANGS.map((l) => <button key={l} type="button" aria-pressed={getLang() === l} disabled={pending} onClick={() => chooseLang(l)}>{LANG_LABEL[l]}</button>)}
        </div>
        </div>
        {/* no OK button: the owner asked what holds after choosing (11. 12. 2026) */}
        <p className="ms-note" style={{ marginTop: 6 }}>{t("Vzhled platí hned, jak na něj klepneš, a uloží se pro všechna tvoje zařízení.")}</p>
        <div className="icon-pick">
          <div className="icon-pick-head">
            <span className="flabel" id="ikona-l">{t("Ikona aplikace")}</span>
            <button type="button" className="ms-info" aria-expanded={iconNote} aria-controls="ikona-i" aria-label={t("Kdy se změní na ploše")}
                    onClick={() => setIconNote((v) => !v)}>i</button>
          </div>
          <p className="ms-note" id="ikona-i" hidden={!iconNote}>{t(ICON_NOTE)}</p>
          <div className="icon-choices" role="radiogroup" aria-labelledby="ikona-l">
            {ICONS.map((i) => (
              <button key={i} type="button" role="radio" aria-checked={icon === i} className={`icon-choice${icon === i ? " on" : ""}`} onClick={() => setIcon(i)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small static preview */}
                <img src={iconUrl(i, 180)} alt="" width={56} height={56} />
                <span>{t(ICON_LABEL[i])}</span>
              </button>
            ))}
          </div>
        </div>
        <fieldset className="menu-pick">
          <legend className="flabel">{t("Levé menu")}</legend>
          <label htmlFor="menu-name">{t("Klepnutí na název projektu v menu otevře:")}</label>
          <select id="menu-name" className="field" value={menu.name} onChange={(e) => { if (isTab(e.target.value)) setMenu({ name: e.target.value }); }}>
            {TABS.map((tb) => <option key={tb} value={tb}>{t(TAB_LABEL[tb])}</option>)}
          </select>
          <label htmlFor="menu-row">{t("Klepnutí jinam do řádku projektu otevře:")}</label>
          <select id="menu-row" className="field" value={menu.row} onChange={(e) => { if (isTab(e.target.value)) setMenu({ row: e.target.value }); }}>
            {TABS.map((tb) => <option key={tb} value={tb}>{t(TAB_LABEL[tb])}</option>)}
          </select>
          <p className="menu-note">{t("Když projekt tu kartu nemá, otevře se Teď. Na telefonu vede celý řádek tam, kam ukazuje druhá volba.")}</p>
        </fieldset>
      </section>
      <PushSettings pushKey={pushKey} />
      <SoundSettings />
      <RemotePermitsSwitch />
      <section className="section">
        <h2 className="h2" style={{ marginBottom: 8 }}>{t("Projekty")}</h2>
        <ul style={{ display: "grid", gap: 8 }}>
          {live.map((p, i) => <ProjectSettings key={p.project.id} p={p} first={i === 0} last={i === live.length - 1} />)}
        </ul>
        {archived.length > 0 && (
          <details className="fold" style={{ marginTop: 10 }}>
            <summary>{t("Odebrané ({n})", { n: archived.length })} <IconChevron size={14} /></summary>
            <ul style={{ display: "grid", gap: 8, marginTop: 6 }}>
              {archived.map((p) => <ProjectSettings key={p.project.id} p={p} first last />)}
            </ul>
          </details>
        )}
      </section>
      <section className="section">
        <h2 className="h2" style={{ marginBottom: 6 }}>{t("Napojení relace")}</h2>
        <p className="sub" style={{ fontSize: 14 }}><code>client/NAPOJENI.md</code> · {t("adresa")} <code>{origin || "https://…"}</code></p>
      </section>
      <section className="section">
        <h2 className="h2" style={{ marginBottom: 8 }}>{t("Přihlášení")}</h2>
        <div className="row-actions" style={{ marginTop: 0 }}>
          <form action={logoutAction}><button type="submit" className="btn btn-o">{t("Odhlásit")}</button></form>
          <button type="button" className="btn btn-d" disabled={pending}
                  onClick={() => { if (confirm(t("Odhlásit všechna zařízení včetně tohoto?"))) start(async () => { await logoutAllAction(); }); }}>
            {t("Odhlásit všude")}
          </button>
        </div>
      </section>
      <SecondFactor />
      <section className="section"><Audit /></section>
    </div></div>
  );
}

/**
 * Projects a connect request may attach to instead of adding a new one: of the request's name (the folder's) and never
 * connected (`isUnconnected`) — the newest first, at most 2.
 */
export function unconnectedTwins(projects: Project[], name: string): Project[] {
  const want = cleanLine(name).slice(0, 80);
  return projects
    .filter((p) => isUnconnected(p) && p.name === want)
    .sort((a, b) => (b.tokenCreatedAt ?? "").localeCompare(a.tokenCreatedAt ?? ""))
    .slice(0, 2);
}

/** The request a connect link points to (kokpit.py connect, `?pripojit=<id>`): the owner compares the code and confirms. */
function ConnectConfirm({ id }: { id: string }) {
  const { go, projects, now } = useBoard();
  const selfConnected = projects.some((p) => p.project.isSelf && !!p.project.tokenHint);
  const [req, setReq] = useState<ConnectRequest | null | undefined>(undefined);
  const [done, setDone] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [permits, setPermits] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let live = true;
    void connectRequestAction(id).then((r) => { if (live) setReq(r.ok ? r.request : null); });
    return () => { live = false; };
  }, [id]);
  if (req === undefined) return null;
  if (done) return (
    <div className="panel" style={{ padding: 16 }} role="status">
      <p style={{ fontWeight: 650 }}>{t("Projekt je připojený.")}</p>
      <p className="sub" style={{ marginTop: 2 }}>{t("Příkaz ve složce si toho všimne sám a doběhne.")}</p>
      <div className="row-actions"><button type="button" className="btn btn-p" onClick={() => go(`/p/${done}`)}>{t("Otevřít projekt")}</button></div>
    </div>
  );
  if (!req || refused || req.status === "refused") return (
    <div className="panel" style={{ padding: 16 }} role="status">
      <p style={{ fontWeight: 650 }}>{refused ? t("Odmítnuto — nic se nepřidalo.") : t("Tahle žádost o připojení už neplatí.")}</p>
      {!refused && <p className="sub" style={{ marginTop: 2 }}>{t("Platí 15 minut. Spusť příkaz ve složce projektu znovu.")}</p>}
    </div>
  );
  if (req.status === "approved" && req.slug) return (
    <div className="panel" style={{ padding: 16 }} role="status">
      <p style={{ fontWeight: 650 }}>{t("Projekt je připojený.")}</p>
      <div className="row-actions"><button type="button" className="btn btn-p" onClick={() => go(`/p/${req.slug}`)}>{t("Otevřít projekt")}</button></div>
    </div>
  );
  const code = `${req.code.slice(0, 4)}-${req.code.slice(4)}`;
  const approve = (into: string | null) => start(async () => { setErr(null); const r = await approveConnectAction(id, permits, into); if (r.ok) setDone(r.slug); else setErr(r.error); });
  // a project added here whose folder file never reached a session (the browser did not write it): attach to it instead
  const twins = req.self ? [] : unconnectedTwins(projects.map((p) => p.project), req.name);
  return (
    <div className="panel connect-confirm" style={{ padding: 16 }}>
      <p style={{ fontWeight: 650, fontSize: 17 }}>{req.self ? t("Připojit {agent4} ve složce Kokpitu k projektu Kokpit?", agentVars(UNKNOWN)) : t("Přidat projekt „{name}“?", { name: req.name })}</p>
      {req.self && selfConnected && <p className="sub" style={{ marginTop: 4 }}>{t("Kokpit už je připojený — dosavadní připojení přestane platit.")}</p>}
      <p style={{ marginTop: 10 }}>{t("Kód")} <strong className="connect-code">{code}</strong></p>
      <p className="sub" style={{ marginTop: 6 }}>{t("Musí být stejný jako kód, který vypsal příkaz ve složce projektu. Potvrď jen, když jsi ten příkaz právě pustil ty nebo tvůj agent.")}</p>
      <PermitsChoice id={`connect-permits-${id}`} checked={permits} onChange={setPermits} />
      {twins.length > 0 && <p className="sub" style={{ marginTop: 8 }}>{t("Tuhle složku jsi možná právě přidal v Kokpitu, ale soubor .kokpit.json se do ní nezapsal. Připoj ji k tomu projektu, ať nevznikne druhý.")}</p>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row-actions">
        {twins.map((p) => (
          <button key={p.id} type="button" className="btn btn-p" disabled={pending} onClick={() => approve(p.id)}>
            {t("Připojit k projektu „{name}“ (přidaný {when}, ještě nenapojený)", { name: p.name, when: p.tokenCreatedAt ? ago(p.tokenCreatedAt, now) : "" })}
          </button>
        ))}
        <button type="button" className={twins.length ? "btn btn-o" : "btn btn-p"} disabled={pending} onClick={() => approve(null)}>
          {pending ? t("Přidávám…") : req.self ? t("Připojit") : twins.length ? t("Přidat nový projekt") : t("Přidat projekt")}
        </button>
        <button type="button" className="btn btn-o" disabled={pending}
                onClick={() => start(async () => { await refuseConnectAction(id); setRefused(true); })}>{t("Odmítnout")}</button>
      </div>
    </div>
  );
}

/**
 * "Povolovat příkazy tohoto projektu z Kokpitu" — unticked by default. Its value goes into the project's local config
 * (`permits`), which is what `kokpit.py permit` obeys on the owner's computer.
 */
function PermitsChoice({ id, checked, onChange }: { id: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="permits-choice">
      <label className="tabs-choice-item" htmlFor={id}>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={`${id}-h`} />
        <span>{t("Povolovat příkazy tohoto projektu z Kokpitu")}</span>
      </label>
      <p className="sub" id={`${id}-h`} style={{ marginTop: 2, fontSize: 13 }}>{t("Když se agent v terminálu zeptá, jestli smí něco spustit, přijde otázka i do Kokpitu. Kdo zná heslo do Kokpitu, může na tvém počítači povolit příkaz, o který agent požádá.")}</p>
    </div>
  );
}

// The File System Access API (Chrome and Edge on a computer): a folder picked or dropped on the page, with leave to write.
type FileH = { getFile: () => Promise<File>; createWritable: () => Promise<{ write: (d: string) => Promise<void>; close: () => Promise<void> }> };
type DirH = {
  kind: "directory"; name: string;
  getFileHandle: (n: string, o?: { create?: boolean }) => Promise<FileH>;
  getDirectoryHandle: (n: string) => Promise<unknown>;
  requestPermission?: (o: { mode: "readwrite" }) => Promise<string>;
};
const canPickFolder = () => typeof window !== "undefined" && "showDirectoryPicker" in window;
/** The technical name of an error, for the small print the owner can report ("SecurityError: …"). */
const techOf = (e: unknown) => {
  const x = e as { name?: unknown; message?: unknown } | null;
  return x && typeof x === "object" && typeof x.name === "string" ? `${x.name}${x.message ? `: ${String(x.message)}` : ""}` : String(e);
};

/** Is this folder Kokpit's own repository (client/kokpit.py and package.json "name": "kokpit")? */
async function isKokpitFolder(dir: DirH): Promise<boolean> {
  try {
    await (await dir.getDirectoryHandle("client") as DirH).getFileHandle("kokpit.py");
    const pkg = JSON.parse(await (await (await dir.getFileHandle("package.json")).getFile()).text()) as { name?: string };
    return pkg.name === "kokpit";
  } catch {
    return false;
  }
}

/** A file under the folder by its path ("public/logo.png"), or null. */
async function fileAt(dir: DirH, path: string): Promise<File | null> {
  try {
    const parts = path.split("/");
    let d = dir;
    for (const p of parts.slice(0, -1)) d = (await d.getDirectoryHandle(p)) as DirH;
    return await (await d.getFileHandle(parts[parts.length - 1])).getFile();
  } catch {
    return null;
  }
}

/** Where projects usually keep their logo or icon, best first. SVG and ICO are drawn into a PNG by the browser. */
const LOGO_FILES = [
  "logo.svg", "logo.png", "logo.webp", "icon.svg", "icon.png", "public/logo.svg", "public/logo.png", "public/icon.svg", "public/icon.png",
  "public/icon-512.png", "public/icon-192.png", "public/apple-touch-icon.png", "public/apple-icon.png", "app/icon.svg", "app/icon.png",
  "src/app/icon.svg", "src/app/icon.png", "app/apple-icon.png", "src/app/apple-icon.png", "assets/logo.svg", "assets/logo.png",
  "assets/icon.png", "static/logo.png", "static/icon.png", "docs/logo.png", ".github/logo.png", "favicon.svg", "favicon.png",
  "public/favicon.svg", "public/favicon.png", "static/favicon.png", "favicon.ico", "public/favicon.ico", "app/favicon.ico",
  "src/app/favicon.ico", "static/favicon.ico",
];

/** The image drawn into a 256 px square PNG (contain, transparent around); null when it cannot be read or is tiny. */
async function squarePng(file: File): Promise<{ blob: Blob; side: number } | null> {
  if (!file.size || file.size > 3_000_000) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const svg = /\.svg$/i.test(file.name);
    const w = img.naturalWidth || 256, h = img.naturalHeight || 256;
    const side = svg ? 512 : Math.max(w, h);
    if (side < 32) return null;
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    if (!g) return null;
    const k = 256 / Math.max(w, h);
    g.drawImage(img, (256 - w * k) / 2, (256 - h * k) / 2, w * k, h * k);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
    return blob ? { blob, side } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The folder's logo, if it has an obvious one: the first that is big enough (≥ 96 px or a drawing), else the biggest found. */
async function folderLogo(dir: DirH): Promise<{ blob: Blob; path: string } | null> {
  let best: { blob: Blob; path: string; side: number } | null = null;
  for (const path of LOGO_FILES) {
    const f = await fileAt(dir, path);
    const img = f && await squarePng(f);
    if (!img) continue;
    if (img.side >= 96) return { blob: img.blob, path };
    if (!best || img.side > best.side) best = { ...img, path };
  }
  return best;
}

type PickErr = { text: string; tech?: string | null; open?: string | null };
type Made = { slug: string; token: string };
/** A project already named after the folder that no session has connected to yet (an interrupted attempt, made by hand). */
type Twin = { id: string; slug: string; name: string };
/**
 * Nový projekt's state, kept outside the component: an action's fresh page mounts the app anew whenever the address was
 * changed in the browser (pushState — "Přidat projekt" in the left panel), and a folder chosen, a project just made or
 * its token must not vanish with it (it did: the project was made, the page showed the empty pick again). Forgotten on
 * leaving Nový projekt (App.tsx); `gen` keeps an answer that comes after that from writing into the next visit.
 */
type Flow = {
  /** The folder is chosen (read only so far): the next tap asks the browser for writing, on its own tap. */
  picked: DirH | null;
  busy: boolean;
  step: string | null;
  err: PickErr | null;
  /**
   * A quiet word, never an error: a pick closed without a folder twice in a row (`AbortError`: dragging works too), or
   * the page was reloaded while the folder window was open (`reload`: pick it again).
   */
  hint: string | null;
  aborts: number;
  /** "Povolovat příkazy tohoto projektu z Kokpitu" — written into the folder's file (`permits`), unticked by default. */
  permits: boolean;
  done: { slug: string; name: string; ignored: boolean; self: boolean; logo: string | null } | null;
  /** The project exists but the file could not be written into the folder: it is saved through a save window. */
  save: { slug: string; token: string; name: string; text: string; dir: DirH; self: boolean; tech: string | null; unwritten: boolean } | null;
  /** The token shown once (made by hand, or the file could not be saved). */
  made: Made | null;
  /** „Připojit složku“ found a project of the folder's name nobody connected to: connect to it, or make a new one. */
  twin: Twin | null;
};
const FLOW0: Flow = { picked: null, busy: false, step: null, err: null, hint: null, aborts: 0, permits: false, done: null, save: null, made: null, twin: null };
const flow = { s: FLOW0, gen: 0, subs: new Set<() => void>() };
const flowSubscribe = (fn: () => void) => { flow.subs.add(fn); return () => { flow.subs.delete(fn); }; };
/** Changes the state — only while the visit `gen` lasts (undefined = now). */
function setFlow(patch: Partial<Flow> | ((s: Flow) => Partial<Flow>), gen = flow.gen) {
  if (gen !== flow.gen) return;
  flow.s = { ...flow.s, ...(typeof patch === "function" ? patch(flow.s) : patch) };
  flow.subs.forEach((fn) => fn());
}
const useFlow = () => useSyncExternalStore(flowSubscribe, () => flow.s, () => FLOW0);
/** Leaving Nový projekt (App.tsx): the next visit starts clean. */
export function forgetNewProject() {
  if (flow.s === FLOW0) return;
  void forgetKeptFolder();
  flow.gen++;
  flow.s = FLOW0;
  flow.subs.forEach((fn) => fn());
}

/**
 * Nový projekt from a folder of this computer: the project gets the folder's name and the page writes `.kokpit.json`
 * (address + token) into the folder — the session working there finds it by itself (client/kokpit.py). In a git
 * repository the file is added to .gitignore; an obvious logo in the folder becomes the project's logo. The token is
 * shown nowhere; if writing fails, the file goes through a save window, or the token is shown once.
 * Every failure says what happened in a sentence, with the error's technical name in small print, and leaves a way on.
 * While the window is open, a folder is chosen or a result is on the screen, the panel carries `data-unsaved`: a new
 * build is offered by the bar, never loaded under it. The chosen folder is kept in IndexedDB (`folderkeep.ts`), so a
 * reload — also the one „Připojit složku“ does itself when this page is an older build than the served one, before
 * any project is made — brings it back with one tap left.
 */
function FolderPick() {
  const { go, projects, newerBuild, loadNewVersion } = useBoard();
  const can = useSyncExternalStore(noSub, canPickFolder, () => false);
  const [over, setOver] = useState(false);
  const { picked, busy, step, err, hint, permits, done, save, twin } = useFlow();
  // After a reload: the folder chosen before it, or a word that the reload came while the folder window was open.
  useEffect(() => {
    const gen = flow.gen;
    const idle = (s: Flow) => !s.picked && !s.busy && !s.step && !s.done && !s.save && !s.made;
    if (!idle(flow.s)) return;
    const lost = takePickingInterrupted();
    void readKeptFolder<DirH>().then((k) => {
      if (k) setFlow((s) => (idle(s) ? { picked: k.handle, permits: k.permits, err: null, hint: null } : {}), gen);
      else if (lost) setFlow((s) => (idle(s) ? { hint: "reload" } : {}), gen);
    });
  }, []);
  const saveFile = async () => {
    if (!save) return;
    const gen = flow.gen;
    setFlow({ err: null });
    try {
      const h = await (window as unknown as { showSaveFilePicker: (o: object) => Promise<FileH> })
        .showSaveFilePicker({ suggestedName: FOLDER_FILE, startIn: save.dir });
      const w = await h.createWritable();
      await w.write(save.text);
      await w.close();
      await verifyFile(async () => h, save.text); // the saved file reads back as written, or it is no success
      setFlow({ done: { slug: save.slug, name: save.name, ignored: false, self: save.self, logo: null }, save: null }, gen);
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") setFlow({ err: { text: t("Soubor se neuložil — okno se zavřelo. Zkus to znovu, nebo si nech ukázat token.") } }, gen);
      else if (e instanceof NotWrittenError) setFlow({ err: { text: t("Prohlížeč soubor nezapsal. Nech si ukázat token a ulož ho podle návodu."), tech: techOf(e) } }, gen);
      else setFlow({ err: { text: t("Soubor se nepodařilo uložit. Nech si ukázat token a ulož ho podle návodu."), tech: techOf(e) } }, gen);
    }
  };
  /** `into`: a twin project to connect the folder to, or "new" = make a new project even though a twin exists. */
  const connect = async (dir: DirH, into?: Twin | "new") => {
    const gen = flow.gen;
    const set = (p: Partial<Flow> | ((s: Flow) => Partial<Flow>)) => setFlow(p, gen);
    set({ err: null, hint: null, twin: null, busy: true, step: t("Připojuji složku „{name}“…", { name: dir.name }) });
    let made: (Made & { id: string | null; self: boolean; text: string }) | null = null;
    let reloading = false;
    /** The project exists, the file is not in the folder: never lose its token — a save window, or the token shown. */
    const fallback = (tech: string | null, unwritten = false) => {
      if (!made) return;
      void forgetKeptFolder();
      if ("showSaveFilePicker" in window) set({ picked: null, save: { slug: made.slug, token: made.token, name: dir.name, text: made.text, dir, self: made.self, tech, unwritten } });
      else set({ picked: null, made: { slug: made.slug, token: made.token }, err: unwritten ? { text: t("Prohlížeč soubor do složky nezapsal. Ulož ho podle návodu níž."), tech } : null });
    };
    try {
      // This page is an older build than the served one: Next would answer the action below with a hard navigation —
      // the project made, its token and the file lost. Load the new build first; the folder waits in IndexedDB.
      const newer = await newerBuild();
      if (newer) {
        if (readReloadedFor() === newer) {
          set({ err: { text: t("Kokpit má novou verzi, ale stránka ji zatím nenačetla. Zkus to za chvíli znovu."), tech: `build ${newer}` } });
          return;
        }
        reloading = true;
        set({ step: t("Načítám novou verzi Kokpitu — vybraná složka počká…") });
        await keepFolder(dir, flow.s.permits);
        loadNewVersion(newer);
        return;
      }
      // writing is asked for first, while this tap still counts as the owner's; refused or impossible = the save window
      let writable: string | true = true;
      try {
        if (dir.requestPermission) { const st = await dir.requestPermission({ mode: "readwrite" }); if (st !== "granted") writable = `requestPermission: ${st}`; }
      } catch (e) { writable = techOf(e); }
      let existing: string | null | undefined;
      try {
        const raw = JSON.parse(await (await (await dir.getFileHandle(FOLDER_FILE)).getFile()).text()) as { project?: unknown };
        existing = typeof raw.project === "string" ? raw.project : null;
      } catch { existing = undefined; /* not there (or unreadable): good */ }
      if (existing !== undefined) {
        void forgetKeptFolder();
        const known = projects.find((p) => p.project.slug === existing && !p.project.archived);
        set({ err: { text: known ? t("Tahle složka je už připojená k projektu „{name}“.", { name: known.project.name }) : t("Tahle složka už soubor .kokpit.json má — je připojená. Když ho smažeš, půjde připojit znovu."), open: known?.project.slug ?? null } });
        return;
      }
      const self = await isKokpitFolder(dir);
      if (self && projects.some((p) => p.project.isSelf && !!p.project.tokenHint)
          && !confirm(t("Tohle je složka Kokpitu a Kokpit už je připojený. Připojit znovu? Dosavadní připojení přestane platit."))) return;
      if (!self && !into) {
        // a project of this name nobody has connected to yet (an attempt cut off after the project was made): offer it
        const name = cleanLine(dir.name).slice(0, 80);
        const same = projects.find((p) => isUnconnected(p.project) && p.project.name === name);
        if (same) { set({ twin: { id: same.project.id, slug: same.project.slug, name: same.project.name } }); return; }
      }
      const to = into && into !== "new" ? into : null;
      set({ step: self ? t("Připojuji {agent4} ve složce Kokpitu…", agentVars(UNKNOWN)) : to ? t("Připojuji složku k projektu „{name}“…", { name: to.name }) : t("Zakládám projekt „{name}“…", { name: dir.name }) });
      let r: Result<{ slug: string; token: string; id?: string }>;
      if (self) r = await connectSelfFolderAction();
      else if (to) {
        // nobody uses its token (no session has checked in): a new one goes into the folder
        const g = await regenerateTokenAction(to.id);
        r = g.ok ? { ok: true, slug: to.slug, token: String(g.token), id: to.id } : g;
      } else r = await createFolderProjectAction(dir.name);
      if (!r.ok) { set({ err: { text: r.error } }); return; }
      // the pointers to the guide and the client are built from this page's own origin (`folderfile.ts`)
      const text = folderFileText({ url: window.location.origin, token: r.token, project: r.slug, lang: getLang(), permits: flow.s.permits });
      made = { slug: r.slug, token: r.token, id: r.id ? String(r.id) : null, self, text };
      try {
        if (writable !== true) throw new Error(writable);
        // written, closed and read back through a fresh handle: "added" only for a file that is really in the folder
        await writeFolderFile(dir, text);
      } catch (e) {
        fallback(writable !== true ? writable : techOf(e), e instanceof NotWrittenError);
        return;
      }
      let ignored = false;
      try {
        await dir.getDirectoryHandle(".git"); // only a git repository needs it
        const gi = await dir.getFileHandle(".gitignore", { create: true });
        const old = await (await gi.getFile()).text();
        if (!old.split(/\r?\n/).some((l) => l.trim() === FOLDER_FILE)) {
          const w = await gi.createWritable();
          await w.write(`${old}${old && !old.endsWith("\n") ? "\n" : ""}${FOLDER_FILE}\n`);
          await w.close();
        }
        ignored = true;
      } catch { /* no git here, or .gitignore cannot be written: the note below says so */ }
      set({ picked: null, done: { slug: r.slug, name: to ? to.name : dir.name, ignored, self, logo: null } });
      void forgetKeptFolder();
      // an obvious logo in the folder becomes the project's logo (its session can still change it); quietly, best effort
      const id = made.id;
      if (id && !self) void (async () => {
        try {
          const logo = await folderLogo(dir);
          if (!logo) return;
          const fd = new FormData();
          fd.append("logo", new File([logo.blob], "logo.png", { type: "image/png" }));
          const up = await uploadLogoAction(id, fd, "folder");
          if (up.ok) set((s) => (s.done ? { done: { ...s.done, logo: logo.path } } : {}));
        } catch { /* no logo then */ }
      })();
    } catch (e) {
      if (made) fallback(techOf(e));
      else set({ err: { text: t("Složku se nepodařilo připojit. Zkus ji sem přetáhnout myší, nebo ji připoj příkazem níž."), tech: techOf(e) } });
    } finally {
      if (!reloading) set({ busy: false, step: null });
    }
  };
  const pick = async () => {
    const gen = flow.gen;
    const set = (p: Partial<Flow> | ((s: Flow) => Partial<Flow>)) => setFlow(p, gen);
    set({ err: null, twin: null, hint: null, step: t("Vyber složku v okně, které se otevřelo…") });
    const w = window as unknown as { showDirectoryPicker: (o?: object) => Promise<DirH> };
    let dir: DirH;
    markPicking(true);
    try {
      // read only: the browser asks just "view files?" — writing is asked for on the next tap (owner 8. 12. 2026: a
      // pick with writing in one go ended without a word). `id` remembers the last place; the first time: Documents.
      try {
        dir = await w.showDirectoryPicker({ id: "kokpit-projekt", startIn: "documents" });
      } catch (e) {
        // options this browser does not take are refused before any window opens: once more without them
        if (!(e instanceof TypeError)) throw e;
        dir = await w.showDirectoryPicker();
      }
    } catch (e) {
      // AbortError = the window was closed without a folder (or the browser itself refused the folder and said so in
      // its own window): no error, but never silence — a quiet word that nothing was picked and that dragging works too.
      if ((e as { name?: string })?.name === "AbortError") { set((s) => ({ step: null, aborts: s.aborts + 1, hint: "AbortError" })); return; }
      set({ step: null, err: { text: t("Okno pro výběr složky se nepodařilo použít. Přetáhni složku projektu sem myší (to jde vždycky), nebo ji připoj příkazem níž."), tech: techOf(e) } });
      return;
    } finally {
      markPicking(false);
    }
    set({ step: null, picked: dir, aborts: 0, hint: null });
    void keepFolder(dir, flow.s.permits);
  };
  const drop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const item = e.dataTransfer.items[0] as unknown as { getAsFileSystemHandle?: () => Promise<DirH | { kind: "file" } | null> } | undefined;
    try {
      const h = await item?.getAsFileSystemHandle?.();
      if (h?.kind === "directory") { setFlow({ err: null, hint: null, twin: null, picked: h }); void keepFolder(h, flow.s.permits); }
      else setFlow({ err: { text: t("Přetáhni sem složku projektu (ne soubor).") } });
    } catch (x) {
      setFlow({ err: { text: t("Přetaženou složku se nepodařilo otevřít. Zkus Vybrat složku…, nebo ji připoj příkazem níž."), tech: techOf(x) } });
    }
  };
  const errLine = err && (
    <p className="err" role="alert">
      {err.text}
      {err.tech && <small className="err-tech">{err.tech}</small>}
    </p>
  );
  if (save) return (
    <div className="panel" style={{ padding: 16 }} data-unsaved="">
      <p style={{ fontWeight: 650 }}>{save.self ? t("Kokpit je připojený — zbývá uložit soubor do jeho složky.") : t("Projekt „{name}“ je založený — zbývá uložit soubor do složky.", { name: save.name })}</p>
      <p className="sub" style={{ marginTop: 4 }}>{save.unwritten
        ? t("Prohlížeč soubor do složky nezapsal, i když hlásil, že ano. Klepni na Uložit soubor: otevře se okno rovnou v té složce, název .kokpit.json nech a potvrď.")
        : t("Prohlížeč nedovolil zapsat do složky přímo. Klepni na Uložit soubor: otevře se okno rovnou v té složce, název .kokpit.json nech a potvrď.")}</p>
      {save.tech && <p className="sub"><small className="err-tech">{save.tech}</small></p>}
      {errLine}
      <div className="row-actions">
        <button type="button" className="btn btn-p" onClick={() => void saveFile()}>{t("Uložit soubor…")}</button>
        <button type="button" className="btn btn-o" onClick={() => setFlow({ save: null, err: null, made: { slug: save.slug, token: save.token } })}>{t("Ukázat token")}</button>
      </div>
    </div>
  );
  if (done) return (
    <div className="panel" style={{ padding: 16 }} role="status" data-unsaved="">
      <p style={{ fontWeight: 650 }}>{done.self ? t("Složka Kokpitu je připojená k projektu Kokpit.") : t("Projekt „{name}“ je přidaný.", { name: done.name })}</p>
      <p style={{ marginTop: 8, fontWeight: 650 }}>{t("Teď je řada na tobě:")}</p>
      <ol className="how3">
        <li>{t("Spusť v té složce {program4}.", agentVars(UNKNOWN, "long"))}</li>
        <li>{t("Řekni mu: „{say}“", { say: t(CONNECT_SAY) })}</li>
        {!done.self && <li>{t("Počkej pár minut — {agent} si projekt sám nastaví (ikonu a karty). Do té doby má u sebe přesýpací hodiny.", agentVars(UNKNOWN))}</li>}
      </ol>
      {done.logo && <p className="sub" style={{ marginTop: 4 }}>{t("Logo jsem vzal ze složky ({file}).", { file: done.logo })}</p>}
      <p className="sub" style={{ marginTop: 4 }}>{done.ignored ? t("Do .gitignore jsem ho přidal, takže se nedostane do repozitáře.") : t("Je v něm token projektu: nikam ho neposílej a nedávej do repozitáře.")}</p>
      <p className="sub" style={{ marginTop: 4 }}>{t("Když {agent} soubor .kokpit.json ve složce nenajde, řekne ti to — při potvrzení připojení pak vyber tenhle projekt, ne nový.", agentVars(UNKNOWN))}</p>
      <div className="row-actions"><button type="button" className="btn btn-p" onClick={() => go(`/p/${done.slug}`)}>{t("Otevřít projekt")}</button></div>
    </div>
  );
  if (!can) return null;
  return (
    <div className={`panel folder-drop${over ? " over" : ""}`} style={{ padding: 16 }} data-unsaved={picked || busy || step ? "" : undefined}
         onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => void drop(e)}>
      <p style={{ fontWeight: 650 }}>{t("Vyber složku projektu")}</p>
      <p className="sub" style={{ marginTop: 2 }}>{t("Projekt se bude jmenovat podle ní. Nebo ji sem přetáhni.")}</p>
      {!picked && !busy && (
        <ol className="how3" aria-label={t("Jak to proběhne")}>
          <li><b>{t("Ty:")}</b> {t("vybereš nebo přetáhneš složku.")}</li>
          <li><b>{t("Ty:")}</b> {t("v té složce spustíš {program4}. Řekneš mu „{say}“", { ...agentVars(UNKNOWN, "long"), say: t(CONNECT_SAY) })}</li>
          <li><b>{t("{Agent}:", agentVars(UNKNOWN))}</b> {t("projekt si sám nastaví — ikonu a karty. Pár minut.")}</li>
        </ol>
      )}
      {step && <p className="sub" role="status" style={{ marginTop: 8 }}>{step}</p>}
      {errLine}
      {err?.open && <div className="row-actions"><button type="button" className="btn btn-o btn-sm" onClick={() => go(`/p/${err.open}`)}>{t("Otevřít projekt")}</button></div>}
      {hint && !err && (
        <p className="pick-hint" role="status">
          {hint === "reload"
            ? t("Stránka se načetla znovu, zatímco bylo otevřené okno pro výběr složky, a výběr se ztratil. Vyber složku ještě jednou, nebo ji sem přetáhni.")
            : t("Složku se přes okno nepodařilo vybrat — přetáhni ji sem myší z průzkumníka souborů, to funguje v každém prohlížeči.")}
          <small className="err-tech">{hint}</small>
        </p>
      )}
      {picked && !busy && <p style={{ marginTop: 8 }}>{t("Vybraná složka: „{name}“", { name: picked.name })}</p>}
      {picked && <PermitsChoice id="folder-permits" checked={permits} onChange={(v) => { setFlow({ permits: v }); void keepFolder(picked, v); }} />}
      {picked && twin && !busy && (
        <p className="sub" role="status" style={{ marginTop: 8 }}>
          {t("Projekt „{name}“ v Kokpitu už je, ale žádná relace se k němu zatím nepřipojila — nejspíš z přerušeného pokusu. Připoj složku k němu, nebo založ nový.", { name: twin.name })}
        </p>
      )}
      <div className="row-actions">
        {picked && twin
          ? <>
              <button type="button" className="btn btn-p" disabled={busy} onClick={() => void connect(picked, twin)}>{t("Připojit k „{name}“", { name: twin.name })}</button>
              <button type="button" className="btn btn-o" disabled={busy} onClick={() => void connect(picked, "new")}>{t("Založit nový projekt")}</button>
              <button type="button" className="btn btn-t" disabled={busy} onClick={() => go(`/p/${twin.slug}`)}>{t("Otevřít projekt")}</button>
            </>
          : picked
          ? <>
              <button type="button" className="btn btn-p" disabled={busy} onClick={() => void connect(picked)}>{busy ? t("Přidávám…") : t("Připojit složku")}</button>
              <button type="button" className="btn btn-o" disabled={busy} onClick={() => { setFlow({ picked: null, err: null, twin: null }); void forgetKeptFolder(); }}>{t("Vybrat jinou")}</button>
            </>
          : <button type="button" className="btn btn-p" disabled={busy || !!step} onClick={() => void pick()}>{t("Vybrat složku…")}</button>}
      </div>
    </div>
  );
}

export function NewProject() {
  const { go } = useBoard();
  const { made } = useFlow();
  const [copied, setCopied] = useState(false);
  const origin = useOrigin();
  const connectId = useSyncExternalStore(() => () => {}, () => new URLSearchParams(window.location.search).get("pripojit"), () => null);
  const command = `python3 -I kokpit.py connect ${origin}`;
  return (
    <div className="wrap"><div className="page-narrow" style={{ maxWidth: 860 }}>
      <header className="phead"><h1>{t("Nový projekt")}</h1></header>
      <div className="section" style={{ marginTop: 16, display: "grid", gap: 14 }}>
        {connectId && <ConnectConfirm id={connectId} />}
        {made ? (
          <div style={{ display: "grid", gap: 14 }}>
            <TokenOnce slug={made.slug} token={made.token} />
            <NewLogo slug={made.slug} />
            <div><button type="button" className="btn btn-p" onClick={() => go(`/p/${made.slug}`)}>{t("Otevřít projekt")}</button></div>
          </div>
        ) : (
          <>
            {!connectId && <FolderPick />}
            {!connectId && (
              <div className="panel" style={{ padding: 16 }}>
                <p style={{ fontWeight: 650 }}>{t("Ze složky projektu")}</p>
                <ol className="connect-steps">
                  <li>{t("Ve složce projektu řekni {agent3}: „Připoj tenhle projekt ke Kokpitu.“ Nebo tam sám pusť:", agentVars(UNKNOWN, "long"))}
                    <pre className="token-box" style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>{command}</pre>
                    <button type="button" className="btn btn-o btn-sm" style={{ marginTop: 8 }}
                            onClick={async () => { try { await navigator.clipboard.writeText(command); setCopied(true); } catch { setCopied(false); } }}>
                      <IconCopy size={16} /> {copied ? t("Zkopírováno") : t("Kopírovat příkaz")}
                    </button>
                  </li>
                  <li>{t("Příkaz vypíše odkaz a kód. Odkaz otevři, porovnej kód a klepni na Přidat projekt.")}</li>
                  <li>{t("Hotovo — projekt se jmenuje podle složky; {agent} v té složce mu pak nastaví ikonu a karty.", agentVars(UNKNOWN))}</li>
                </ol>
                <p className="sub" style={{ marginTop: 8 }}>{t("kokpit.py je ve složce client/ repozitáře Kokpitu, nebo si ho stáhni z {url}. Token vznikne na tvém počítači a nikam se nevypisuje.", { url: `${origin}/kokpit.py` })}</p>
              </div>
            )}
            <details className="fold">
              <summary>{t("Založit ručně")} <IconChevron size={14} /></summary>
              <div className="panel" style={{ padding: 16, marginTop: 6 }}>
                <ProjectForm onSaved={(r) => setFlow({ made: { slug: r.slug, token: r.token ?? "" } })} />
              </div>
            </details>
          </>
        )}
      </div>
    </div></div>
  );
}

function NewLogo({ slug }: { slug: string }) {
  const { projects } = useBoard();
  const p = projects.find((x) => x.project.slug === slug);
  return p ? <LogoUpload project={p.project} /> : null;
}
