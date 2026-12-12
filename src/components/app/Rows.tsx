"use client";
/**
 * The row ("flight strip"): urgency band, optional checkbox, kind icon, title (2 lines max) with a word tag only for
 * "spěchá / po termínu / dnes", at most one short line under it, the quick action. Tapping the row anywhere else opens
 * the item's detail (one way to details, same gesture everywhere) — the row never jumps elsewhere.
 */
import { STAV_LABEL } from "@/lib/tickets";
import { useId, useRef, type ReactNode } from "react";
import { draftKey } from "@/lib/draft";
import { useDraft } from "./useDraft";
import { SettingsTag, ProjectMsgSettings, useMsgSettings } from "./MsgSettings";
import { useBoard } from "./state";
import { AreaMark } from "../Flag";
import { IconPlus, IconRight } from "../Icons";
import { KindIcon, kindOf } from "./kinds";
import { PostedAt, ProjectMark, useAgent } from "./common";
import { answerLabel, decisionOf, primaryOption, urgencyOf, type Item, type Owner, type Project, type Stripe } from "@/lib/model";
import { whenText } from "@/lib/time";
import { czTypo } from "@/lib/text";
import { t } from "@/lib/i18n";

export function Row({ it, stripe, tag, control, meta, actions, closed, thumb }: {
  it: Item; stripe: Stripe; tag?: string | null; control?: ReactNode; meta?: ReactNode; actions?: ReactNode; closed?: boolean; thumb?: ReactNode;
}) {
  const { openDetail } = useBoard();
  const k = kindOf(it);
  return (
    <li className={`row${closed ? " closed" : ""}${it.pending ? " is-pending" : ""}`} data-status={it.status}>
      <span aria-hidden className={`band ${stripe}`} />
      <div className="row-main">
        {control}
        <span className="kind" aria-hidden title={k.label}><KindIcon kind={k.k} size={17} /></span>
        <div className="row-body">
          <h3 className="row-title">
            <button type="button" className="row-open" onClick={() => openDetail(it.id)}>
              <span className="sr-only">{k.label}: </span>
              {tag && <span className={`tag ${stripe === "red" ? "red" : "amber"}`}>{t(tag)}</span>}
              {czTypo(it.title)}
            </button>
          </h3>
          {meta && <div className="row-sub">{meta}</div>}
          {actions && <div className="row-actions">{actions}</div>}
        </div>
        {thumb}
        <span className="row-chev" aria-hidden><IconRight size={16} /></span>
      </div>
    </li>
  );
}

export function Check({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: () => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={onChange} />
    </label>
  );
}

/** Pieces of the line under the title, separated by a thin dot; empty pieces dropped. */
function Meta({ parts }: { parts: ReactNode[] }) {
  const shown = parts.filter((p) => p !== null && p !== undefined && p !== false && p !== "");
  if (!shown.length) return null;
  return <>{shown.map((p, i) => <span key={i} className="mp">{p}</span>)}</>;
}

/** Project logo (lists across projects) and the area flag (unless the context is that area). */
function useWhere(it: Item, showProject?: boolean, hideArea?: boolean): ReactNode {
  const { byId } = useBoard();
  const p = byId.get(it.projectId)?.project;
  if (!p) return null;
  const a = it.area && !hideArea ? p.areas.find((x) => x.code === it.area) : null;
  if (!showProject && !a) return null;
  return (
    <span className="where">
      {showProject && <ProjectMark project={p} size={16} />}
      {a && <AreaMark area={a.code} flag={a.flag} label={a.label} />}
    </span>
  );
}

/** Date once: relative within a week ("za 3 dny"), otherwise the day; the word tag already says "dnes". */
function useWhen(it: Item, tag: string | null): string | null {
  const { today } = useBoard();
  if (!it.due) return null;
  const cas = typeof it.body.cas === "string" ? it.body.cas : null;
  if (tag === "dnes") return cas ? cas.replace(/^0/, "") : null;
  return whenText(it.due, cas, today, tag === "po termínu");
}

// ---------------------------------------------------------------------------------------------------------------

