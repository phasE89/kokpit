import type { Metadata, Viewport } from "next";
import { cache, type ReactNode } from "react";
import { cookies, headers } from "next/headers";
import { GeistSans } from "geist/font/sans";
import "./globals.css";
import "./looks/index.css";
import { DEFAULT_LOOK, LOOK_COOKIE, SHEET_DOC, SHEET_EXT, SHEET_ICON, lookAttrs, parseLook } from "@/lib/look";
import { iconOf, iconUrl, type Appearance } from "@/lib/appearance";
import { getAppearance } from "@/lib/data/appearance";
import { getSql } from "@/lib/db";
import { RAIL_COOKIE, RAIL_FOLDED, parseRailFolded } from "@/lib/rail";
import { requestLocale } from "@/lib/data/locale";
import { t } from "@/lib/i18n";
import { Locale } from "@/components/Locale";

/** The account's appearance (null = the database cannot be read: the device copies decide). One read per request. */
const appearance = cache(async (): Promise<Appearance | null> => {
  try { return await getAppearance(getSql()); } catch { return null; }
});

export async function generateMetadata(): Promise<Metadata> {
  const ap = await appearance();
  const icon = iconOf(ap);
  // runs apart from RootLayout: set the language of this request here too
  try { await requestLocale(getSql()); } catch { await requestLocale(null); }
  return {
    ...metadata,
    description: t("Soukromý řídicí panel."),
    // the chosen app icon (Nastavení → Vzhled); the URL names the variant, so no stale cache when it changes
    icons: { icon: [{ url: iconUrl(icon, 192), type: "image/png", sizes: "192x192" }, { url: "/icon.svg", type: "image/svg+xml" }], apple: [{ url: iconUrl(icon, 180), sizes: "180x180" }] },
    // Tabulka: the tab looks like an open document (the installed app keeps its name and icon: appleWebApp, apple)
    ...(ap?.look === "tabulka" ? {
      title: `${t(SHEET_DOC)}${SHEET_EXT}`,
      icons: { icon: [{ url: SHEET_ICON, type: "image/svg+xml" }], apple: [{ url: iconUrl(icon, 180), sizes: "180x180" }] },
    } : {}),
  };
}

const metadata: Metadata = {
  title: "Kokpit",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
  appleWebApp: { capable: true, title: "Kokpit", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#1b2033" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1017" },
  ],
};

// Theme before first paint from the device copy — only while the account has none stored yet (the page uploads it).
const THEME = `try{var t=localStorage.getItem("kokpit-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // Look from the device's cookie, on <html> before first paint (no flash when Klubovna is chosen).
  // Look and theme from the account (migration 014) — they survive an update and Safari's 7-day limit on cookies
  // written by JavaScript; the device copy only until the account has a value.
  const jar = await cookies();
  const ap = await appearance();
  let sql = null;
  try { sql = getSql(); } catch { /* no database: the environment decides */ }
  const { lang, tz } = await requestLocale(sql);
  // nothing chosen yet: Klubovna (the default since 4. 12. 2026) — the device cookie can only say "klubovna" anyway
  const cookieLook = parseLook(jar.get(LOOK_COOKIE)?.value);
  const look = ap?.look ?? (cookieLook !== "klasicky" ? cookieLook : DEFAULT_LOOK);
  const theme = ap?.theme;
  const folded = parseRailFolded(jar.get(RAIL_COOKIE)?.value);
  const attrs = lookAttrs(look);
  return (
    <html lang={lang} className={GeistSans.variable} data-look={attrs.look} data-tema={attrs.tema} data-rail={folded ? RAIL_FOLDED : undefined}
          data-theme={theme === "light" || theme === "dark" ? theme : undefined} suppressHydrationWarning>
      <head>
        {!theme && <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME }} />}
      </head>
      <body><Locale lang={lang} tz={tz}>{children}</Locale></body>
    </html>
  );
}
