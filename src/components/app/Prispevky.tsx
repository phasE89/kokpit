"use client";
/**
 * Karta Příspěvky: a project's posts for a social network (src/lib/posts.ts), as Facebook's own feed — the owner,
 * 20. 12. 2026: "reálně vypadající facebook feed, kterým můžu scrollovat", then with two screenshots of the app: "ať
 * to vypadá přesně jak na FB". White cards whatever the look: the round logo and the page's name (`autor`, else the
 * project's; "Tvůj profil" for a post of his own), when · globe, "•••"; the text cut after three lines with
 * "… Zobrazit víc", web addresses and #hashtags blue; the pictures edge to edge (one in its shape, more as Facebook's
 * grid with "+N"), a video as its still with a play button that opens it; like · comment · share with the numbers.
 * Kokpit's own part sits above the card, small: the state, the session's title and note, "Schválit…" / the link out.
 * What waits on him first, then what is coming, then what is out. "•••" opens the whole post with its history.
 */
import { NetSwitch, useNet } from "./Site";
import { byNet } from "@/lib/social";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { detailKey, useBoard } from "./state";
import { sendMessageAction } from "@/app/actions";
import { Empty, ProjectMark } from "./common";
import { Lightbox } from "./Ideas";
import { IconExternal, IconRight } from "../Icons";
import { POST_STAV_LABEL, approvalOf, ownProfile, postDays, postLate, type PostDay, type PostWhen, postOf, reactionsOf, textParts, type PostImage } from "@/lib/posts";
import { visibleTabs, type IdeaImage, type Item, type Project, type ProjectData } from "@/lib/model";
import { whenText } from "@/lib/time";
import { czTypo } from "@/lib/text";
import { t, tk } from "@/lib/i18n";

/**
 * The filter above the feed (zakladatel 21. 12. 2026: "jen naplánovaný, jen vydaný", then "filtr na dnes, zítra a
 * nějak v budoucnu"); kept on this device. "Dnes" also holds what is late: it waits on today.
 */
type Show = "vse" | "planovane" | PostWhen | "vydane";
const SHOWS = ["vse", "planovane", "dnes", "zitra", "pozdeji", "vydane"] as const;
const SHOW_KEY = "kokpit-prispevky";
const SHOW_LABEL: Record<(typeof SHOWS)[number], string> = { vse: tk("Vše"), planovane: tk("Naplánované"), dnes: tk("Dnes"), zitra: tk("Zítra"), pozdeji: tk("Později"), vydane: tk("Zveřejněné") };
const inShow = (show: Show, when: PostDay["when"]) =>
  show === "vse" || (show === "vydane" ? when === "vydane" : when !== "vydane" && (show === "planovane" || show === when || (show === "dnes" && when === "late")));

const readShow = (): Show => {
  try { const v = window.localStorage.getItem(SHOW_KEY); return v && (SHOWS as readonly string[]).includes(v) ? (v as Show) : "vse"; } catch { return "vse"; }
};
const subscribeShow = (cb: () => void) => {
  window.addEventListener(SHOW_KEY, cb); window.addEventListener("storage", cb);
  return () => { window.removeEventListener(SHOW_KEY, cb); window.removeEventListener("storage", cb); };
};

export function Prispevky({ p }: { p: ProjectData }) {
  const { go, today } = useBoard();
  const show = useSyncExternalStore(subscribeShow, readShow, () => "vse" as Show);
  const pick = (v: Show) => { try { window.localStorage.setItem(SHOW_KEY, v); } catch { /* private mode */ } window.dispatchEvent(new Event(SHOW_KEY)); };
  const net = useNet(p);
  const { coming, out } = postDays(byNet(p.items, net), today);
  const all = [...coming, ...out];
  if (!all.length && net === "vse") return <Empty title={t("Žádné příspěvky.")} />;
  const count = (v: Show) => all.filter((g) => inShow(v, g.when)).reduce((n, g) => n + g.items.length, 0);
  const groups = all.filter((g) => inShow(show, g.when));
  const numbers = p.metrics.length > 0 && visibleTabs(p.project, p.items).includes("cisla");
  const numbersHref = `/p/${p.project.slug}/cisla`;
  return (
    <div className="posts feed">
      <NetSwitch p={p} />
      <div className="seg fb-filter" role="group" aria-label={t("Které příspěvky")}>
        {SHOWS.map((v) => (
          <button key={v} type="button" aria-pressed={show === v} onClick={() => pick(v)}>
            {t(SHOW_LABEL[v])} <span className="count tnum">{count(v)}</span>
          </button>
        ))}
      </div>
      {!groups.length && <Empty title={show === "vydane" ? t("Zatím nic zveřejněného.") : t("Na tenhle den nic.")} />}
      {groups.map((g) => (
        <section key={g.key} className={`posts-group g-${g.when}`} aria-labelledby={`posts-${g.key}`}>
          <h2 className="glabel" id={`posts-${g.key}`}>{g.label}<span className="count">{g.items.length}</span></h2>
          <ul className="posts-list">{g.items.map((it) => <FeedPost key={it.id} it={it} items={p.items} project={p.project} />)}</ul>
        </section>
      ))}
      {numbers && (
        <a href={numbersHref} className="link-quiet posts-numbers" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(numbersHref); }}>
          {t("Sledující a dosah v čase: karta Čísla")} <IconRight size={14} />
        </a>
      )}
    </div>
  );
}

