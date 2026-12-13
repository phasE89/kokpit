import { redirect } from "next/navigation";
import { isMartin } from "@/lib/auth/server";
import { LoginForm } from "./LoginForm";
import { Logo } from "@/components/Icons";
import { getSql } from "@/lib/db";
import { requestLocale } from "@/lib/data/locale";
import { secondFactorOn } from "@/lib/data/secondFactor";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/** The language of this request (the database may be down: then the environment decides). */
async function locale() {
  try { await requestLocale(getSql()); } catch { await requestLocale(null); }
}

export async function generateMetadata() {
  await locale();
  return { title: t("Přihlášení · Kokpit") };
}

/** Login. Shows nothing about projects — the page is public. */
export default async function LoginPage() {
  if (await isMartin()) redirect("/");
  await locale();
  const configured = !!process.env.KOKPIT_PASSWORD_HASH && (process.env.KOKPIT_SESSION_SECRET ?? "").length >= 32;
  // the second factor is on: the form asks for the code too (the page says nothing else about the installation)
  let code = false;
  try { code = configured && (await secondFactorOn(getSql())); } catch { /* no database: the login itself says so */ }
  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand"><Logo size={34} /><span>Kokpit</span></div>
        {configured ? <LoginForm code={code} /> : (
          <p className="err" role="alert">{t("Přihlášení není nastavené (chybí KOKPIT_PASSWORD_HASH nebo KOKPIT_SESSION_SECRET).")}</p>
        )}
      </div>
    </main>
  );
}
