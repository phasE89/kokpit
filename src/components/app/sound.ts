/**
 * Plays the sound of a new message (src/lib/sound.ts): the owner's own file, or a short built-in chime. Web Audio, so
 * that one tap or key anywhere on the page is enough for the browser to allow every later sound, also while the tab is
 * in the background. Until then (a page just opened and not touched) the browser may keep it silent — nothing to do.
 */
import { useSyncExternalStore } from "react";
import { SOUND_STALE_MS, soundDue, soundOn, soundTurn, type Sound } from "@/lib/sound";

const CHOICE = "kokpit-sound";
const PLAYED = "kokpit-sound-played";
let ctx: AudioContext | null = null;
const files = new Map<string, Promise<AudioBuffer | null>>();

const audio = (): AudioContext | null => {
  try { return (ctx ??= new AudioContext()); } catch { return null; }
};

function load(c: AudioContext, hash: string): Promise<AudioBuffer | null> {
  let buf = files.get(hash);
  if (!buf) {
    buf = fetch(`/media/zvuk?v=${hash}`, { credentials: "same-origin" })
      .then(async (r) => (r.ok ? await c.decodeAudioData(await r.arrayBuffer()) : null))
      .catch(() => null);
    files.set(hash, buf);
    void buf.then((b) => { if (!b) files.delete(hash); }); // the next message tries again
  }
  return buf;
}

type Note = { f: number; at: number; len: number; gain: number; type?: OscillatorType; to?: number };
/** One note: a fast attack, then it dies away; `to` = the pitch it falls to. */
function note(c: AudioContext, { f, at, len, gain, type = "sine", to }: Note) {
  const o = c.createOscillator();
  const g = c.createGain();
  const t0 = c.currentTime + at;
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + len);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.02, len / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
  o.connect(g).connect(c.destination);
  o.start(t0);
  o.stop(t0 + len + 0.05);
}
const play = (notes: Note[]) => (c: AudioContext) => { for (const n of notes) note(c, n); };
/** A struck bell: the tone and two quieter, shorter ones above it. */
const bell = (f: number, at: number): Note[] => [
  { f, at, len: 1.3, gain: 0.32 }, { f: f * 2, at, len: 0.8, gain: 0.12 }, { f: f * 3.01, at, len: 0.4, gain: 0.06 },
];
/** A knuckle on wood: a short falling thud with a click on top. */
const knock = (at: number): Note[] => [{ f: 420, to: 160, at, len: 0.12, gain: 0.7 }, { f: 1500, to: 700, at, len: 0.04, gain: 0.2, type: "triangle" }];

const TONES: Record<Sound["tone"], (c: AudioContext) => void> = {
  cink: play([{ f: 660, at: 0, len: 0.45, gain: 0.25 }, { f: 880, at: 0.14, len: 0.45, gain: 0.25 }]), // two soft notes
  zvonek: play([...bell(659, 0), ...bell(523, 0.45)]),                                                  // ding-dong
  tukani: play([...knock(0), ...knock(0.17), ...knock(0.6), ...knock(0.77)]),
  pipnuti: play([0, 0.5].flatMap((at) => [880, 1109, 1319].map((f, i) => ({ f, at: at + i * 0.1, len: 0.14, gain: 0.22, type: "triangle" as const })))),
};

/**
 * After a sound, the next one waits this long at least — and to the end of the sound plus a second: two messages that
 * came together gave two sounds over each other, the second cutting into the first (owner 21. 12. 2026). Shared by the
 * tabs of the browser (`QUIET_KEY`), so two open tabs do not sound one after the other either.
 */
export const SOUND_GAP_MS = 4_000;
const QUIET_KEY = "kokpit-sound-quiet";
let quietUntil = 0;
const quietTill = (): number => {
  let other = 0;
  try { other = Number(localStorage.getItem(QUIET_KEY)) || 0; } catch { /* storage blocked: this tab only */ }
  return Math.max(quietUntil, other);
};
const hush = (until: number) => {
  quietUntil = until;
  try { localStorage.setItem(QUIET_KEY, String(until)); } catch { /* as above */ }
};

