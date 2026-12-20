"use client";
/**
 * Karta Příspěvky: a project's posts for a social network (src/lib/posts.ts) — what waits on his approval, what is
 * planned, what is out. One card per post: the first picture, the network and when it goes out, the state, the title
 * and the start of the text, and for a published one its numbers. A tap opens the whole post (Detail.tsx); a post that
 * waits for approval has "Schválit…" — the session's decision for it, with its "Zveřejnit" / "Neposílat".
 */
import { useBoard } from "./state";
import { Empty } from "./common";
import { IconExternal, IconMegaphone, IconRight } from "../Icons";
import { POST_STAV_LABEL, approvalOf, postGroups, postLate, postOf } from "@/lib/posts";
import { visibleTabs, type Item, type ProjectData } from "@/lib/model";
import { whenText } from "@/lib/time";
import { czTypo } from "@/lib/text";
import { t } from "@/lib/i18n";

export function Prispevky({ p }: { p: ProjectData }) {
  const { go } = useBoard();
  const groups = postGroups(p.items);
  if (!groups.length) return <Empty title={t("Žádné příspěvky.")} />;
  const numbers = p.metrics.length > 0 && visibleTabs(p.project, p.items).includes("cisla");
  const numbersHref = `/p/${p.project.slug}/cisla`;
  return (
    <div className="posts">
      {groups.map((g) => (
        <section key={g.key} className={`posts-group g-${g.key}`} aria-labelledby={`posts-${g.key}`}>
          <h2 className="glabel" id={`posts-${g.key}`}>{g.label}<span className="count">{g.items.length}</span></h2>
          <ul className="posts-list">{g.items.map((it) => <PostCard key={it.id} it={it} items={p.items} />)}</ul>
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

function PostCard({ it, items }: { it: Item; items: Item[] }) {
  const { openDetail, today } = useBoard();
  const d = postOf(it);
  const approval = d.stav === "ceka" ? approvalOf(it, items) : null;
  const late = postLate(it, today);
  const when = it.due ? whenText(it.due, d.cas, today, d.stav === "zverejneno") : null;
  const thumb = d.obrazky[0];
  return (
    <li className={`post s-${d.stav}${late ? " late" : ""}`} data-post={it.key ?? it.id}>
      <button type="button" className="post-main" onClick={() => openDetail(it.id)}>
        <span className="post-thumb" aria-hidden>
          {thumb
            // eslint-disable-next-line @next/next/no-img-element -- the project's own asset, small and lazy
            ? <img src={`/media/asset/${thumb.asset}?t=2`} alt="" loading="lazy" decoding="async" />
            : <IconMegaphone size={26} />}
          {d.obrazky.length > 1 && <span className="post-more tnum">+{d.obrazky.length - 1}</span>}
        </span>
        <span className="post-body">
          <span className="post-meta">
            {d.sit && <span className="post-net">{d.sit}</span>}
            {when && <span className={`post-when tnum${late ? " late" : ""}`}>{when}</span>}
            <span className={`post-stav s-${d.stav}`}>{t(POST_STAV_LABEL[d.stav])}</span>
            {late && <span className="tag red">{t("čas už prošel")}</span>}
          </span>
          <span className="post-title">{czTypo(it.title)}</span>
          {d.text && <span className="post-text">{d.text}</span>}
          {d.cisla.length > 0 && (
            <span className="post-nums">
              {d.cisla.slice(0, 4).map((c, i) => <span key={i} className="post-num"><b className="tnum">{c.value}</b> {c.label}</span>)}
            </span>
          )}
        </span>
      </button>
      {(approval || d.odkaz) && (
        <div className="post-actions">
          {approval && <button type="button" className="btn btn-p btn-sm" onClick={() => openDetail(approval.id)}>{t("Schválit…")}</button>}
          {d.odkaz && (
            <a className="btn btn-t btn-sm post-open" href={d.odkaz} target="_blank" rel="noopener noreferrer">
              {t("Otevřít příspěvek")} <IconExternal size={15} />
            </a>
          )}
        </div>
      )}
    </li>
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
      {d.odkaz && (
        <p className="dp-sec">
          <a className="btn btn-t" href={d.odkaz} target="_blank" rel="noopener noreferrer">{t("Otevřít příspěvek")} <IconExternal size={15} /></a>
        </p>
      )}
    </>
  );
}
