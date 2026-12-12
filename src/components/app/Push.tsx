"use client";
/** Nastavení → Upozornění: this device on/off (permission asked on the tap), and a switch per project for all devices. */
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { setLimitWarnAction, setProjectPushAction, setPushMessagesAction } from "@/app/actions";
import { currentSubscription, detectSupport, disablePush, enablePush, pingVisible, readPushId, type PushSupport } from "@/lib/push/client";
import { useBoard } from "./state";
import { ProjectMark, useAgentAll } from "./common";
import { t } from "@/lib/i18n";

type Device = "loading" | "on" | "off" | "denied";

export function PushSettings({ pushKey }: { pushKey: string | null }) {
  const { projects } = useBoard();
  const a = useAgentAll();
  const live = projects.filter((p) => !p.project.archived);
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [device, setDevice] = useState<Device>("loading");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const s = detectSupport(pushKey);
    let off = false;
    (async () => {
      let d: Device = "off";
      if (s === "ok") {
        if (Notification.permission === "denied") d = "denied";
        else if ((await currentSubscription().catch(() => null)) && readPushId()) d = "on";
      }
      if (!off) { setSupport(s); setDevice(d); }
    })();
    return () => { off = true; };
  }, [pushKey]);

  const turnOn = async () => {
    if (!pushKey) return;
    setBusy(true); setErr(null);
    const r = await enablePush(pushKey);
    setBusy(false);
    if (r === "on") { setDevice("on"); pingVisible(true); }
    else if (r === "denied") setDevice(Notification.permission === "denied" ? "denied" : "off");
    else setErr(t("Zapnout se nepovedlo. Zkus to znovu."));
  };
  const turnOff = async () => {
    setBusy(true); setErr(null);
    await disablePush();
    setBusy(false);
    setDevice("off");
  };

  return (
    <section className="section" aria-labelledby="push-h">
      <h2 className="h2" id="push-h" style={{ marginBottom: 8 }}>{t("Upozornění")}</h2>
      <div className="push-device">
        <span className="grow">{t("Upozornění na tomto zařízení")}</span>
        {support === "ok" && device === "on" && <button type="button" className="btn btn-o" disabled={busy} onClick={() => void turnOff()}>{t("Vypnout")}</button>}
        {support === "ok" && device === "off" && <button type="button" className="btn btn-p" disabled={busy} onClick={() => void turnOn()}>{t("Zapnout")}</button>}
      </div>
      {support === "ok" && device === "on" && <p className="sub" style={{ marginTop: 4 }}>{t("Zapnuto. Přijde, když na tebe něco čeká — nové rozhodnutí, otázka od {agent2}, něco spěchá. A když je Kokpit na tomhle zařízení zrovna otevřený, nepřijde nic.", a)}</p>}
      {support === "ok" && device === "denied" && <p className="sub" style={{ marginTop: 4 }}>{t("Upozornění má Kokpit v nastavení zařízení zakázaná — povol je tam a vrať se sem.")}</p>}
      {support === "ios-home" && <p className="sub push-howto" style={{ marginTop: 4 }}>{t("Na iPhonu chodí upozornění jen z Kokpitu na ploše: v Safari")} <strong>{t("Sdílet → Přidat na plochu")}</strong>{t(", pak Kokpit otevři z plochy a zapni je tady.")}</p>}
      {support === "unsupported" && <p className="sub" style={{ marginTop: 4 }}>{t("Tenhle prohlížeč upozornění neumí.")}</p>}
      {support === "no-server" && <p className="sub" style={{ marginTop: 4 }}>{t("Upozornění nejsou na serveru nastavená.")}</p>}
      {err && <p className="err" role="alert" style={{ marginTop: 4 }}>{err}</p>}
      <MessagesSwitch />
      <LimitWarnSwitch />
      {live.length > 0 && (
        <ul className="push-projects" aria-label={t("Upozornění podle projektu")}>
          {live.map((p) => <ProjectSwitch key={p.project.id} id={p.project.id} name={p.project.name} on={p.project.push} mark={<ProjectMark project={p.project} size={22} />} />)}
        </ul>
      )}
    </section>
  );
}

function ProjectSwitch({ id, name, on, mark }: { id: string; name: string; on: boolean; mark: ReactNode }) {
  const [value, setValue] = useState(on);
  const [pending, start] = useTransition();
  const [err, setErr] = useState(false);
  // the server's value after a refresh wins
  const [seen, setSeen] = useState(on);
  if (seen !== on) { setSeen(on); setValue(on); }
  const flip = () => {
    const next = !value;
    setValue(next); setErr(false);
    start(async () => {
      const r = await setProjectPushAction(id, next);
      if (!r.ok) { setValue(!next); setErr(true); }
    });
  };
  return (
    <li>
      <label className="push-project">
        {mark}
        <span className="grow">{name}</span>
        {err && <span className="err" role="alert">{t("Neuložilo se")}</span>}
        <input type="checkbox" role="switch" className="switch" checked={value} disabled={pending} onChange={flip} aria-label={t("Upozornění: {name}", { name })} />
      </label>
    </li>
  );
}

/** A plain message from a session is pushed too (default on, owner 12. 12. 2026); off = only what waits on the owner. */
function MessagesSwitch() {
  const { pushMessages } = useBoard();
  const a = useAgentAll();
  const [value, setValue] = useState(pushMessages);
  const [pending, start] = useTransition();
  const [err, setErr] = useState(false);
  const [seen, setSeen] = useState(pushMessages);
  if (seen !== pushMessages) { setSeen(pushMessages); setValue(pushMessages); }
  const flip = () => {
    const next = !value;
    setValue(next); setErr(false);
    start(async () => {
      const r = await setPushMessagesAction(next);
      if (!r.ok) { setValue(!next); setErr(true); }
    });
  };
  return (
    <label className="push-project push-limit">
      <span className="grow">{t("Zprávy od {agent2}", a)}<span className="sub" style={{ display: "block", fontSize: 13 }}>{t("I běžná zpráva nebo odpověď. Nejvýš jednou za 2 minuty na projekt.")}</span></span>
      {err && <span className="err" role="alert">{t("Neuložilo se")}</span>}
      <input type="checkbox" role="switch" className="switch" checked={value} disabled={pending} onChange={flip} aria-label={t("Upozornit na zprávy od {agent2}", a)} />
    </label>
  );
}

/** Claude limits: "vyčerpán" and "obnoven" always (in Zprávy, pushed); the 90 % warning only when switched on. */
function LimitWarnSwitch() {
  const { limitWarn } = useBoard();
  const [value, setValue] = useState(limitWarn);
  const [pending, start] = useTransition();
  const [err, setErr] = useState(false);
  const [seen, setSeen] = useState(limitWarn);
  if (seen !== limitWarn) { setSeen(limitWarn); setValue(limitWarn); }
  const flip = () => {
    const next = !value;
    setValue(next); setErr(false);
    start(async () => {
      const r = await setLimitWarnAction(next);
      if (!r.ok) { setValue(!next); setErr(true); }
    });
  };
  return (
    <label className="push-project push-limit">
      <span className="grow">{t("Limit Claude už na 90 %")}<span className="sub" style={{ display: "block", fontSize: 13 }}>{t("Vyčerpání a obnovení hlásí Kokpit vždy.")}</span></span>
      {err && <span className="err" role="alert">{t("Neuložilo se")}</span>}
      <input type="checkbox" role="switch" className="switch" checked={value} disabled={pending} onChange={flip} aria-label={t("Upozornit na limit Claude už na 90 %")} />
    </label>
  );
}
