import type { MetadataRoute } from "next";
import { ICON_BG, iconOf, iconUrl } from "@/lib/appearance";
import { getAppearance } from "@/lib/data/appearance";
import { getSql } from "@/lib/db";
import { requestLocale } from "@/lib/data/locale";
import { t } from "@/lib/i18n";

// The icons follow the account's choice (Nastavení → Vzhled → Ikona); public like the icons themselves (nothing private).
export const dynamic = "force-dynamic";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  let ap = null;
  try { ap = await getAppearance(getSql()); } catch { /* no database: the default icon */ }
  // the language of the name and description (the database may be down: what this server knew, else the environment)
  let lang: string;
  try { ({ lang } = await requestLocale(getSql())); } catch { ({ lang } = await requestLocale(null)); }
  const icon = iconOf(ap);
  return {
    name: "Kokpit",
    short_name: "Kokpit",
    description: t("Soukromý řídicí panel."),
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: ICON_BG[icon],
    theme_color: "#1b2033",
    lang,
    icons: [
      { src: iconUrl(icon, 192), sizes: "192x192", type: "image/png" },
      { src: iconUrl(icon, 512), sizes: "512x512", type: "image/png" },
      { src: iconUrl(icon, 512), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