export function DecisionRow({ it, showProject, onSent, time }: { it: Item; showProject?: boolean; onSent?: (it: Item, label: string) => void; time?: boolean }) {
  const { answer, errors, today } = useBoard();
  const a = useAgent(it.projectId);
  const d = decisionOf(it);
  const sent = it.status === "answered" || it.status === "working";
  const u = urgencyOf(it, today);
  const prim = sent ? null : primaryOption(d);
  const err = errors[it.id];
  const imgs = Number(it.body._imgs ?? 0);
  const where = useWhere(it, showProject);
  const when = useWhen(it, u.tag);
  const meta = sent
    ? <Meta parts={[where, <>{it.status === "working" ? `${t("{Agent} na tom dělá", a)} · ` : ""}<b>{answerLabel(d, it.answer)}</b></>, it.model || it.effort ? <SettingsTag model={it.model} effort={it.effort} /> : null]} />
    : <Meta parts={[where, time ? <PostedAt it={it} /> : null, when, czTypo(d.dopad ?? d.lead ?? "")]} />;
  return (
    <Row it={it} stripe={sent ? "grey" : u.stripe} tag={sent ? null : u.tag} meta={meta}
         thumb={imgs > 0 ? (
           // eslint-disable-next-line @next/next/no-img-element -- small server-made thumbnail, private route
           <img className="row-thumb" src={typeof it.body._thumb === "string" ? `/media/asset/${it.body._thumb}?t=2` : `/media/item/${it.id}/0?w=96`} alt="" width={44} height={44} loading="lazy" decoding="async" />
         ) : null}
         actions={(prim || it.status === "answered" || err) && (
           <>
             {prim && (
               <button type="button" className="btn btn-p btn-sm btn-wrap" disabled={it.pending}
                       onClick={() => { void answer(it, prim.id, null); onSent?.(it, prim.label); }}>
                 {prim.label}
               </button>
             )}
             {it.status === "answered" && (
               <button type="button" className="btn btn-t btn-sm" disabled={it.pending} onClick={() => void answer(it, null, null)}>{t("Vzít zpět")}</button>
             )}
             {err && <p role="alert" className="err" style={{ flexBasis: "100%" }}>{err}</p>}
           </>
         )} />
  );
}

/** Inside a time group ("Po termínu", "Dnes") the group heading already says what the word tag would. */
const tagIn = (tag: string | null, group?: string) => (group === "late" || group === "today" ? null : tag);

export function TodoRow({ it, showProject, hideArea, group, time }: { it: Item; showProject?: boolean; hideArea?: boolean; group?: string; time?: boolean }) {
  const { setTodo, errors, today } = useBoard();
  const a = useAgent(it.projectId);
  const closed = it.status === "done" || it.status === "dropped";
  const u = urgencyOf(it, today);
  const where = useWhere(it, showProject, hideArea);
  const when = useWhen(it, u.tag);
  const err = errors[it.id];
  const temp = it.id.startsWith("novy-");
  return (
    <Row it={it} stripe={closed ? "grey" : u.stripe} tag={closed ? null : tagIn(u.tag, group)} closed={closed}
         control={<Check checked={closed} disabled={it.pending || it.status === "dropped" || temp}
                         label={closed ? t("Vrátit: {title}", { title: it.title }) : t("Hotovo: {title}", { title: it.title })} onChange={() => setTodo(it.id, closed ? "open" : "done")} />}
         meta={<Meta parts={[
           where,
           time && !closed ? <PostedAt it={it} /> : null,
           closed ? null : when,
           it.status === "working" ? t("{Agent} na tom dělá", a) : null,
           it.status === "dropped" ? t("zrušeno") : null,
           (it.model || it.effort) && it.owner === "claude" && !closed ? <SettingsTag model={it.model} effort={it.effort} /> : null,
         ]} />}
         actions={err ? <p role="alert" className="err" style={{ flexBasis: "100%" }}>{err}</p> : undefined} />
  );
}

