/**
 * Plays the sound of a new message (src/lib/sound.ts): the owner's own file, or a short built-in chime. Web Audio, so
 * that one tap or key anywhere on the page is enough for the browser to allow every later sound, also while the tab is
 * in the background. Until then (a page just opened and not touched) the browser may keep it silent — nothing to do.
 */
import { useSyncExternalStore } from "react";
import { soundDue, soundOn } from "@/lib/sound";

const CHOICE = "kokpit-sound";
const PLAYED = "kokpit-sound-played";
let ctx: AudioContext | null = null;
let file: { hash: string; buf: Promise<AudioBuffer | null> } | null = null;
let newest: string | null = null;

const audio = (): AudioContext | null => {
  try { return (ctx ??= new AudioContext()); } catch { return null; }
};

function load(c: AudioContext, hash: string): Promise<AudioBuffer | null> {
  if (file?.hash !== hash) {
    const buf = fetch(`/media/zvuk?v=${hash}`, { credentials: "same-origin" })
      .then(async (r) => (r.ok ? await c.decodeAudioData(await r.arrayBuffer()) : null))
      .catch(() => null);
    file = { hash, buf };
    void buf.then((b) => { if (!b && file?.buf === buf) file = null; }); // the next message tries again
  }
  return file!.buf;
}

/** Two soft notes. */
function chime(c: AudioContext) {
  for (const [f, at] of [[660, 0], [880, 0.14]] as const) {
    const o = c.createOscillator();
    const g = c.createGain();
    const t0 = c.currentTime + at;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + 0.5);
  }
}

export async function playSound(hash: string | null): Promise<void> {
  const c = audio();
  if (!c) return;
  const buf = hash ? await load(c, hash) : null;
  // a page nobody has touched yet: resume() stays pending until a tap — the sound must not come then, long after
  if (c.state !== "running") await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1000))]);
  if (c.state !== "running") return;
  if (!buf) { chime(c); return; }
  const s = c.createBufferSource();
  s.buffer = buf;
  s.connect(c.destination);
  s.start();
}

const choice = (): string | null => { try { return localStorage.getItem(CHOICE); } catch { return null; } };
const watchers = new Set<() => void>();
const subscribe = (fn: () => void) => {
  watchers.add(fn);
  window.addEventListener("storage", fn); // switched in another tab
  return () => { watchers.delete(fn); window.removeEventListener("storage", fn); };
};
/** Is the sound on at this device (each device its own), and its switch; switching on plays it. */
export function useSound(hash: string | null): { on: boolean; toggle: () => void } {
  const on = useSyncExternalStore(subscribe, () => soundOn(choice(), hash), () => soundOn(null, hash));
  const toggle = () => {
    try { localStorage.setItem(CHOICE, on ? "off" : "on"); } catch { return; }
    for (const fn of watchers) fn();
    if (!on) void playSound(hash);
  };
  return { on, toggle };
}

/** The first tap or key allows the sounds that come later; returns the clean-up. */
export function unlockSound(hash: string | null): () => void {
  const on = () => { if (!soundOn(choice(), hash)) return; off(); const c = audio(); if (c) { void c.resume().catch(() => {}); if (hash) void load(c, hash); } };
  const off = () => { window.removeEventListener("pointerup", on); window.removeEventListener("keydown", on); };
  window.addEventListener("pointerup", on);
  window.addEventListener("keydown", on);
  return off;
}

/** A poll brought the time of the newest message of an agent: plays when it is a new one and this device sounds. */
export function heardNewest(at: string, hash: string | null): void {
  const before = newest;
  if (before === null || at > before) newest = at;
  let played: string | null = null;
  try { played = localStorage.getItem(PLAYED); } catch { /* storage blocked: every tab plays */ }
  if (!soundOn(choice(), hash) || !soundDue(before, at, played)) return;
  try { localStorage.setItem(PLAYED, at); } catch { /* as above */ }
  void playSound(hash);
}
