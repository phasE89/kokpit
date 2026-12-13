"use client";
import { useActionState, useState } from "react";
import { loginAction } from "../actions";
import { t } from "@/lib/i18n";

/** `code`: the second factor is on — every login needs a code from the app (or a recovery code) with the password. */
export function LoginForm({ code = false }: { code?: boolean }) {
  const [state, action, pending] = useActionState(loginAction, { error: null as string | null });
  const [show, setShow] = useState(false);
  const [recovery, setRecovery] = useState(false);
  return (
    <form action={action} className="login-form" noValidate>
      <label htmlFor="heslo" className="flabel">{t("Heslo")}</label>
      <div className="login-pw">
        <input id="heslo" name="heslo" type={show ? "text" : "password"} className="field" autoComplete="current-password"
               autoFocus required maxLength={1000} aria-invalid={!!state.error} aria-describedby={state.error ? "login-err" : undefined} />
        <button type="button" className="btn btn-t btn-sm" onClick={() => setShow((v) => !v)} aria-pressed={show}>
          {show ? t("Skrýt") : t("Ukázat")}
        </button>
      </div>
      {code && (
        <>
          <label htmlFor="kod" className="flabel">{recovery ? t("Záložní kód") : t("Kód z aplikace")}</label>
          <div className="login-code">
            {recovery
              ? <input key="zalozni" id="kod" name="kod" type="text" className="field" autoComplete="off" autoCapitalize="characters" spellCheck={false}
                       required maxLength={40} placeholder="XXXX-XXXX-XXXX-XXXX" aria-invalid={!!state.error} aria-describedby={state.error ? "login-err" : undefined} />
              : <input key="aplikace" id="kod" name="kod" type="text" className="field" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*"
                       required maxLength={12} placeholder="123456" aria-invalid={!!state.error} aria-describedby={state.error ? "login-err" : undefined} />}
            <button type="button" className="btn btn-t btn-sm" onClick={() => setRecovery((v) => !v)}>
              {recovery ? t("Použít kód z aplikace") : t("Použít záložní kód")}
            </button>
          </div>
        </>
      )}
      {state.error && <p id="login-err" className="err" role="alert">{state.error}</p>}
      {state.error && code && <p className="sub login-hint">{t("Po více špatných kódech Kokpit kód z aplikace chvíli nepřijímá. Záložní kód funguje vždy.")}</p>}
      <button type="submit" className="btn btn-p login-submit" disabled={pending}>{pending ? t("Ověřuji…") : t("Přihlásit")}</button>
    </form>
  );
}
