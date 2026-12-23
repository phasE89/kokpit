"use client";
/**
 * Zprávy: the channel between Martin and the project's Claude session, like a chat — Claude's bubbles left, Martin's
 * right, days as separators. Loaded with the tab (the newest 50, "Načíst starší"); while the tab is open and the
 * window visible it asks every 20 s whether something newer exists (one light query, nothing else). Martin's message
 * reaches the session through /pending.
 *
 * A question: Claude's message with quick replies (`body.odpovedi`). It waits on Martin until it is answered,
 * however many messages come after it (migration 031): by a quick reply, by his own words sent as a reply to it
 * ("Jinak…" or "Odpovědět" on its bubble), or by the session, which closes its question once it has judged a message
 * of his an answer (migration 032; the page learns it with the next poll, `asks`). While it waits, its bubble is
 * marked ("Čeká na tvou odpověď") and carries the replies; when none of the waiting ones is on the screen, a pill
 * above the field says so and leads to the nearest one (owner 15. 12. 2026: "stává se mi, že přehlédnu, že po mě
 * něco chceš").
 *
 * The page itself never decides that a message answers a question. What he writes in the field without picking the
 * question is sent as a plain message, also when the question is the last one: for a few hours it was sent as a reply
 * to it, and a text about something else — once written before the question even arrived — closed it. "Jinak…" no
 * longer closes the question on the tap either: it only makes the field answer it (owner the same day: "má u té
 * zprávy viset, dokud agent nevyhodnotí, že jsem mu odpověděl, ať už zprávou, nebo tlačítkem").
 */
import { SheetFill } from "./SheetFill";
import { PermitCards } from "./Permits";
import { WorkNow } from "./Work";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBoard } from "./state";
import { useAgent } from "./common";
import { agentOf, agentVars, type AgentVars } from "@/lib/agent";
import { MSG_MAX } from "@/lib/validate";
import { Lightbox, RichText } from "./Ideas";
import { IconArrowDown, IconArrowUp, IconAsk, IconClose, IconExternal, IconImage, IconReplyTo } from "../Icons";
import { SettingsTag, ProjectMsgSettings, useMsgSettings } from "./MsgSettings";
import { KindIcon, kindOf } from "./kinds";
import { relLabel } from "@/lib/msgrel";
import { limitText } from "@/lib/limits";
import type { LimitEvent } from "@/lib/data/limits";
import { messagesAction, messagesReadAction, sendMessageAction, uploadMessageImageAction } from "@/app/actions";
import { mailOf, sessionOf, setupOf, type IdeaImage, type Item, type Project, type ProjectData } from "@/lib/model";
import { MailCard } from "./MailCard";
import { ago, dayHeading, pragueDay, pragueTime } from "@/lib/time";
import { safeHref } from "@/lib/safe";
import { czTypo } from "@/lib/text";
import { draftKey } from "@/lib/draft";
import { CONNECT_SAY } from "@/lib/folderfile";
import { useDraft } from "./useDraft";
import { useReplyTo, type ReplyTo } from "./useReplyTo";
import { asPreview, replySnippet, type ReplyPreview } from "@/lib/msgreply";
import { newsGate } from "@/lib/newsGate";
import { FAST_MS, openMine, readLabel, readMark, waitsFresh, withSeen } from "@/lib/msgread";
import { t, tk, tn } from "@/lib/i18n";
import { DictateButton, useDictate } from "./Dictate";

const POLL_MS = 20_000;
const PAGE_T0 = Date.now();
/** The tab's list per project survives switching tabs (no second load). */
const cache = new Map<string, { items: Item[]; more: boolean }>();
const limitCache = new Map<string, LimitEvent[]>();
/** Claude's questions that wait on Martin, per project (the whole project's, also older than the loaded page). */
type Ask = { id: string; at: string };
const askCache = new Map<string, Ask[]>();
/** Questions answered on this page: an answer of a poll sent before that must not bring them back. */
const askClosed = new Set<string>();

/** The quick replies Claude's message offers (so: a question), or none. */
const optionsOf = (m: Item): string[] => (m.createdBy === "claude" && Array.isArray(m.body.odpovedi) ? (m.body.odpovedi as unknown[]) : [])
  .filter((x): x is string => typeof x === "string" && !!x.trim());

const mine0 = (m: Item) => m.createdBy === "martin";
const imagesOf = (it: Item): IdeaImage[] => (Array.isArray(it.body.obrazky) ? it.body.obrazky : [])
  .filter((o): o is { popis?: string; asset: string } => !!o && typeof (o as { asset?: unknown }).asset === "string" && /^[0-9a-f-]{36}$/.test((o as { asset: string }).asset))
  .map((o) => ({ popis: typeof o.popis === "string" ? o.popis : "", asset: o.asset, w: null, h: null }));

const PIC_MAX = 4;
const PIC_FILE_MAX = 40 * 1024 * 1024; // above this the browser may not manage to decode it; anything smaller is shrunk
const PIC_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
type Pic = { key: string; url: string; asset: string | null; error?: string };

/** Big pictures (a phone's photo, a 4K screenshot) are shrunk in the browser, whatever their size: the request limit
 *  is 4.5 MB. Small files go as they are. */
async function shrink(f: File): Promise<File | Blob> {
  if (f.size <= 3 * 1024 * 1024) return f;
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.85, 0.7, 0.5]) {
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", q));
    if (!blob) throw new Error("canvas");
    if (blob.size <= 4 * 1024 * 1024 || q === 0.5) return blob;
  }
  throw new Error("canvas");
}

type Rel = { id: string; key: string; title: string; kind: string; jira: string | null };
const relOfMsg = (m: Item): Rel | null => {
  const r = m.body._rel as Rel | undefined;
  return r && typeof r.id === "string" ? r : null;
};

/**
 * The text field with images under messages (Zprávy and an item's thread): a draft per project and field (survives
 * reloads), images uploaded while writing. `souvisi` = the key of the item the message is about; `onSent` gets the
 * stored message.
 */
/** Kokpit's own project: ways to start a request (label, the sentence put into the empty field). */
const SELF_STARTERS: [string, string][] = [
  [tk("Nový vzhled"), tk("Udělej mi nový vzhled: ")],
  [tk("Karty"), tk("Změň karty: ")],
  [tk("Něco nefunguje"), tk("Něco nefunguje: ")],
  [tk("Aktualizace"), tk("Je nová verze Kokpitu? Řekni mi, co přinese.")],
];

/** Who wrote the message a reply points to, as the quote shows it. */
const whoOf = (by: ReplyPreview["created_by"], a: AgentVars) => (by === "martin" ? t("Ty") : a.Agent);

