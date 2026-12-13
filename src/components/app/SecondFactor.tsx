"use client";
/**
 * Nastavení → Druhý faktor (docs/bezpecnost.md): a code from an authenticator app asked with the password at every
 * login. Off → the secret is shown once (QR code, a link for the phone, the text) → a code from the app turns it on
 * → ten recovery codes are shown once. On → new recovery codes or off, each with a code.
 */
import { useEffect, useState, useTransition } from "react";
import { secondFactorAction, secondFactorBeginAction, secondFactorCodesAction, secondFactorConfirmAction, secondFactorOffAction } from "@/app/actions";
import type { SecondFactorState } from "@/lib/data/secondFactor";
import { t } from "@/lib/i18n";
import { stamp } from "@/lib/time";
import { useBoard } from "./state";

type Setup = { secret: string; uri: string; qr: string[] };

/** Black squares on white whatever the look: a camera reads nothing else. A quiet edge of 4 squares around. */
function Qr({ rows }: { rows: string[] }) {
  const n = rows.length;
  const edge = 4;
  let d = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < n; x++) if (row[x] === "1") d += `M${x + edge} ${y + edge}h1v1h-1z`;
  });
  return (
    <svg className="qr" viewBox={`0 0 ${n + 2 * edge} ${n + 2 * edge}`} width={212} height={212} role="img" aria-label={t("QR kód pro aplikaci s kódy")} shapeRendering="crispEdges">
      <rect width="100%" height="100%" fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

export function SecondFactor() {
  const { now } = useBoard();
  const [state, setState] = useState<SecondFactorState | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [ask, setAsk] = useState<"off" | "codes" | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    start(async () => {
      const r = await secondFactorAction();
      if (r.ok) setState(r.state); else setErr(r.error);
    });
  }, []);

  const begin = () => start(async () => {
    setErr(null); setCode("");
    const r = await secondFactorBeginAction();
    if (r.ok) setSetup({ secret: r.secret, uri: r.uri, qr: r.qr }); else setErr(r.error);
  });
  const confirm = () => start(async () => {
    setErr(null);
    const r = await secondFactorConfirmAction(code);
    if (!r.ok) { setErr(r.error); return; }
    setCodes(r.codes); setState(r.state); setSetup(null); setCode("");
  });
  const withCode = () => start(async () => {
    setErr(null);
    if (ask === "off") {
      const r = await secondFactorOffAction(code);
      if (!r.ok) { setErr(r.error); return; }
      setState(r.state); setCodes(null);
    } else {
      const r = await secondFactorCodesAction(code);
      if (!r.ok) { setErr(r.error); return; }
      setState(r.state); setCodes(r.codes);
    }
    setAsk(null); setCode("");
  });
  const copy = async () => {
    try { await navigator.clipboard.writeText((codes ?? []).join("\n")); setCopied(true); } catch { /* the codes stay on the screen to be written down */ }
  };
  const copyKey = async () => {
    try { await navigator.clipboard.writeText(setup?.secret ?? ""); setKeyCopied(true); } catch { /* the key stays on the screen to be typed */ }
  };
  const cancel = () => { setSetup(null); setAsk(null); setCode(""); setErr(null); setKeyCopied(false); };

  return (
    <section className="section second-factor" aria-labelledby="druhy-faktor-h">
      <h2 className="h2" id="druhy-faktor-h" style={{ marginBottom: 8 }}>{t("Druhý faktor")}</h2>
      {!state && !err && <div className="skeleton" style={{ height: 44 }} />}

      {codes && (
        <div className="panel sf-codes">
          <p><strong>{t("Záložní kódy")}</strong></p>
          <p className="sub">{t("Ulož si je teď (správce hesel, papír). Každý jde použít jednou místo kódu z aplikace, když nebudeš mít telefon. Znovu se neukážou.")}</p>
          <ul className="sf-list" aria-label={t("Záložní kódy")}>{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
          <div className="row-actions">
            <button type="button" className="btn btn-o" onClick={() => void copy()}>{copied ? t("Zkopírováno") : t("Zkopírovat")}</button>
            <button type="button" className="btn btn-p" onClick={() => { setCodes(null); setCopied(false); }}>{t("Mám je uložené")}</button>
          </div>
        </div>
      )}

      {state && !setup && !codes && (!state.on || state.unreadable) && (
        <>
          {state.unreadable
            ? <p className="err" role="alert">{t("Kódy z aplikace teď nefungují: změnilo se tajemství KOKPIT_SESSION_SECRET. Přihlásit se jde záložním kódem. Nastav druhý faktor znovu.")}</p>
            : <p className="sub">{t("Při přihlášení se Kokpit zeptá i na kód z aplikace v telefonu. Kdo zná jen heslo, se nepřihlásí.")}</p>}
          <div className="row-actions">
            <button type="button" className="btn btn-o" disabled={pending} onClick={begin}>{state.unreadable ? t("Nastavit znovu") : t("Zapnout druhý faktor")}</button>
          </div>
        </>
      )}

      {setup && (
        <div className="sf-setup">
          <p>{t("1. Otevři v telefonu aplikaci s kódy (na iPhonu Hesla, jinde třeba Google Authenticator) a naskenuj tenhle kód.")}</p>
          <Qr rows={setup.qr} />
          <div className="sf-row">
            <span className="sub">{t("Jsi na telefonu?")}</span>
            <a className="btn btn-o" href={setup.uri}>{t("Přidat do aplikace")}</a>
          </div>
          <p className="sub">{t("Nejde to? Zadej do aplikace ručně:")}</p>
          <div className="sf-row">
            <code className="sf-secret">{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
            <button type="button" className="btn btn-t btn-sm" onClick={() => void copyKey()}>{keyCopied ? t("Zkopírováno") : t("Zkopírovat")}</button>
          </div>
          <label htmlFor="sf-kod">{t("2. Opiš sem šestimístný kód, který aplikace ukazuje.")}</label>
          <div className="sf-row">
            <input id="sf-kod" className="field" inputMode="numeric" autoComplete="one-time-code" maxLength={12} placeholder="123456"
                   value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && code.trim()) confirm(); }} />
            <button type="button" className="btn btn-p" disabled={pending || !code.trim()} onClick={confirm}>{t("Zapnout")}</button>
            <button type="button" className="btn btn-t" disabled={pending} onClick={cancel}>{t("Zrušit")}</button>
          </div>
          <p className="sub">{t("Po zapnutí se ostatní zařízení odhlásí. Při každém dalším přihlášení bude Kokpit chtít heslo i kód.")}</p>
        </div>
      )}

      {state?.on && !state.unreadable && !setup && !codes && (
        <>
          <p className="sub">
            {state.since ? t("Zapnuto od {kdy}.", { kdy: stamp(state.since, now) }) : t("Zapnuto.")}{" "}
            {t("Záložních kódů zbývá: {n}.", { n: state.codesLeft })}
          </p>
          {ask ? (
            <>
              <label htmlFor="sf-over">{t("Kód z aplikace nebo záložní kód")}</label>
              <div className="sf-row">
                <input id="sf-over" className="field" autoComplete="one-time-code" maxLength={40} value={code} onChange={(e) => setCode(e.target.value)}
                       onKeyDown={(e) => { if (e.key === "Enter" && code.trim()) withCode(); }} />
                <button type="button" className={ask === "off" ? "btn btn-d" : "btn btn-p"} disabled={pending || !code.trim()} onClick={withCode}>
                  {ask === "off" ? t("Vypnout druhý faktor") : t("Vytvořit nové kódy")}
                </button>
                <button type="button" className="btn btn-t" disabled={pending} onClick={cancel}>{t("Zrušit")}</button>
              </div>
            </>
          ) : (
            <div className="row-actions">
              <button type="button" className="btn btn-o" onClick={() => { setAsk("codes"); setErr(null); }}>{t("Nové záložní kódy")}</button>
              <button type="button" className="btn btn-d" onClick={() => { setAsk("off"); setErr(null); }}>{t("Vypnout")}</button>
            </div>
          )}
        </>
      )}

      {state?.lastWrongCode && (
        <p className="err sf-warn">
          {t("Naposledy přišlo správné heslo se špatným kódem {kdy}. Jestli jsi to nebyl ty, změň si heslo.", { kdy: stamp(state.lastWrongCode, now) })}
        </p>
      )}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}