const Svg = ({ children, size = 20, fill = "none" }: { children: React.ReactNode; size?: number; fill?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const Globe = () => <Svg size={12}><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20" /></Svg>;
const Like = () => <Svg size={22}><path d="M7 10v12" /><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" /></Svg>;
const Comment = () => <Svg size={22}><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" /></Svg>;
const Share = () => <Svg size={22}><path d="m15 17 5-5-5-5" /><path d="M4 18v-2a4 4 0 0 1 4-4h12" /></Svg>;
const Dots = () => <Svg size={22} fill="currentColor"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></Svg>;

function FeedPost({ it, items, project }: { it: Item; items: Item[]; project: Project }) {
  const { openDetail, today, full, loadFull } = useBoard();
  const d = postOf(it);
  const [open, setOpen] = useState(false);
  const approval = d.stav === "ceka" ? approvalOf(it, items) : null;
  const late = postLate(it, today);
  const when = it.due ? whenText(it.due, d.cas, today, d.stav === "zverejneno") : null;
  const own = ownProfile(it.title);
  const whole = full[detailKey(it)];
  const wholeText = whole && whole !== "error" && typeof whole.item.body.text === "string" ? whole.item.body.text : null;
  const text = open && wholeText ? wholeText : d.text;
  const waiting = open && d.textCut && !wholeText && whole !== "error";
  const r = reactionsOf(d.cisla);
  const more = () => { setOpen(true); if (d.textCut) loadFull(it); };
  return (
    <li className={`fb-item s-${d.stav}${late ? " late" : ""}`} data-post={it.key ?? it.id}>
      <div className="fb-kk">
        <p className="fb-ctx">
          <span className={`post-stav s-${d.stav}`}>{t(POST_STAV_LABEL[d.stav])}</span>
          {late && <span className="tag red">{t("čas už prošel")}</span>}
          <span className="post-title">{czTypo(it.title)}</span>
          {d.poznamka && <span className="fb-note" title={d.poznamka}>{czTypo(d.poznamka)}</span>}
        </p>
        {approval && <button type="button" className="btn btn-p btn-sm" onClick={() => openDetail(approval.id)}>{t("Schválit…")}</button>}
        {d.odkaz && (
          <a className="btn btn-t btn-sm post-open" href={d.odkaz} target="_blank" rel="noopener noreferrer">
            {t("Otevřít příspěvek")} <IconExternal size={15} />
          </a>
        )}
      </div>
      <article className="post fb">
        <div className="fb-head">
          {own ? <span className="fb-avatar fb-me" aria-hidden>{t("Ty")}</span> : <span className="fb-avatar"><ProjectMark project={project} size={40} real /></span>}
          <span className="fb-who">
            <b className="fb-name">{own ? t("Tvůj profil") : d.autor ?? project.name}</b>
            <span className="fb-when">
              {when && <span className={`post-when tnum${late ? " late" : ""}`}>{when}</span>}
              {when && d.sit && " · "}
              {d.sit ? <span className="post-net">{d.sit}</span> : null}
              {" · "}<Globe />
            </span>
          </span>
          <button type="button" className="post-main fb-dots" onClick={() => openDetail(it.id)} aria-label={t("Celý příspěvek a jeho historie")} title={t("Celý příspěvek a jeho historie")}><Dots /></button>
        </div>
        {text && <FbText text={text} open={open} cut={d.textCut} onMore={more} />}
        {waiting && <p className="fb-loading">{t("Načítám text")}</p>}
        {(d.obrazky.length > 0 || d.video) && <Gallery images={d.obrazky} video={d.video} />}
        <div className="fb-bar">
          <span className="fb-act" title={t("Reakce")}><Like />{r.like && <span className="tnum">{r.like}</span>}</span>
          <span className="fb-act" title={t("Komentáře")}><Comment />{r.comment && <span className="tnum">{r.comment}</span>}</span>
          <span className="fb-act" title={t("Sdílení")}><Share />{r.share && <span className="tnum">{r.share}</span>}</span>
        </div>
        {r.rest.length > 0 && (
          <p className="post-nums fb-stats">
            {r.rest.map((c, i) => <span key={i} className="post-num" title={c.note ?? undefined}><b className="tnum">{c.value}</b> {c.label}</span>)}
          </p>
        )}
        {it.key && <FbComment project={project} postKey={it.key} title={it.title} />}
      </article>
    </li>
  );
}

/**
 * "Napsat komentář…" under the post, as on Facebook — but it goes to the project's session: a message in Zprávy tied
 * to the post (`souvisi` = its key, the chip there leads back), and the talk goes on there (zakladatel 21. 12. 2026).
 */
function FbComment({ project, postKey, title }: { project: Project; postKey: string; title: string }) {
  const { go, settleWaiting } = useBoard();
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);
  const href = `/p/${project.slug}/zpravy`;
  const send = async () => {
    const v = text.trim();
    if (!v || state === "sending") return;
    setState("sending"); setErr(null);
    const r = await sendMessageAction(project.id, v, [], postKey);
    if (!r.ok) { setState("idle"); setErr(r.error); return; }
    settleWaiting(project.id);
    setText(""); setState("sent");
  };
  return (
    <div className="fb-comment">
      <span className="fb-avatar fb-me fb-avatar-s" aria-hidden>{t("Ty")}</span>
      <div className="fb-comment-box">
        <textarea rows={1} value={text} maxLength={4000} disabled={state === "sending"}
                  placeholder={t("Napiš komentář relaci…")} aria-label={t("Komentář k příspěvku „{title}“ pro relaci", { title })}
                  onChange={(e) => { setText(e.target.value); if (state === "sent") setState("idle"); e.target.style.height = "auto"; e.target.style.height = `${e.target.scrollHeight}px`; }}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); void send(); } }} />
        <button type="button" className="fb-send" onClick={() => void send()} disabled={!text.trim() || state === "sending"} aria-label={t("Odeslat komentář")}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><path d="M3 20.5 21 12 3 3.5l.01 6.6L15 12 3.01 13.9z" fill="currentColor" /></svg>
        </button>
      </div>
      {state === "sent" && (
        <p className="fb-sent" role="status">
          {t("Odesláno relaci.")}{" "}
          <a href={href} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(href); }}>{t("Pokračovat ve Zprávách")}</a>
        </p>
      )}
      {err && <p className="err fb-sent" role="alert">{err}</p>}
    </div>
  );
}