/** The preview of a loaded message, the same shape the server resolves (`{id, created_by, text}`). */
export const previewOf = (m: Item): ReplyPreview => ({
  id: m.id, created_by: m.createdBy === "martin" ? "martin" : "claude",
  text: replySnippet(typeof m.body.text === "string" ? m.body.text : m.title, imagesOf(m).length),
});

/** The reply target of a field (Zprávy, an item's thread): kept with its draft, see useReplyTo. */
export function useFieldReply(pid: string, field: string, souvisi: string | null): ReplyTo {
  return useReplyTo(draftKey(pid, field, souvisi));
}

export function Composer({ pid, field, souvisi, onSent, label, placeholder, reply = null, tools = null, starters = false }: {
  pid: string; field: string; souvisi: string | null; onSent: (it: Item) => void; label: string; placeholder: string;
  /** the message the field answers (picked with "Odpovědět" on a bubble), from useFieldReply */
  reply?: ReplyTo | null;
  /** Kokpit's own project, nothing written yet: offer SELF_STARTERS while the field is empty */
  starters?: boolean;
  /** extra small buttons after the image button (Zprávy: the work-progress ring) */
  tools?: React.ReactNode;
}) {
  const { text: draft, setText: setDraft, clear: clearDraft } = useDraft(draftKey(pid, field, souvisi));
  const { settleWaiting } = useBoard();
  const a = useAgent(pid);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pics, setPics] = useState<Pic[]>([]);
  const picsRef = useRef<Pic[]>([]); // every change goes through it and setPics together
  const fileInput = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();
  const quoteId = useId();
  const target = reply?.target ?? null;
  // "Odpovědět" on a bubble: the field takes the focus (a restored target after a reload does not steal it)
  const picked = reply?.picked ?? 0;
  useEffect(() => {
    if (!picked) return;
    const el = area.current;
    if (el) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); }
  }, [picked]);
  const { settings } = useMsgSettings(pid);
  // the field grows with the text up to a sensible height (CSS max-height), then scrolls inside
  const grow = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  };
  // a restored draft (or a sent one) sets the height too
  useEffect(() => { grow(area.current); }, [draft]);
  // dictating writes into the same draft (src/lib/dictate.ts)
  const draftNow = useRef(draft);
  useEffect(() => { draftNow.current = draft; });
  const dictate = useDictate(() => draftNow.current, setDraft, MSG_MAX.martin);
  // dictated text makes the field grow like typed text does
  useEffect(() => { if (dictate.on) grow(area.current); }, [dictate.on, draft]);
  const [sentSr, setSentSr] = useState(0);

  const addFiles = (files: File[]) => {
    setErr(null);
    for (const f of files) {
      if (picsRef.current.length >= PIC_MAX) { setErr(t("Nejvýš {n} obrázky na zprávu.", { n: PIC_MAX })); break; }
      if (!PIC_TYPES.includes(f.type)) { setErr(t("Obrázek jen jako PNG, JPEG, WebP nebo GIF.")); continue; }
      if (f.size > PIC_FILE_MAX) { setErr(t("Obrázek může mít nejvýš 40 MB.")); continue; }
      const pic: Pic = { key: crypto.randomUUID(), url: URL.createObjectURL(f), asset: null };
      picsRef.current = [...picsRef.current, pic];
      setPics(picsRef.current);
      const patch = (p: Partial<Pic>) => { picsRef.current = picsRef.current.map((x) => (x.key === pic.key ? { ...x, ...p } : x)); setPics(picsRef.current); };
      void (async () => {
        try {
          const blob = await shrink(f);
          const form = new FormData();
          form.set("file", blob, "obrazek");
          const r = await uploadMessageImageAction(pid, form);
          if (r.ok) patch({ asset: r.asset }); else patch({ error: r.error });
        } catch { patch({ error: t("Obrázek se nepodařilo nahrát.") }); }
      })();
    }
  };
  const removePic = (key: string) => {
    const gone = picsRef.current.find((x) => x.key === key);
    if (gone) URL.revokeObjectURL(gone.url);
    picsRef.current = picsRef.current.filter((x) => x.key !== key);
    setPics(picsRef.current);
  };
  const uploading = pics.some((x) => !x.asset && !x.error);
  const ready = pics.filter((x) => x.asset);

  /** Sends the draft with its images. */
  const send = async () => {
    const body = draft.trim();
    const withPics = ready.map((x) => x.asset as string);
    if ((!body && !withPics.length) || sending || uploading) return;
    dictate.stop();
    setSending(true); setErr(null);
    // the draft answers the picked message, and only that one: with none picked it answers nothing — a question
    // right above the field keeps waiting (see the note on questions at the top)
    const r = await sendMessageAction(pid, body, withPics, souvisi, settings, target?.id ?? null);
    setSending(false);
    if (!r.ok) { setErr(r.error); return; }
    settleWaiting(pid); // the server settled what waited on him in this project (postMartinMessage)
    clearDraft(); reply?.clear();
    if (withPics.length) { picsRef.current.forEach((x) => URL.revokeObjectURL(x.url)); picsRef.current = []; setPics([]); }
    area.current?.focus();
    onSent(r.item); // the message shows up in the thread — no notice under the field (zakladatel 4. 12. 2026)
    setSentSr((n) => n + 1);
  };

  return (
    <>
      {starters && !draft && (
        <div className="msg-replies msg-starters" role="group" aria-label={t("Co chceš na Kokpitu změnit?")}>
          {SELF_STARTERS.map(([lbl, start]) => (
            <button key={lbl} type="button" className="chip" onClick={() => {
              setDraft(t(start));
              requestAnimationFrame(() => { const el = area.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
            }}>{t(lbl)}</button>
          ))}
        </div>
      )}
      {target && reply && (
        <div className="msg-replyto" role="group" aria-label={t("Odpověď na zprávu")}
             onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); reply.clear(); area.current?.focus(); } }}>
          <IconReplyTo size={16} />
          <span className="msg-replyto-txt" id={quoteId}>
            <span className="msg-replyto-who">{t("Odpověď na:")} {whoOf(target.created_by, a)}</span>
            <span className="msg-replyto-snip">{target.text}</span>
          </span>
          <button type="button" className="msg-replyto-x" aria-label={t("Zrušit odpověď")} title={t("Zrušit odpověď")}
                  onClick={() => { reply.clear(); area.current?.focus(); }}><IconClose size={16} /></button>
        </div>
      )}
      <form className="msg-compose" data-unsaved={sending ? "" : undefined} onSubmit={(e) => { e.preventDefault(); void send(); }}
            onDragOver={(e) => { if (Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault(); }}
            onDrop={(e) => {
              // an image dragged onto the field (computer) is attached like a picked one
              const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
              if (files.length) { e.preventDefault(); addFiles(files); }
            }}>
        <label htmlFor={fieldId} className="sr-only">{label}</label>
        <textarea id={fieldId} ref={area} className="field" rows={2} autoComplete="on" autoCorrect="on" autoCapitalize="sentences" spellCheck maxLength={MSG_MAX.martin} value={draft} placeholder={placeholder}
                  aria-describedby={target ? quoteId : undefined}
                  onChange={(e) => { setDraft(e.target.value); grow(e.currentTarget); }}
                  onPaste={(e) => {
                    const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
                    if (files.length) { e.preventDefault(); addFiles(files); }
                  }}
                  onKeyDown={(e) => {
                    // Escape drops the reply target (and does not close the item's detail around the field)
                    if (e.key === "Escape" && target && reply) { e.preventDefault(); e.stopPropagation(); reply.clear(); return; }
                    // Enter sends on a computer; Shift+Enter (and the phone keyboard's return) makes a new line
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); void send(); }
                  }} />
        <input ref={fileInput} type="file" accept={PIC_TYPES.join(",")} multiple hidden
               onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        <button type="button" className="btn btn-o msg-pic-btn" disabled={pics.length >= PIC_MAX} aria-label={t("Přidat obrázek")} title={t("Přidat obrázek")}
                onClick={() => fileInput.current?.click()}><IconImage size={18} /><span className="lbl" aria-hidden="true">{t("Přidat obrázek")}</span></button>
        {tools}
        <span className="msg-compose-end">
          <ProjectMsgSettings pid={pid} field={area} />
          <DictateButton d={dictate} />
          <button type="submit" className="btn btn-p" disabled={sending || uploading || (!draft.trim() && !ready.length)}>{sending ? t("Posílám…") : t("Odeslat")}</button>
        </span>
      </form>
      {pics.length > 0 && (
        <ul className="msg-pics" data-unsaved="" aria-label={t("Obrázky ke zprávě")}>
          {pics.map((x) => (
            <li key={x.key} className={`msg-pic${x.error ? " bad" : ""}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the picked file */}
              <img src={x.url} alt="" />
              {!x.asset && !x.error && <span className="msg-pic-state">{t("Nahrávám…")}</span>}
              {x.error && <span className="msg-pic-state" role="alert">{x.error}</span>}
              <button type="button" className="msg-pic-x" aria-label={t("Odebrat obrázek")} onClick={() => removePic(x.key)}>×</button>
            </li>
          ))}
        </ul>
      )}
      {/* for a screen reader only: the sent message is announced (seeing it in the thread is enough for the eye) */}
      <p className="sr-only" role="status">{sentSr ? t("Odesláno.") : ""}</p>
      {err && <p className="err" role="alert">{err}</p>}
      {dictate.error && <p className="err" role="alert">{dictate.error}</p>}
      {dictate.note && <p className="msg-mic-note" role="status">{dictate.note}</p>}
    </>
  );
}

/** How far a bubble has to be pulled (px) for a reply; it follows the finger up to SWIPE_MAX. */
const SWIPE_AT = 56;
const SWIPE_MAX = 72;
const SWIPE_EDGE = 24;

/**
 * Swipe to reply on a phone (Messenger, WhatsApp): a touch drag of a bubble towards the middle of the screen — Claude's
 * to the right, one's own to the left — by SWIPE_AT px picks it. Only clearly sideways drags count (the page scrolls
 * up and down as before: `touch-action: pan-y` on the row, a vertical start gives up; nothing starts within 24 px
 * of the screen's edge, the system's "back"), a drag that picked never
 * also clicks what was under the finger (an image, a link), and a mouse or pen never swipes.
 */
function useSwipeReply(onReply?: (p: ReplyPreview) => void) {
  const g = useRef<{ id: number; x: number; y: number; dx: number; mode: "wait" | "side" | "off"; el: HTMLElement; sign: number } | null>(null);
  const eat = useRef(0);
  return (m: Item, mine: boolean) => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== "touch" || !e.isPrimary || !onReply) return;
      // a drag from the screen's edge is the system's "back" (drawer.ts), never ours
      if (e.clientX <= SWIPE_EDGE || e.clientX >= window.innerWidth - SWIPE_EDGE) return;
      g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, mode: "wait", el: e.currentTarget, sign: mine ? -1 : 1 };
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const s = g.current;
      if (!s || s.id !== e.pointerId || s.mode === "off") return;
      const dx = (e.clientX - s.x) * s.sign, dy = e.clientY - s.y;
      if (s.mode === "wait") {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { s.mode = "off"; return; }
        if (dx > 12 && dx > Math.abs(dy) * 1.5) { s.mode = "side"; try { s.el.setPointerCapture(e.pointerId); } catch { /* gone */ } }
        else return;
      }
      s.dx = Math.max(0, Math.min(dx, SWIPE_MAX));
      s.el.style.transform = `translateX(${s.dx * s.sign}px)`;
      s.el.toggleAttribute("data-armed", s.dx >= SWIPE_AT);
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      const s = g.current;
      if (!s || s.id !== e.pointerId) return;
      g.current = null;
      if (s.mode !== "side") return;
      s.el.style.transform = ""; s.el.removeAttribute("data-armed");
      eat.current = Date.now(); // the click that follows this drag is not a tap
      if (s.dx >= SWIPE_AT && onReply) onReply(previewOf(m));
    },
    onPointerCancel: () => {
      const s = g.current;
      g.current = null;
      if (s) { s.el.style.transform = ""; s.el.removeAttribute("data-armed"); }
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (Date.now() - eat.current < 400) { e.preventDefault(); e.stopPropagation(); }
    },
  });
}

/**
 * The 👍 on the lower edge of Martin's bubble once the project's Claude session has read the message (like a reaction
 * in a chat app; "Claude přečetl 12:51" for the ear and on hover). It pops in only when it comes while the thread is open.
 */
function ReadChip({ m }: { m: Item }) {
  const { today } = useBoard();
  const a = useAgent(m.projectId);
  // mounted when the message is read (gone again when an answer comes at once): it pops only for one read while this page was open
  const [waited] = useState(() => !!m.doneAt && Date.parse(m.doneAt) > PAGE_T0);
  const label = readLabel(m.doneAt, m.createdAt, today, a);
  return <span className={`msg-ack${waited ? " pop" : ""}`} role="img" aria-label={label} title={label}>👍</span>;
}

/**
 * Bubbles with day separators. `showRel`: the chip of the linked item (Zprávy; not in the item's own thread).
 * `notices`: Claude limit events — quiet system lines between the messages by time (Zprávy only), never bubbles.
 * `newFrom`: the first message that was new when the thread was opened — a thin "Nové" line above it (like WhatsApp).
 * `onReply`: replying to one message (Messenger-like): a small button beside each bubble — on a computer it shows on
 * hover and on keyboard focus, on a phone it is always there but faint — and on a phone also a swipe of the bubble
 * towards the middle. A reply shows its quote at the top of the bubble; the quote scrolls to the original and flashes
 * it (`onFind` loads older messages first when the original is not loaded yet).
 * Under Martin's own bubble: "odesláno · čeká na Clauda" until the session reads it ("· Claude teď neběží" when `asleep`
 * — the project's session is known not to be running), then a 👍 on the bubble's edge (ReadChip).
 * `asks`: Claude's questions that wait on Martin (Zprávy only) — each is marked and carries its quick replies and
 * "Jinak…" on the bubble (`ask.answer`, `ask.other`; `ask.busy` = the question being answered, `ask.err` = what failed).
 */
export type AskHandlers = {
  open: ReadonlySet<string>; busy: string | null; err: { id: string; text: string } | null;
  answer: (q: Item, text: string) => void; other: (q: Item) => void;
};

/** A message scrolled to the middle of the screen and flashed (the original of a quote, a question that waits). */
function showMessage(el: HTMLElement) {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  el.focus({ preventScroll: true });
  el.classList.remove("flash");
  void el.offsetWidth; // restart the flash when the same one is shown twice in a row
  el.classList.add("flash");
  window.setTimeout(() => el.classList.remove("flash"), 1600);
}

export function MessageList({ list, showRel, notices = [], newFrom = null, onReply, onFind, asleep = false, ask = null }: {
  list: Item[]; showRel: boolean; notices?: LimitEvent[]; newFrom?: string | null;
  onReply?: (p: ReplyPreview) => void; onFind?: (id: string) => Promise<boolean>; asleep?: boolean; ask?: AskHandlers | null;
}) {
  const { today, openDetail, now } = useBoard();
  const a = useAgent(list.map((m) => m.projectId));
  const [zoom, setZoom] = useState<{ images: IdeaImage[]; i: number } | null>(null);
  const root = useRef<HTMLOListElement>(null);
  const uid = useId();
  const swipe = useSwipeReply(onReply);
  /** The original of a quote: scrolled to the middle and flashed (loaded first if it is older than the list). */
  const jump = async (id: string) => {
    const find = () => root.current?.querySelector<HTMLElement>(`li[data-mid="${CSS.escape(id)}"]`) ?? null;
    let el = find();
    if (!el && onFind && await onFind(id)) {
      for (let k = 0; k < 30 && !el; k++) { await new Promise((ok) => requestAnimationFrame(ok)); el = find(); }
    }
    if (el) showMessage(el);
  };
  const first = list[0]?.createdAt;
  // only notices within the loaded span of messages (older ones come with "Načíst starší")
  const shown = first ? notices.filter((n) => n.createdAt >= first) : []; // an empty thread shows no old limit lines
  // the lightbox walks through every image of the thread, oldest first (zakladatel 5. 12. 2026)
  const allImgs: IdeaImage[] = [];
  const firstImg = new Map<string, number>();
  for (const m of list) { firstImg.set(m.id, allImgs.length); allImgs.push(...imagesOf(m)); }
  const k0 = newFrom ? list.findIndex((m) => m.id === newFrom) : -1;
  const nNew = k0 < 0 ? 0 : list.slice(k0).filter((m) => m.createdBy === "claude").length;
  const newLabel = nNew === 1 ? t("Nová zpráva") : tn(nNew, "{n} nová|{n} nové|{n} nových");
  const entries: ({ at: string; m: Item; n?: undefined } | { at: string; n: LimitEvent; m?: undefined })[] =
    [...list.map((m) => ({ at: m.createdAt, m })), ...shown.map((n) => ({ at: n.createdAt, n }))].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return (
    <>
      <ol ref={root} className={`msg-list${onReply ? " can-reply" : ""}`}>
        {entries.map((e, k) => {
          const day = pragueDay(e.at);
          const sep = k === 0 || pragueDay(entries[k - 1].at) !== day ? <li key={`d${day}`} className="msg-day" role="separator">{dayHeading(day, today)}</li> : null;
          if (e.n) {
            const n = e.n;
            return [sep, (
              <li key={`l${n.id}`} className={`msg-sys k-${n.kind}${n.resolvedAt ? " done" : ""}`}>
                <span className="msg-sys-dot" aria-hidden="true" />
                <span>{limitText(n, now)}</span>
                <span className="msg-time">{pragueTime(n.createdAt)}</span>
              </li>
            )];
          }
          const m = e.m;
          const mine = m.createdBy === "martin";
          const reply = mine0(m) ? list.find((x) => x.createdBy === "claude" && x.createdAt > m.createdAt) : undefined;
          const seen = readMark(m, asleep, { replyAt: reply?.createdAt ?? null });
          const text = typeof m.body.text === "string" ? m.body.text : m.title;
          const imgs = imagesOf(m);
          const odkaz = m.body.odkaz && typeof m.body.odkaz === "object" ? (m.body.odkaz as { label?: string; href?: string }) : null;
          const href = odkaz ? safeHref(odkaz.href) : null;
          const rel = showRel ? relOfMsg(m) : null;
          const quote = asPreview(m.body._odpoved_na);
          // a question that still waits on him: marked, with its replies on the bubble
          const opts = ask?.open.has(m.id) ? optionsOf(m) : [];
          const mark = m.id === newFrom && nNew > 0
            ? <li key="new" className="msg-new" role="separator" aria-label={newLabel}><span>{newLabel}</span></li> : null;
          return [sep, mark, (
            <li key={m.id} id={`m-${m.id}`} data-mid={m.id} tabIndex={-1} className={`msg${mine ? " me" : ""}${seen?.state === "read" ? " read" : ""}${opts.length ? " ask" : ""}`}>
              {/* data-who: the author, for looks that draw it as text (Tabulka's author column) */}
              <div className="msg-row" data-who={whoOf(mine ? "martin" : "claude", a)} {...(onReply ? swipe(m, mine) : {})}>
              <div className="bubble" id={`${uid}-${m.id}`}>
                {opts.length > 0 && <span className="msg-ask-tag"><IconAsk size={15} />{t("Čeká na tvou odpověď")}</span>}
                {quote && (quote.created_by ? (
                  <button type="button" className="msg-quote" onClick={() => void jump(quote.id)} title={t("Ukázat původní zprávu")}
                          aria-label={t("Odpověď na zprávu: {who} — {text}. Ukázat původní zprávu", { who: whoOf(quote.created_by, a), text: quote.text ?? "" })}>
                    <span className="msg-quote-who">{whoOf(quote.created_by, a)}</span>
                    <span className="msg-quote-text">{quote.text}</span>
                  </button>
                ) : (
                  <span className="msg-quote gone">{t("Původní zpráva už není k dispozici.")}</span>
                ))}
                {rel && (
                  <button type="button" className="msg-rel" onClick={() => openDetail(rel.id)} title={rel.title} aria-label={t("Ke položce: {title}", { title: rel.title })}>
                    <KindIcon kind={kindOf({ kind: rel.kind as Item["kind"], body: {}, status: "open" }).k} size={13} />{czTypo(relLabel(rel))}
                  </button>
                )}
                {text && <div className="dp-text-rich msg-text"><RichText text={text} /></div>}
                {mailOf(m.body.mail) && <MailCard mail={mailOf(m.body.mail)!} />}
                {imgs.length > 0 && (
                  <div className="msg-imgs">
                    {imgs.map((o, i) => (
                      <button key={o.asset} type="button" className="msg-img" onClick={() => setZoom({ images: allImgs, i: (firstImg.get(m.id) ?? 0) + i })} aria-label={o.popis ? t("Zvětšit obrázek: {popis}", { popis: o.popis }) : t("Zvětšit obrázek")}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- private route, thumbnail */}
                        <img src={`/media/asset/${o.asset}?t=2`} alt={o.popis} loading="lazy" decoding="async" />
                      </button>
                    ))}
                  </div>
                )}
                {href && (
                  <a className="msg-link" href={href} {...(href.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                    {odkaz?.label || href}{href.startsWith("https://") && <IconExternal size={13} />}
                  </a>
                )}
                {opts.length > 0 && ask && (
                  <div className="msg-replies" role="group" aria-label={t("Rychlá odpověď")}>
                    {opts.map((r) => <button key={r} type="button" className="chip" disabled={!!ask.busy} onClick={() => ask.answer(m, r)}>{r}</button>)}
                    <button type="button" className="chip chip-other" disabled={!!ask.busy} title={t("Odpovím jinak, vlastními slovy")} onClick={() => ask.other(m)}>{t("Jinak…")}</button>
                  </div>
                )}
                {ask?.err?.id === m.id && <p className="err" role="alert">{ask.err.text}</p>}
              </div>
              {onReply && (
                <button type="button" className="msg-reply" aria-label={t("Odpovědět")} title={t("Odpovědět")} aria-describedby={`${uid}-${m.id}`}
                        onClick={() => onReply(previewOf(m))}><IconReplyTo size={17} /></button>
              )}
              {mine && seen?.state === "read" && <ReadChip m={m} />}
              </div>
              <span className="msg-time">{pragueTime(m.createdAt)}{seen && seen.state !== "read" && seen.state !== "quiet" ? ` · ${seen.state === "asleep" ? t("odesláno · {agent} teď neběží", a) : t("odesláno · čeká na {agent4}", a)}` : ""}{mine && (m.model || m.effort) ? <> · <SettingsTag model={m.model} effort={m.effort} /></> : null}</span>
            </li>
          )];
        })}
      </ol>
      {zoom && createPortal(<Lightbox images={zoom.images} start={zoom.i} onClose={() => setZoom(null)} />, document.body)}
    </>
  );
}

/**
 * Is the end of a list in sight (IntersectionObserver — clipped by scrolling ancestors, so it works in the page and in
 * the detail dialog)? The bottom margin keeps a sentinel under the phone's bottom bar from counting as seen.
 */
/** Height of the phone's bottom bar over the page: 64 px, none on a computer or while the keyboard is open (data-kb). */
export const barInset = () =>
  window.matchMedia("(max-width: 1023px)").matches && !document.documentElement.hasAttribute("data-kb") ? 64 : 0;

export function useInSight(ref: React.RefObject<HTMLElement | null>, mounted = true) {
  const [vis, setVis] = useState(true);
  const [kb, setKb] = useState(false);
  useEffect(() => {
    const mo = new MutationObserver(() => setKb(document.documentElement.hasAttribute("data-kb")));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-kb"] });
    return () => mo.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    // the phone's bottom bar covers the lowest 64 px (none on a computer, nor while the keyboard is open)
    const io = new IntersectionObserver(([e]) => setVis(e.isIntersecting), { rootMargin: `0px 0px ${-barInset()}px 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, mounted, kb]); // `mounted`: the element appears only after the first load (a skeleton before it)
  return vis;
}

/** "↓ Nová zpráva" / "↓ 2 nové" floating above the field while newer messages wait below (zakladatel 4. 12. 2026). */
export function NewBelow({ n, onGo, before = null }: { n: number; onGo: () => void; /** another pill in the same row (Zprávy: a question waits) */ before?: React.ReactNode }) {
  if (n <= 0 && !before) return null;
  const label = n === 1 ? t("Nová zpráva") : tn(n, "{n} nová|{n} nové|{n} nových");
  return (
    <div className="msgs-new-wrap">
      {before}
      {/* mousedown kept from taking the focus: with the keyboard open the field keeps it (no layout jump mid-scroll) */}
      {n > 0 && (
        <button type="button" className="msgs-new" onMouseDown={(e) => e.preventDefault()} onClick={onGo} aria-label={t("{label} — sjet dolů", { label })}>
          <IconArrowDown size={15} />{label}
        </button>
      )}
    </div>
  );
}

/** How much of a waiting question must show (px) for it to count as seen on the screen. */
const ASK_PEEK = 28;

/** Where the messages start to be hidden at the top of the screen: under the bars that stay there while scrolling. */
function topEdge(): number {
  let top = 0;
  for (const el of document.querySelectorAll<HTMLElement>(".topbar, .phead-wrap, .xl-top, .tabs")) {
    const pos = getComputedStyle(el).position;
    if (pos !== "sticky" && pos !== "fixed") continue;
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.top <= 1 && r.bottom < window.innerHeight * 0.4) top = Math.max(top, r.bottom);
  }
  return top;
}

/**
 * Questions that wait while none of them is on the screen: the nearest one and where it is. Null while one is in sight
 * (its mark says enough) or none waits. A question older than the loaded page counts as far above.
 */
function useAskOutOfSight(ids: string[], dock: React.RefObject<HTMLElement | null>, rendered: unknown): { id: string; dir: "up" | "down" } | null {
  const [out, setOut] = useState<{ id: string; dir: "up" | "down" } | null>(null);
  const key = ids.join(",");
  useEffect(() => {
    const list = key ? key.split(",") : [];
    let raf = 0;
    const measure = () => {
      raf = 0;
      let best: { id: string; dir: "up" | "down"; d: number } | null = null;
      // the room the messages are seen in: under the bars at the top, above the field
      const bottom = dock.current?.getBoundingClientRect().top ?? window.innerHeight;
      const top = list.length ? topEdge() : 0;
      for (const id of list) {
        const r = document.getElementById(`m-${id}`)?.getBoundingClientRect();
        let c: { id: string; dir: "up" | "down"; d: number };
        if (!r) c = { id, dir: "up", d: Number.MAX_SAFE_INTEGER }; // older than the loaded page
        else if (r.bottom > top + ASK_PEEK && r.top < bottom - ASK_PEEK) { best = null; break; } // one is in sight: its mark says it
        else if (r.top >= bottom - ASK_PEEK) c = { id, dir: "down", d: r.top - bottom };
        else c = { id, dir: "up", d: top - r.bottom };
        if (!best || c.d < best.d) best = c;
      }
      const next = best ? { id: best.id, dir: best.dir } : null;
      setOut((cur) => (cur?.id === next?.id && cur?.dir === next?.dir ? cur : next));
    };
    const soon = () => { if (!raf) raf = requestAnimationFrame(measure); };
    soon();
    // any scroller on the way (the page, a look's own window): capture hears them all
    document.addEventListener("scroll", soon, { capture: true, passive: true });
    window.addEventListener("resize", soon);
    return () => { if (raf) cancelAnimationFrame(raf); document.removeEventListener("scroll", soon, { capture: true }); window.removeEventListener("resize", soon); };
  }, [key, dock, rendered]);
  return out;
}

/** "↑ Čeká na tebe otázka" above the field while a question waits out of sight; a tap leads to the nearest one. */
function AskWaits({ n, dir, onGo }: { n: number; dir: "up" | "down"; onGo: () => void }) {
  const label = n === 1 ? t("Čeká na tebe otázka") : tn(n, "Čeká na tebe {n} otázka|Čekají na tebe {n} otázky|Čeká na tebe {n} otázek");
  return (
    <button type="button" className="msgs-ask" onMouseDown={(e) => e.preventDefault()} onClick={onGo} aria-label={t("{label} — ukázat", { label })}>
      {dir === "up" ? <IconArrowUp size={15} /> : <IconArrowDown size={15} />}{label}
    </button>
  );
}

/**
 * Nobody is reading: says so above the field and what to do — the project was never connected, or its session is not
 * running now (a message then waits until Claude is started in the project's folder).
 */
function NobodyReads({ project }: { project: Project }) {
  const { now, go } = useBoard();
  const s = sessionOf(project.heartbeatAt, now);
  const setup = setupOf(project, now);
  const a = agentVars(agentOf(project)), long = agentVars(agentOf(project), "long");
  // first setup (migration 026): say what is going on and what it waits for, not that "Claude has not checked in"
  if (setup === "running") return <p className="msgs-note" role="status">{t("Kokpit projekt právě nastavuje — pár minut to potrvá. Psát {agent3} můžeš už teď.", a)}</p>;
  if (setup === "waiting" && project.tokenHint) return <p className="msgs-note" role="status">{t("Projekt je připojený, ale ještě se nenastavil. Spusť ve složce projektu {program4}. Řekni mu „{say}“ Pak to pár minut potrvá. Zprávu mu můžeš napsat už teď, přečte si ji po spuštění.", { ...long, say: t(CONNECT_SAY) })}</p>;
  if (s?.live) return null;
  let text: string;
  if (!project.tokenHint) text = project.isSelf
    ? t("Kokpit není připojený — zprávy tu zatím nikdo nečte. Spusť ve složce Kokpitu {program4}. Řekni mu: „Připoj se ke Kokpitu.“", long)
    : t("Projekt není připojený — zprávy tu zatím nikdo nečte. Ve složce projektu řekni {agent3}: „Připoj tenhle projekt ke Kokpitu.“", long);
  else if (!s) text = t("{Agent} se tu ještě neozval. Zprávu si přečte, až ho ve složce projektu spustíš.", a);
  else text = t("{Agent} teď neběží (naposledy {when}). Zprávu si přečte, až ho ve složce projektu spustíš.", { ...a, when: ago(project.heartbeatAt as string, now) });
  return (
    <p className="msgs-note" role="status">
      {text}
      {!project.tokenHint && <> <button type="button" className="link" onClick={() => go("/novy-projekt")}>{t("Jak připojit")}</button></>}
    </p>
  );
}

export function Messages({ p }: { p: ProjectData }) {
  const { markMsgsRead, unreadMsgs, refresh, now, settleWaiting, noteAsks } = useBoard();
  const a = useAgent(p.project.id);
  const reply = useFieldReply(p.project.id, "zprava", null);
  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; });
  const pid = p.project.id;
  // how many of Claude's messages were unread on arrival: the "Nové" line goes above the first of them and stays until
  // the thread is left (zakladatel 4. 12. 2026); new ones arriving while scrolled up get it too, if there is none yet
  const [unreadAtOpen] = useState(() => unreadMsgs(pid));
  const [newFrom, setNewFrom] = useState<string | null>(null);
  const [state, setState] = useState(() => cache.get(pid) ?? null);
  const [failed, setFailed] = useState(false);
  const [unseen, setUnseen] = useState(0);
  const [limits, setLimits] = useState<LimitEvent[]>(() => limitCache.get(pid) ?? []);
  // Claude's questions that wait on him (the whole project's): from the first load and every poll
  const [asks, setAsks] = useState<Ask[]>(() => askCache.get(pid) ?? []);
  const putAsks = useCallback((next: Ask[]) => {
    const open = next.filter((x) => !askClosed.has(x.id));
    const had = askCache.get(pid) ?? [];
    if (open.length === had.length && open.every((x, i) => x.id === had[i].id)) return;
    askCache.set(pid, open); setAsks(open);
  }, [pid]);
  /** Answered here: gone from the page at once (the server closed it with the reply). */
  const closeAsk = useCallback((id: string) => { askClosed.add(id); putAsks(askCache.get(pid) ?? []); }, [pid, putAsks]);
  // the menu's dot "a question waits on you" follows this list at once, not the count of 15 s ago — once the list is
  // loaded (before that it is empty, and the dot would blink off)
  const askCount = asks.length, asksKnown = state !== null;
  useEffect(() => { if (asksKnown) noteAsks(pid, askCount); }, [pid, askCount, asksKnown, noteAsks]);
  const [askBusy, setAskBusy] = useState<string | null>(null);
  const [askErr, setAskErr] = useState<{ id: string; text: string } | null>(null);
  const dock = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const atEnd = useInSight(end, state !== null);
  const atEndRef = useRef(true);
  // the board's functions are new on every refresh: through a ref, so a refresh never restarts the effects below
  // (a restarted first-load effect used to jump to the newest message under someone reading older ones)
  const markReadRef = useRef(() => {});
  useEffect(() => {
    atEndRef.current = atEnd;
    // read up to the newest message shown here — the server never takes "now": this call may reach it late, and a
    // message that came meanwhile was never on the screen
    markReadRef.current = () => {
      markMsgsRead(pid);
      const newest = cache.get(pid)?.items.at(-1)?.id;
      if (newest) void messagesReadAction(pid, newest);
    };
  });

  const put = useCallback((next: { items: Item[]; more: boolean }) => { cache.set(pid, next); setState(next); }, [pid]);
  // "go to the end" once the list has rendered (a scroll before the new message is in the page would stop short of it)
  // "go to the end" / "go to the Nové line" once the list has rendered (a scroll before it is in the page stops short)
  const follow = useRef<"end" | "new" | null>(null);
  const toEnd = () => { follow.current = "end"; setTick((n) => n + 1); };
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const f = follow.current;
    if (!f) return;
    follow.current = null;
    const line = f === "new" ? document.querySelector<HTMLElement>(".msgs .msg-new") : null;
    if (line) line.scrollIntoView({ block: "start" });
    else end.current?.scrollIntoView({ block: "end" });
  }, [state, tick]);
  const onSent = (item: Item) => {
    put({ items: [...(cache.get(pid)?.items ?? []), item], more: cache.get(pid)?.more ?? false });
    // a reply to a question answered it (postMartinMessage)
    const to = asPreview(item.body._odpoved_na)?.id ?? (typeof item.body.odpoved_na === "string" ? item.body.odpoved_na : null);
    if (to) closeAsk(to);
    markMsgsRead(pid);
    setUnseen(0);
    toEnd(); // after one's own message always down
  };

  // first load (or the cached list): jump to the newest — it is seen, so read
  useEffect(() => {
    let off = false;
    (async () => {
      const r = await messagesAction(pid);
      if (off) return;
      if (!r.ok) { setFailed(true); return; }
      put({ items: r.items, more: r.more });
      limitCache.set(pid, r.limits); setLimits(r.limits);
      putAsks(r.asks);
      const theirs = r.items.filter((i) => i.createdBy === "claude");
      // how many are unread: the server counted with this very list (the panel's count may be minutes old — a message
      // that came while he was in another project is new here even when no badge told him yet)
      const unreadNow = typeof r.unread === "number" ? r.unread : unreadAtOpen;
      if (unreadNow > 0 && theirs.length) {
        // unread ones: the line at the top of the screen, read once the end comes into sight (below the line they may
        // not all fit — then "↓ N nové" waits at the field like for a message arriving while scrolled up)
        const k = Math.max(0, theirs.length - unreadNow);
        setNewFrom(theirs[k].id);
        setUnseen(theirs.length - k);
        follow.current = "new"; setTick((n) => n + 1);
      } else {
        markReadRef.current();
        toEnd();
      }
    })();
    return () => { off = true; };
  }, [pid, put, putAsks, unreadAtOpen]);

  // while open and visible: anything newer than the last message? At the bottom: show it and stay there (read).
  // Scrolled up: the position does not move — a floating "↓ Nová zpráva" instead; read only once it is in sight.
  // Asked every 20 s, and AT ONCE when the window comes back to the front and when the panel's count of unread messages
  // grows (zakladatel 6. 12. 2026: "vidím na baru, že mám novou, ale reálně žádnou nevidím" — the count came with the
  // board's refresh on return, the list waited for its next 20 s tick). A failed question (a new version of Kokpit was
  // deployed, the old page's server action is gone) asks the board to refresh, which loads the new version.
  // The 20 s tick reads the database only when something was written since (src/lib/newsGate.ts); the other questions
  // (coming back, the count grew, a fresh message of his waiting for the 👍) read at once.
  const pollNow = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    let busy = false;
    let off = false; // the tab was left: an answer that comes after that shows nothing and marks nothing as read
    const gate = newsGate();
    const ask = async (tick = false) => {
      if (off || busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const cur = cache.get(pid);
        // the first page has not come yet: asking "anything after nothing?" would return the whole history, append it
        // after the first page and count it as new ("130 nových" — owner 8. 12. 2026); the first load shows the newest
        if (!cur) return;
        if (tick && !(await gate.due())) return;
        if (off) return;
        const last = cur.items[cur.items.length - 1]?.createdAt;
        let r: Awaited<ReturnType<typeof messagesAction>>;
        // Martin's messages still waiting for the session go along: the answer says which it has read since (the 👍)
        try { r = await messagesAction(pid, { after: last ?? "1970-01-01T00:00:00Z", open: openMine(cur.items) }); } catch { if (!off) refreshRef.current(); return; }
        if (off) return;
        if (!r.ok) { if (r.stale) refreshRef.current(); return; }
        gate.done();
        // limit events come with every question (a few rows): a new or resolved one shows without a message
        if (JSON.stringify(r.limits) !== JSON.stringify(limitCache.get(pid) ?? [])) { limitCache.set(pid, r.limits); setLimits(r.limits); }
        putAsks(r.asks); // also one answered on another device stops waiting here
        const had = cache.get(pid);
        if (had && r.seen.length) { const items = withSeen(had.items, r.seen); if (items !== had.items) put({ items, more: had.more }); }
        if (!r.items.length) return;
        const have = new Set((cache.get(pid)?.items ?? []).map((i) => i.id));
        const fresh = r.items.filter((i) => !have.has(i.id));
        if (!fresh.length) return;
        const fromClaude = fresh.filter((i) => i.createdBy === "claude").length;
        put({ items: [...(cache.get(pid)?.items ?? []), ...fresh], more: cache.get(pid)?.more ?? false });
        if (atEndRef.current) {
          if (fromClaude) markReadRef.current();
          toEnd();
        } else if (fromClaude) {
          setUnseen((n) => n + fromClaude);
          setNewFrom((cur) => cur ?? fresh.find((i) => i.createdBy === "claude")?.id ?? null);
        }
      } finally { busy = false; }
    };
    pollNow.current = () => ask();
    const iv = window.setInterval(() => void ask(true), POLL_MS);
    // he wrote a moment ago and the session has not read it yet: ask every few seconds, so the 👍 comes when it does
    const quick = window.setInterval(() => { if (waitsFresh(cache.get(pid)?.items ?? [], Date.now())) void ask(); }, FAST_MS);
    const onVis = () => { if (document.visibilityState === "visible") void ask(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => { off = true; window.clearInterval(iv); window.clearInterval(quick); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("focus", onVis); };
  }, [pid, put, putAsks]);
  // the panel's count of unread messages grew (the board refreshed): ask now, the list catches up with the count
  const boardUnread = unreadMsgs(pid);
  const loaded = state !== null;
  useEffect(() => { if (boardUnread > 0 && loaded) void pollNow.current(); }, [boardUnread, loaded]);

  // scrolled down to the end by hand: the waiting ones are seen now
  useEffect(() => {
    // the observer's first answer comes a moment after mounting (until then "in sight"): check the real position too
    if (!atEnd || unseen <= 0) return;
    const inView = () => {
      const r = end.current?.getBoundingClientRect();
      return !!r && r.top <= window.innerHeight - barInset() + 4 && r.bottom >= 0;
    };
    const seen = () => { setUnseen(0); markReadRef.current(); };
    if (inView()) { seen(); return; }
    // the observer said "in sight" on the edge while a smooth scroll was still going: check again as it settles
    const onScroll = () => { if (inView()) { window.removeEventListener("scroll", onScroll); seen(); } };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [atEnd, unseen]);

  const older = async () => {
    const first = state?.items[0]?.createdAt;
    if (!first) return;
    const r = await messagesAction(pid, { before: first });
    if (r.ok) put({ items: [...r.items, ...(cache.get(pid)?.items ?? [])], more: r.more });
  };
  // the original of a quote that is older than the loaded list: older pages until it is there (at most 10 × 50)
  const findOlder = async (id: string) => {
    for (let k = 0; k < 10; k++) {
      const cur = cache.get(pid);
      if (!cur) return false;
      if (cur.items.some((i) => i.id === id)) return true;
      const first = cur.items[0]?.createdAt;
      if (!cur.more || !first) return false;
      const r = await messagesAction(pid, { before: first });
      if (!r.ok) return false;
      put({ items: [...r.items, ...(cache.get(pid)?.items ?? [])], more: r.more });
    }
    return !!cache.get(pid)?.items.some((i) => i.id === id);
  };

  // a quick reply on a question: sent as a reply to it (which answers it); "Jinak…": the field is ready for his own
  // words as a reply to it — the question waits on until that reply is sent
  const { settings } = useMsgSettings(pid);
  const answerAsk = async (q: Item, text: string) => {
    if (askBusy) return;
    setAskBusy(q.id); setAskErr(null);
    const r = await sendMessageAction(pid, text, [], null, settings, q.id);
    setAskBusy(null);
    if (!r.ok) { setAskErr({ id: q.id, text: r.error }); return; }
    settleWaiting(pid); // the server settled what waited on him in this project (postMartinMessage)
    onSent(r.item);
  };
  const otherAsk = (q: Item) => {
    if (askBusy) return;
    setAskErr(null);
    reply.pick({ id: q.id, created_by: "claude", text: replySnippet(q.body.text, Array.isArray(q.body.obrazky) ? q.body.obrazky.length : 0) });
  };
  const askIds = asks.map((x) => x.id);
  const askOut = useAskOutOfSight(askIds, dock, state);
  // the nearest waiting question: older pages first when it is above the loaded list
  const showAsk = async (id: string) => {
    let el = document.getElementById(`m-${id}`);
    if (!el && await findOlder(id)) {
      // the older pages are drawn a moment after they arrive
      for (let k = 0; k < 30 && !el; k++) { await new Promise((ok) => requestAnimationFrame(ok)); el = document.getElementById(`m-${id}`); }
    }
    if (el) showMessage(el);
  };

  if (failed && !state) return <p className="err" role="alert">{t("Zprávy se nepodařilo načíst.")}</p>;
  if (!state) return <div className="msgs" aria-busy="true" aria-label={t("Načítám zprávy")}>{[0, 1, 2].map((i) => <div key={i} className={`skeleton msg-skel${i % 2 ? " me" : ""}`} />)}</div>;

  const list = state.items;
  const open = new Set(askIds);
  const ask: AskHandlers = { open, busy: askBusy, err: askErr, answer: (q, text) => void answerAsk(q, text), other: otherAsk };
  return (
    <div className="msgs">
      {state.more && <button type="button" className="btn btn-t btn-sm msgs-older" onClick={() => void older()}>{t("Načíst starší")}</button>}
      {!list.length && <p className="msgs-empty">{p.project.isSelf
        ? t("Napiš, co chceš na Kokpitu změnit — vzhled, karty, opravu. {Agent} ve složce Kokpitu to udělá a ukáže ti to v Návrzích.", a)
        : t("Zatím žádné zprávy. Napiš {agent3} — uvidí to, až se příště podívá.", a)}</p>}
      <MessageList list={list} showRel notices={limits} newFrom={newFrom} onReply={reply.pick} onFind={findOlder} asleep={!sessionOf(p.project.heartbeatAt, now)?.live} ask={ask} />
      <SheetFill />
      {/* the field stays at the bottom of the screen while older messages scroll above it (zakladatel 4. 12. 2026) */}
      <div className="msgs-dock" ref={dock}>
        {/* Claude waits for a permission: the first thing seen here, right above the field (owner 8. 12. 2026) */}
        <PermitCards projectId={pid} dock />
        <NewBelow n={unseen} onGo={() => { end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }}
                  before={askOut && <AskWaits n={asks.length} dir={askOut.dir} onGo={() => void showAsk(askOut.id)} />} />
        <NobodyReads project={p.project} />
        <Composer pid={pid} field="zprava" souvisi={null} onSent={onSent} label={t("Zpráva pro {agent4}", a)} placeholder={t("Napiš {agent3}…", a)}
                  reply={reply}
                  tools={<WorkNow pid={pid} />} starters={!!p.project.isSelf && !list.some((m) => m.kind === "msg")} />
      </div>
      <div ref={end} className="msgs-end" />
    </div>
  );
}
