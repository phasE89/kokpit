import type { ReactNode } from "react";
import { requireMartin } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

/**
 * The session is checked here, before the loading boundary streams anything — an invalid session (old epoch after
 * "odhlásit všude") gets a real redirect, not a 200 shell. The page checks again.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  await requireMartin();
  return children;
}
