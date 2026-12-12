import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireMartin } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import { loadDashboard } from "@/lib/data/load";
import { ensureSelfProject } from "@/lib/data/self";
import { App } from "@/components/app/App";
import { LAST_PROJECT_COOKIE, type Dashboard } from "@/lib/model";
import { DEFAULT_LOOK } from "@/lib/look";
import { RAIL_COOKIE, parseRailFolded } from "@/lib/rail";
import { getAppearance } from "@/lib/data/appearance";
import { requestLocale } from "@/lib/data/locale";
import { t } from "@/lib/i18n";

export const dynamic = "force-dynamic";

/**
 * Every signed-in address ("/", "/p/<slug>[/<tab>]", "/nastaveni", "/novy-projekt") renders this page: the session
 * is checked first, then all data are loaded once and the client switches views without further requests.
 */
export default async function Page({ params, searchParams }: { params: Promise<{ path?: string[] }>; searchParams: Promise<{ vyber?: string }> }) {
  await requireMartin();
  // Framework paths are never app views (e.g. "/_next/staticX" that reached the app).
  if ((await params).path?.[0]?.startsWith("_next")) notFound();
  let data: Dashboard;
  try {
    await ensureSelfProject(getSql());
    data = await loadDashboard(getSql());
  } catch (e) {
    console.error("load failed", e);
    // the database is down: the language from what this server knew, else the environment
    await requestLocale(null);
    return (
      <main className="login">
        <div className="login-card">
          <h1 style={{ fontSize: 20, fontWeight: 700 }}>{t("Data se nepodařilo načíst")}</h1>
          <p className="sub" style={{ marginTop: 6 }}>{t("Databáze teď neodpovídá. Zkus stránku obnovit za chvíli.")}</p>
          <a className="btn btn-p" href="" style={{ marginTop: 16 }}>{t("Obnovit")}</a>
        </div>
      </main>
    );
  }
  // The bare address opens the last opened project (cookie set by the app), or the only project; "?vyber=1" = the overview.
  if (!(await params).path?.length && !(await searchParams).vyber) {
    const live = data.projects.filter((p) => !p.project.archived);
    const last = (await cookies()).get(LAST_PROJECT_COOKIE)?.value;
    const target = live.find((p) => p.project.slug === last) ?? (live.length === 1 ? live[0] : undefined);
    if (target) redirect(`/p/${encodeURIComponent(target.project.slug)}`);
  }
  data = { ...data, pushKey: process.env.KOKPIT_VAPID_PUBLIC?.trim() || null };
  const jar = await cookies();
  // the account's appearance (migration 014); the device's cookie only while the account has no look yet
  const stored = await getAppearance(getSql());
  return <App data={data} look={stored?.look ?? DEFAULT_LOOK} stored={stored} railFolded={parseRailFolded(jar.get(RAIL_COOKIE)?.value)} />;
}
