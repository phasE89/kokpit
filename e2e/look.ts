/** The looks the scenarios know (src/lib/look.ts): scenes keep Klubovna's markup, so its checks hold for them too. */
export const SCENES = ["stul"] as const;
/** The run's look (E2E_LOOK) draws the desk — Klubovna or one of its scenes. */
export const DESK_RUN = ["klubovna", ...SCENES].includes(process.env.E2E_LOOK ?? "");
/** Looks on the Klasický markup with a frame of their own (src/components/app/Sheet.tsx): e2e/tabulka.spec.ts. */
export const SHEETS = ["tabulka"] as const;
