"use client";
import { useActionState, useState } from "react";
import { loginAction } from "../actions";
import { t } from "@/lib/i18n";

export function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, { error: null as string | null });
  const [show, setShow] = useState(false);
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
      {state.error && <p id="login-err" className="err" role="alert">{state.error}</p>}
      <button type="submit" className="btn btn-p login-submit" disabled={pending}>{pending ? t("Ověřuji…") : t("Přihlásit")}</button>
    </form>
  );
}