/** The text with blue links and #hashtags; closed, three lines and "… Zobrazit víc" when it runs longer. */
function FbText({ text, open, cut, onMore }: { text: string; open: boolean; cut: boolean; onMore: () => void }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [over, setOver] = useState(cut);
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setOver(cut || el.scrollHeight > el.clientHeight + 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, cut, text]);
  return (
    <div className="fb-text-wrap">
      <p ref={ref} className={`fb-text${open ? " open" : ""}`}>
        {textParts(text).map((x, i) => x.href
          ? <a key={i} href={x.href} target="_blank" rel="noopener noreferrer">{x.text}</a>
          : x.tag ? <span key={i} className="fb-tag">{x.text}</span> : x.text)}
      </p>
      {!open && over && <button type="button" className="fb-more" onClick={onMore}>… <span>{t("Zobrazit víc")}</span></button>}
    </div>
  );
}

type Shot = PostImage & { w?: number; h?: number };

/** Facebook's arrangement: one picture in its own shape, two side by side, three one big + two, four 2 × 2, five and six 2 + 3. */
function Gallery({ images, video }: { images: PostImage[]; video: string | null }) {
  const [zoom, setZoom] = useState<number | null>(null);
  const shots = images.map((o) => o as Shot);
  const n = shots.length;
  if (!n && video)
    return (
      <a className="fb-pics n1 fb-video-only" href={video} target="_blank" rel="noopener noreferrer" aria-label={t("Přehrát video")}>
        <span className="fb-play" aria-hidden><svg viewBox="0 0 24 24" width="30" height="30"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></span>
      </a>
    );
  const shown = shots.slice(0, 5);
  const first = shots[0];
  const ratio = first.w && first.h ? first.w / first.h : null;
  const tall = ratio !== null ? ratio < 0.95 : false;
  // one picture: its own shape, held between a tall 4 : 5 and a wide 1.91 : 1 (what Facebook shows in the feed)
  const style = n === 1 ? { aspectRatio: ratio ? String(Math.min(1.91, Math.max(0.8, ratio))) : undefined } : undefined;
  const all: IdeaImage[] = shots.map((o) => ({ popis: o.popis, asset: o.asset, w: o.w ?? null, h: o.h ?? null }));
  return (
    <>
      <div className={`fb-pics n${Math.min(n, 5)}${tall ? " tall" : ""}`} style={style}>
        {shown.map((o, i) => {
          const img = (
            // eslint-disable-next-line @next/next/no-img-element -- the project's own asset
            <img src={`/media/asset/${o.asset}${n === 1 ? "" : "?t=2"}`} alt={o.popis} loading="lazy" decoding="async" width={o.w} height={o.h} />
          );
          // a video: its first still opens it
          if (video && i === 0)
            return (
              <a key={`${o.asset}-${i}`} className="fb-pic" href={video} target="_blank" rel="noopener noreferrer" aria-label={t("Přehrát video")}>
                {img}<span className="fb-play" aria-hidden><svg viewBox="0 0 24 24" width="30" height="30"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></span>
              </a>
            );
          return (
            <button key={`${o.asset}-${i}`} type="button" className="fb-pic" onClick={() => setZoom(i)}
                    aria-label={o.popis ? t("Zvětšit obrázek: {popis}", { popis: o.popis }) : t("Zvětšit obrázek")}>
              {img}
              {i === 4 && n > 5 && <span className="fb-plus tnum">+{n - 5}</span>}
            </button>
          );
        })}
      </div>
      {zoom !== null && createPortal(<Lightbox images={all} start={zoom} onClose={() => setZoom(null)} />, document.body)}
    </>
  );
}

