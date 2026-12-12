"use client";
/**
 * The language and time zone for everything under it (lib/i18n.ts, lib/time.ts): set before the children render, on
 * the server's render of the page and in the browser alike. A change of language reloads the page.
 */
import type { ReactNode } from "react";
import { setLang, type Lang } from "@/lib/i18n";
import { setTz } from "@/lib/time";

export function Locale({ lang, tz, children }: { lang: Lang; tz: string; children: ReactNode }) {
  setLang(lang);
  setTz(tz);
  return children;
}
