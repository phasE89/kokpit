/** Database rows → model objects. */
import { isEffort, isModel } from "../msgsettings.ts";
import { isIcon } from "../icon.ts";
import { isTab, parseAreas, parseLinks, type Item, type Metric, type Project, type Tab } from "../model.ts";

type Row = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : null);

export const ITEM_COLS = ["id", "project_id", "kind", "key", "owner", "area", "grp", "title", "body", "status", "priority", "due",
  "sort", "answer", "answer_note", "answered_at", "model", "effort", "result", "done_at", "created_by", "created_at", "updated_at"];

export function toItem(r: Row): Item {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    kind: r.kind as Item["kind"],
    key: s(r.key),
    owner: (s(r.owner) as Item["owner"]) ?? null,
    area: s(r.area),
    grp: s(r.grp),
    title: String(r.title),
    body: r.body && typeof r.body === "object" ? (r.body as Record<string, unknown>) : {},
    status: r.status as Item["status"],
    priority: Number(r.priority ?? 0),
    due: s(r.due),
    sort: Number(r.sort ?? 0),
    answer: s(r.answer),
    answerNote: s(r.answer_note),
    answeredAt: s(r.answered_at),
    model: isModel(r.model) ? r.model : null,
    effort: isEffort(r.effort) ? r.effort : null,
    result: s(r.result),
    doneAt: s(r.done_at),
    createdBy: r.created_by === "martin" ? "martin" : "claude",
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export const PROJECT_COLS = ["id", "slug", "name", "color", "color2", "description", "sort", "areas", "links", "primary_metric",
  "heartbeat_at", "archived_at", "token_hint", "token_created_at", "logo_hash", "push", "tabs", "now_tickets",
  "work_model", "work_effort", "work_settings_at", "is_self", "setup_done_at", "icon", "logo_by", "agent"];

export function toProject(r: Row): Project {
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    color: String(r.color),
    color2: s(r.color2),
    description: String(r.description ?? ""),
    sort: Number(r.sort ?? 0),
    areas: parseAreas(r.areas),
    links: parseLinks(r.links),
    primaryMetric: s(r.primary_metric),
    heartbeatAt: s(r.heartbeat_at),
    archived: !!r.archived_at,
    tokenHint: s(r.token_hint),
    tokenCreatedAt: s(r.token_created_at),
    logoHash: s(r.logo_hash),
    // a logo written without `logo_by` (an older script) counts as the owner's: a session never overwrites it
    logoBy: r.logo_hash ? (r.logo_by === "folder" || r.logo_by === "session" ? r.logo_by : "owner") : null,
    icon: isIcon(r.icon) ? r.icon : null,
    unreadMsgs: Number(r.unread_msgs ?? 0),
    waitingAsks: Number(r.waiting_asks ?? 0),
    push: r.push === undefined ? true : !!r.push,
    nowTickets: !!r.now_tickets,
    work: { model: isModel(r.work_model) ? r.work_model : null, effort: isEffort(r.work_effort) ? r.work_effort : null, at: r.work_settings_at ? new Date(r.work_settings_at as string).toISOString() : null },
    isSelf: !!r.is_self,
    tabs: Array.isArray(r.tabs) ? (r.tabs as unknown[]).filter((t): t is Tab => isTab(String(t))) : null,
    setupDoneAt: r.setup_done_at === undefined ? undefined : s(r.setup_done_at),
    agent: s(r.agent),
  };
}

export function toMetric(r: Row): Metric {
  return {
    key: String(r.key),
    area: String(r.area ?? ""),
    label: String(r.label),
    grp: String(r.grp ?? ""),
    value: Number(r.value),
    unit: String(r.unit ?? ""),
    good: (r.good as Metric["good"]) ?? "up",
    sort: Number(r.sort ?? 0),
    cumulative: r.cumulative === true,
    updatedAt: String(r.updated_at),
  };
}

/** API shape of an item (snake_case, nulls kept). */
export function apiItem(i: Item) {
  return {
    id: i.id, key: i.key, kind: i.kind, owner: i.owner, area: i.area, grp: i.grp, title: i.title, body: i.body,
    status: i.status, priority: i.priority, due: i.due, sort: i.sort, answer: i.answer, answer_note: i.answerNote,
    answered_at: i.answeredAt, model: i.model, effort: i.effort, result: i.result, done_at: i.doneAt, created_by: i.createdBy, created_at: i.createdAt,
    updated_at: i.updatedAt,
  };
}