/** The whole post in the detail panel: when, the state, the full text, the pictures, the numbers, the link. */
export function PostBody({ it, items }: { it: Item; items: Item[] }) {
  const { openDetail, today } = useBoard();
  const d = postOf(it);
  const approval = d.stav === "ceka" ? approvalOf(it, items) : null;
  return (
    <>
      <p className="dp-post-meta">
        {d.sit && <span className="post-net">{d.sit}</span>}
        <span className={`post-stav s-${d.stav}`}>{t(POST_STAV_LABEL[d.stav])}</span>
        {postLate(it, today) && <span className="tag red">{t("čas už prošel")}</span>}
      </p>
      {approval && (
        <p className="dp-post-approve">
          <button type="button" className="btn btn-p" onClick={() => openDetail(approval.id)}>{t("Schválit…")}</button>
        </p>
      )}
      {d.text && <blockquote className="quote dp-post-text">{d.text}</blockquote>}
      {d.obrazky.length > 0 && (
        <div className="figs dp-sec">
          {d.obrazky.map((o, i) => (
            <figure key={i}>
              {/* eslint-disable-next-line @next/next/no-img-element -- the project's own asset */}
              <img src={`/media/asset/${o.asset}`} alt={o.popis || t("Obrázek {n}", { n: i + 1 })} loading="lazy" />
              {o.popis && <figcaption>{o.popis}</figcaption>}
            </figure>
          ))}
        </div>
      )}
      {d.cisla.length > 0 && (
        <div className="dp-sec">
          <div className="post-nums big">
            {d.cisla.map((c, i) => <span key={i} className="post-num" title={c.note ?? undefined}><b className="tnum">{c.value}</b> {c.label}</span>)}
          </div>
          {d.zmereno && <p className="sub">{t("Změřeno {when}", { when: d.zmereno.replace("T", " ").slice(0, 16) })}</p>}
        </div>
      )}
      {d.poznamka && <p className="dp-text dp-sec">{czTypo(d.poznamka)}</p>}
      {d.video && (
        <p className="dp-sec">
          <a className="btn btn-t" href={d.video} target="_blank" rel="noopener noreferrer">{t("Přehrát video")} <IconExternal size={15} /></a>
        </p>
      )}
      {d.odkaz && (
        <p className="dp-sec">
          <a className="btn btn-t" href={d.odkaz} target="_blank" rel="noopener noreferrer">{t("Otevřít příspěvek")} <IconExternal size={15} /></a>
        </p>
      )}
    </>
  );
}
