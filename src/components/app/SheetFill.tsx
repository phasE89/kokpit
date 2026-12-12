"use client";
/**
 * The Tabulka look's empty numbered rows after a page's content (src/app/looks/tabulka.css clips them to the room
 * the window has), so the sheet never ends in a void. Nothing in any other look. Zprávy puts them between the
 * conversation and the field, which then stays at the bottom of the window.
 */
import { useLook } from "./look";

export function SheetFill() {
  if (useLook().look !== "tabulka") return null;
  return <div className="xl-fill" aria-hidden="true">{Array.from({ length: 48 }, (_, i) => <i key={i} />)}</div>;
}