/** The sound this page asked last while it is quiet: its priority, and its source once it plays (to stop it). */
let active: { id: number; prio: number; src: AudioBufferSourceNode | null } | null = null;
let seq = 0;

/**
 * Plays a sound; `always` = the switch's sample, which comes even right after another. `prio` 2 = something waits on
 * him ("more work"), which wins over a message (1): see `soundTurn`.
 */
export async function playSound({ hash, tone }: Sound, always = false, prio = 1): Promise<void> {
  const asked = Date.now();
  if (!always) {
    const turn = soundTurn(asked, quietTill(), active && asked < quietUntil ? active.prio : null, prio);
    if (turn === "skip") return;
    if (turn === "preempt" && active?.src) { try { active.src.stop(); } catch { /* already ended */ } }
  }
  const c = audio();
  if (!c) return;
  const id = ++seq;
  if (!always) active = { id, prio, src: null };
  const mine = () => always || active?.id === id;
  // taken at once, before the file loads: a second sound asked meanwhile is already quiet
  if (!always) hush(Date.now() + SOUND_GAP_MS);
  const buf = hash ? await load(c, hash) : null;
  // a page nobody has touched yet: resume() stays pending until a tap — the sound must not come then, long after
  const waitFrom = Date.now();
  if (c.state !== "running") await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1000))]);
  if (c.state !== "running" || !mine()) return;
  // the wait spanned a sleep (phone app in the background): old news, and it would come together with the next one
  if (!always && Date.now() - waitFrom > SOUND_STALE_MS) return;
  if (!buf) { TONES[tone](c); return; }
  if (!always) hush(Date.now() + Math.max(SOUND_GAP_MS, buf.duration * 1000 + 1000));
  const s = c.createBufferSource();
  s.buffer = buf;
  s.connect(c.destination);
  if (!always && active?.id === id) active.src = s;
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
    if (!on) void playSound({ tone: "cink", hash }, true);
  };
  return { on, toggle };
}

/** The first tap or key allows the sounds that come later; returns the clean-up. */
export function unlockSound(hash: string | null, askHash: string | null): () => void {
  const on = () => { if (!soundOn(choice(), hash)) return; off(); const c = audio(); if (c) { void c.resume().catch(() => {}); for (const h of [hash, askHash]) if (h) void load(c, h); } };
  const off = () => { window.removeEventListener("pointerup", on); window.removeEventListener("keydown", on); };
  window.addEventListener("pointerup", on);
  window.addEventListener("keydown", on);
  return off;
}

/** The newest time this page knew, for each thing that sounds. */
const known: Record<string, string> = {};
/** Is `at` news of its kind — for this page, for this browser (another tab may have played it), with the sound on? */
function news(kind: "msg" | "ask" | "permit", at: string, hash: string | null): boolean {
  const before = known[kind] ?? null;
  if (before === null || at > before) known[kind] = at;
  const key = kind === "msg" ? PLAYED : `${PLAYED}-${kind}`;
  let played: string | null = null;
  try { played = localStorage.getItem(key); } catch { /* storage blocked: every tab plays */ }
  if (!soundOn(choice(), hash) || !soundDue(before, at, played)) return false;
  try { localStorage.setItem(key, at); } catch { /* as above */ }
  return true;
}

/** A poll brought the times of the newest message and of the newest thing that waits on him: one sound, the latter's first. */
export function heardNewest(msg: string, ask: string, hash: string | null, askSound: Sound): void {
  const m = news("msg", msg, hash);
  if (news("ask", ask, hash)) void playSound(askSound, false, 2);
  else if (m) void playSound({ tone: "cink", hash });
}

/** The permission prompts that wait now (their times): a new one sounds as something that waits on him. */
export function heardPermits(times: string[], hash: string | null, askSound: Sound): void {
  if (news("permit", times.reduce((a, b) => (b > a ? b : a), ""), hash)) void playSound(askSound, false, 2);
}
