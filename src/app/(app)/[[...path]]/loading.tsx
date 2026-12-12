import { getSql } from "@/lib/db";
import { requestLocale } from "@/lib/data/locale";
import { t } from "@/lib/i18n";

export default async function Loading() {
  try { await requestLocale(getSql()); } catch { await requestLocale(null); }
  return (
    <div className="app">
      <aside className="rail" aria-hidden />
      <main className="main">
        <div className="wrap" style={{ paddingTop: 34 }} aria-busy="true" aria-label={t("Načítám")}>
          <div className="skeleton" style={{ height: 30, width: "55%", maxWidth: 420 }} />
          <div style={{ display: "grid", gap: 6, marginTop: 20 }}>
            {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 64 }} />)}
          </div>
        </div>
      </main>
    </div>
  );
}
