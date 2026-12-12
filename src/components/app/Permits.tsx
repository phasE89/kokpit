"use client";
/**
 * Claude Code asks before running a tool that is not pre-allowed; with the hook (`kokpit.py permit`) the question
 * comes here. One card per waiting prompt, at the very top of Přehled and of the project's Teď, and in the project's
 * Zprávy pinned right above the message field: the project, the tool and exactly what would run (`summary`, plain
 * text in a <pre> — never Markdown, links or HTML), how long it has been waiting, and "Zamítnout" / "Povolit jednou"
 * far apart. No deadline: the card stays while Claude still waits (its hook keeps asking). Red = it waits on Martin
 * now (docs/vzhled.md).
 */
import { useEffect, useState, useTransition } from "react";
import { useBoard, type PermitCard } from "./state";
import { ProjectMark, useAgent, useAgentKind } from "./common";
import { agentVars } from "@/lib/agent";
import { setRemotePermitsAction } from "@/app/actions";
import { waitedText } from "@/lib/permits";
import { t } from "@/lib/i18n";

/** A "now" (device time + server skew) that moves every 15 s, only while some card waits. */
function useNowMs(on: boolean, skew: number): number {
  const [now, setNow] = useState(() => Date.now() + skew);
  useEffect(() => {
    if (!on) return;
    const tick = () => setNow(Date.now() + skew);
    const first = setTimeout(tick, 0);
    const iv = setInterval(tick, 15_000);
    return () => { clearTimeout(first); clearInterval(iv); };
  }, [on, skew]);
  return now;
}

/**
 * The cards of all projects (Přehled) or of one (`projectId`: Teď, and Zprávy with `dock` — there inside the field's
 * sticky dock, the command scrolls within a lower box). Nothing when none waits.
 */
export function PermitCards({ projectId, dock = false }: { projectId?: string; dock?: boolean }) {
  const { permits, permitSkew, byId } = useBoard();
  const shown = permits.filter((p) => (!projectId || p.projectId === projectId) && byId.has(p.projectId));
  const now = useNowMs(shown.length > 0, permitSkew);
  const ag = useAgentKind(shown.map((p) => p.projectId));
  if (!shown.length) return null;
  return (
    <section className={`permits${dock ? " permits-dock" : ""}`} aria-label={ag.kind === "generic" && ag.plural ? t("Agenti čekají na povolení") : t("{Agent} čeká na povolení", agentVars(ag))}>
      {shown.map((p) => <PermitCardView key={p.id} p={p} now={now} showProject={!projectId} />)}
    </section>
  );
}

function PermitCardView({ p, now, showProject }: { p: PermitCard; now: number; showProject: boolean }) {
  const { byId, answerPermit } = useBoard();
  const project = byId.get(p.projectId)?.project;
  const a = useAgent(p.projectId);
  const waiting = p.state === "wait" || p.state === "sending";
  const head = `permit-h-${p.id}`;
  return (
    <article className={`permit${waiting ? "" : " done"}`} aria-labelledby={head} data-permit={p.id}>
      <header className="permit-head">
        {project && <ProjectMark project={project} size={22} />}
        {project && <span className="permit-proj">{project.name}</span>}
        {waiting && <span className="permit-waited tnum">{waitedText(p.createdAt, now)}</span>}
      </header>
      <p className="permit-title" id={head}>{t("{Agent} čeká na povolení", a)}{!showProject && project ? <span className="sr-only"> · {project.name}</span> : null}</p>
      <p className="permit-tool">{t("Nástroj")} <code>{p.tool}</code></p>
      {/* exactly the text the hook built on Martin's computer: React escapes it, nothing is linked or formatted */}
      <pre className="permit-pre" tabIndex={0} aria-label={t("Co {agent} spustí", a)}>{p.summary}</pre>
      {waiting ? (
        <>
          <div className="permit-actions">
            <button type="button" className="btn btn-d permit-deny" disabled={p.state === "sending"} onClick={() => answerPermit(p, "deny")}>{t("Zamítnout")}</button>
            <button type="button" className="btn btn-p permit-allow" disabled={p.state === "sending"} onClick={() => answerPermit(p, "allow")}>{t("Povolit jednou")}</button>
          </div>
          {p.error && <p className="err" role="alert">{p.error}</p>}
        </>
      ) : (
        <p className={`permit-result ${p.state}`} role="status">
          {p.state === "allow" ? t("Povoleno — předáno do terminálu") : p.state === "deny" ? t("Zamítnuto") : p.error ?? t("{Agent} už na odpověď nečeká.", a)}
        </p>
      )}
    </article>
  );
}

/** Nastavení: the switch for the whole Kokpit (default on). Off: nothing is accepted and what waits is withdrawn. */
export function RemotePermitsSwitch() {
  const { remotePermits } = useBoard();
  const [value, setValue] = useState(remotePermits);
  const [seen, setSeen] = useState(remotePermits);
  if (seen !== remotePermits) { setSeen(remotePermits); setValue(remotePermits); }
  const [pending, start] = useTransition();
  const [err, setErr] = useState(false);
  const flip = () => {
    const next = !value;
    setValue(next); setErr(false);
    start(async () => {
      const r = await setRemotePermitsAction(next);
      if (!r.ok) { setValue(!next); setErr(true); }
    });
  };
  return (
    <section className="section" aria-labelledby="povoleni-h">
      <h2 className="h2" id="povoleni-h" style={{ marginBottom: 8 }}>{t("Povolení příkazů")}</h2>
      <label className="push-project permits-switch">
        <span className="grow">
          {t("Povolovat příkazy z Kokpitu")}
          <span className="sub" style={{ display: "block", fontSize: 13 }}>
            {t("Když se agent v terminálu zeptá, jestli smí něco spustit, otázka přijde i sem a odpovíš klepnutím. Kdo zná heslo do Kokpitu, může na tvém počítači povolit příkaz, o který agent požádá.")}
          </span>
        </span>
        {err && <span className="err" role="alert">{t("Neuložilo se")}</span>}
        <input type="checkbox" role="switch" className="switch" checked={value} disabled={pending} onChange={flip} aria-label={t("Povolovat příkazy z Kokpitu")} />
      </label>
    </section>
  );
}
