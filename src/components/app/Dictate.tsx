"use client";
/**
 * The microphone beside a message field (src/lib/dictate.ts): a tap starts listening, what is said is written into
 * the field as it comes (after what was there), a second tap or sending stops it. Built for the iPhone's recognizer
 * first (22. 12. 2026: the app froze there): the text is rebuilt from the whole result list on every event
 * (`spokenOf`), written at most every 150 ms, the keyboard is put away on a phone, and stopping never waits for the
 * recognizer. Where the browser cannot dictate the button only says what to use instead.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IconMic } from "../Icons";
import { DICTATE_LANG, canDictate, dictateError, joinDictated, spokenOf } from "@/lib/dictate";
import { getLang, t } from "@/lib/i18n";

type Result = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
const ctor = (): (new () => Recognition) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
const none = () => () => {};

/**
 * `on`: listening; `toggle`; `stop` (before sending); `error`: a sentence for under the field; `ok`: this browser dictates.
 * Where it does not (Opera, no interface) the button stays and a tap shows `note` — what to use instead (the owner
 * 22. 12. 2026, in Opera: "kde je ten mikrofon" — a hidden button only confuses).
 */
export function useDictate(get: () => string, set: (v: string) => void, max: number) {
  const ok = useSyncExternalStore(none, () => canDictate(!!ctor(), navigator.userAgent), () => false);
  const [on, setOn] = useState(false);
  const ready = useSyncExternalStore(none, () => true, () => false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState(false);
  // the sentence leaves by itself: after 6 s, on a key or a tap elsewhere (the owner: "co s tímhle" — it stayed under the field)
  useEffect(() => {
    if (!note) return;
    const off = () => setNote(false);
    const id = setTimeout(off, 6000);
    // a tap on the microphone itself is its own toggle
    const tap = (e: Event) => { if (!(e.target as Element | null)?.closest?.(".msg-mic-btn")) off(); };
    document.addEventListener("pointerdown", tap);
    document.addEventListener("keydown", off);
    return () => { clearTimeout(id); document.removeEventListener("pointerdown", tap); document.removeEventListener("keydown", off); };
  }, [note]);
  const rec = useRef<Recognition | null>(null);
  const io = useRef({ get, set });
  useEffect(() => { io.current = { get, set }; });
  // what waits to be written into the field (at most every 150 ms: the iPhone sends results many times a second)
  const pending = useRef<{ text: string; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const flush = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    if (p.timer) clearTimeout(p.timer);
    pending.current = null;
    io.current.set(p.text);
  }, []);
  /** Ends the listening at once for the owner; the recognizer gets 800 ms to end by itself, then it is cut off
   *  (on the iPhone `stop()` sometimes never answers and the microphone stayed on). */
  const stop = useCallback(() => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    flush();
    setOn(false);
    r.onresult = null; r.onerror = null; r.onend = null;
    try { r.stop(); } catch { /* not running */ }
    setTimeout(() => { try { r.abort(); } catch { /* ended */ } }, 800);
  }, [flush]);
  useEffect(() => () => { const r = rec.current; rec.current = null; if (r) { r.onresult = null; r.onerror = null; r.onend = null; try { r.abort(); } catch { /* ended */ } } }, []);
  // the app goes to the background: no listening behind the owner's back, no stuck microphone
  useEffect(() => {
    if (!on) return;
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", stop);
    return () => { document.removeEventListener("visibilitychange", hide); window.removeEventListener("pagehide", stop); };
  }, [on, stop]);
  const toggle = useCallback(() => {
    if (rec.current) { stop(); return; }
    const C = ctor();
    if (!C || !canDictate(true, navigator.userAgent)) { setNote((v) => !v); return; }
    const r = new C();
    r.lang = DICTATE_LANG[getLang()];
    r.continuous = true;
    r.interimResults = true;
    // what stood in the field when he began: every event writes "that + all said so far", never adds to it
    const base = io.current.get();
    // a phone: the keyboard goes away first — typing and listening at once fight over the sound there
    if (matchMedia("(pointer: coarse)").matches) (document.activeElement as HTMLElement | null)?.blur?.();
    r.onresult = (e) => {
      if (rec.current !== r) return;
      const said: string[] = [];
      for (let i = 0; i < e.results.length; i++) said.push(e.results[i][0].transcript);
      const text = joinDictated(base, spokenOf(said), max);
      if (pending.current) { pending.current.text = text; return; }
      pending.current = { text, timer: setTimeout(flush, 150) };
    };
    r.onerror = (e) => { const m = dictateError(e.error); if (m) setError(t(m)); };
    r.onend = () => { if (rec.current !== r) return; rec.current = null; flush(); setOn(false); };
    setError(null);
    try { r.start(); rec.current = r; setOn(true); } catch { setError(t("Diktování se nepovedlo. Zkus to znovu.")); }
  }, [max, stop, flush]);
  return { ok, ready, on, toggle, stop, error, note: note ? t("Tenhle prohlížeč diktovat neumí. Klikni do pole a použij diktování systému (Windows: Win + H), nebo otevři Kokpit v Chrome či Edge.") : null };
}

export function DictateButton({ d }: { d: ReturnType<typeof useDictate> }) {
  if (!d.ready) return null;
  const label = d.on ? t("Zastavit diktování") : t("Diktovat");
  return (
    <button type="button" className={`btn btn-o msg-mic-btn${d.on ? " on" : ""}${d.ok ? "" : " off"}`} aria-pressed={d.on} aria-label={label} title={label} onClick={d.toggle}>
      <IconMic size={18} />
    </button>
  );
}