export function EventRow({ it, showProject, noDate, group }: { it: Item; showProject?: boolean; noDate?: boolean; group?: string }) {
  const { setTodo, errors, today } = useBoard();
  const done = it.status === "done";
  const u = urgencyOf(it, today);
  const err = errors[it.id];
  const cas = typeof it.body.cas === "string" ? it.body.cas : null;
  const where = useWhere(it, showProject);
  const when = useWhen(it, u.tag);
  return (
    <Row it={it} stripe={done ? "grey" : u.stripe} tag={done || noDate ? null : tagIn(u.tag, group)} closed={done}
         control={<Check checked={done} disabled={it.pending} label={done ? t("Vrátit: {title}", { title: it.title }) : t("Odškrtnout: {title}", { title: it.title })}
                         onChange={() => setTodo(it.id, done ? "open" : "done")} />}
         meta={<Meta parts={[where, done ? null : noDate ? (cas ? cas.replace(/^0/, "") : null) : when]} />}
         actions={err ? <p role="alert" className="err" style={{ flexBasis: "100%" }}>{err}</p> : undefined} />
  );
}

/** `time`: when the item came out (Teď); a termín keeps its own date instead. */
export function AnyRow({ it, showProject, onSent, time }: { it: Item; showProject?: boolean; onSent?: (it: Item, label: string) => void; time?: boolean }) {
  if (it.kind === "decision") return <DecisionRow it={it} showProject={showProject} onSent={onSent} time={time} />;
  if (it.kind === "event") return <EventRow it={it} showProject={showProject} />;
  if (it.kind === "ticket") return <TicketLine it={it} showProject={showProject} time={time} />;
  return <TodoRow it={it} showProject={showProject} time={time} />;
}

/** A Jira ticket in Teď (only an urgent one gets there): no checkbox — Jira closes it, the session reports it. */
function TicketLine({ it, showProject, time }: { it: Item; showProject?: boolean; time?: boolean }) {
  const { today } = useBoard();
  const u = urgencyOf(it, today);
  const where = useWhere(it, showProject);
  const stav = typeof it.body.stav === "string" && it.body.stav in STAV_LABEL ? t(STAV_LABEL[it.body.stav as keyof typeof STAV_LABEL]) : null;
  return <Row it={it} stripe={u.stripe} meta={<Meta parts={[where, time ? <PostedAt it={it} /> : null, typeof it.body.jira === "string" ? it.body.jira : null, stav]} />} />;
}

/**
 * New todo: one field and Enter. Whose/area/date/note are set in the todo's detail afterwards. A task for Claude
 * carries the project's message settings (who should do it) — the control sits between the field and +.
 */
export function AddTodo({ project, owner, area = null }: { project: Project; owner: Owner; area?: string | null }) {
  const { addTodo, errors } = useBoard();
  const a = useAgent(project.id);
  const { text: title, setText: setTitle } = useDraft(draftKey(project.id, "ukol", `${owner}:${area ?? ""}`));
  const { settings } = useMsgSettings(project.id);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const forClaude = owner === "claude";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    setTitle("");
    if (!(await addTodo(project.id, { title: t, owner, area, due: null, note: null, ...(forClaude ? { model: settings.model, effort: settings.effort } : {}) }))) setTitle(t);
  };
  const err = errors[`novy-${project.id}`];
  return (
    <form onSubmit={submit} className={`add-todo${forClaude ? " with-ms" : ""}`}>
      <label htmlFor={id} className="sr-only">{owner === "claude" ? t("Nový úkol pro {agent4}", a) : t("Nový úkol")}</label>
      <input id={id} ref={field} className="field" value={title} maxLength={300} autoComplete="off" enterKeyHint="done"
             placeholder={owner === "claude" ? t("Úkol pro {agent4}…", a) : t("Nový úkol…")} onChange={(e) => setTitle(e.target.value)} />
      {forClaude && <ProjectMsgSettings pid={project.id} field={field} compact />}
      <button type="submit" className="icon-btn add-btn" disabled={!title.trim()} aria-label={t("Přidat úkol")}><IconPlus size={20} /></button>
      {err && <p role="alert" className="err" style={{ gridColumn: "1 / -1" }}>{err}</p>}
    </form>
  );
}
