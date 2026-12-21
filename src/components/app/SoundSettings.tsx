"use client";
/**
 * Nastavení → Zvuk zpráv (migrations 035, 036): the switch of this device and two sounds — a plain message, and what
 * waits on the owner (a question, a decision, a permission). Each built in, or the owner's own file.
 */
import { useState, useTransition, type ReactNode } from "react";
import { useBoard } from "./state";
import { playSound, useSound } from "./sound";
import { setAskToneAction, uploadSoundAction } from "@/app/actions";
import { ASK_TONES, SOUND_MAX, type AskTone, type Sound, type SoundSlot } from "@/lib/sound";
import { t, tk } from "@/lib/i18n";

const TONE_LABEL: Record<AskTone, string> = { zvonek: tk("Zvonek"), tukani: tk("Zaťukání"), pipnuti: tk("Naléhavé pípnutí") };

export function SoundSettings() {
  const { soundHash, askSound } = useBoard();
  const { on, toggle } = useSound(soundHash);
  return (
    <section className="section" aria-labelledby="zvuk-h">
      <h2 className="h2" id="zvuk-h" style={{ marginBottom: 8 }}>{t("Zvuk zpráv")}</h2>
      <label className="push-project">
        <span className="grow">
          {t("Přehrát zvuk, když přijde zpráva")}
          <span className="sub" style={{ display: "block", fontSize: 13 }}>
            {t("Z kteréhokoli projektu, když máš Kokpit otevřený — i na jiné záložce. Prohlížeč zvuk dovolí, až na stránku jednou klepneš. Platí jen pro tohle zařízení.")}
          </span>
        </span>
        <input type="checkbox" role="switch" className="switch" checked={on} onChange={toggle} aria-label={t("Přehrát zvuk, když přijde zpráva")} />
      </label>
      <Slot slot="zprava" title={t("Běžná zpráva")} sound={{ tone: "cink", hash: soundHash }} />
      <Slot slot="ceka" title={t("Když se čeká na tebe")} note={t("Otázka s tlačítky na odpověď, nové rozhodnutí nebo žádost o povolení.")} sound={askSound}>
        <Tones sound={askSound} />
      </Slot>
    </section>
  );
}

/** One of the two sounds: try it, his own file, back to the built-in one. `children` = the choice of built-in ones. */
function Slot({ slot, title, note, sound, children }: { slot: SoundSlot; title: string; note?: string; sound: Sound; children?: ReactNode }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const id = `zvuk-${slot}`;
  const upload = (file: File | null | undefined) => {
    if (file === undefined) return;
    setErr(null);
    if (file && file.size > SOUND_MAX) { setErr(t("Zvuk může mít nejvýš 1 MB.")); return; }
    start(async () => {
      let fd: FormData | null = null;
      if (file) { fd = new FormData(); fd.append("sound", file); }
      const r = await uploadSoundAction(slot, fd);
      if (r.ok) void playSound({ ...sound, hash: r.hash }, true); else setErr(r.error);
    });
  };
  return (
    <div role="group" aria-labelledby={`${id}-h`} style={{ marginTop: 14 }}>
      <h3 id={`${id}-h`} style={{ fontSize: 15, fontWeight: 600 }}>{title}</h3>
      {note && <p className="sub" style={{ fontSize: 13 }}>{note}</p>}
      {!sound.hash && children}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        <button type="button" className="btn btn-o btn-sm" onClick={() => void playSound(sound, true)}>{t("Vyzkoušet")}</button>
        <label htmlFor={id} className="btn btn-o btn-sm">{pending ? t("Ukládám…") : sound.hash ? t("Vyměnit zvuk") : t("Nahrát vlastní zvuk")}</label>
        <input id={id} type="file" accept="audio/wav,audio/mpeg,audio/ogg,.wav,.mp3,.ogg" className="sr-only" disabled={pending}
               onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
        {sound.hash && <button type="button" className="btn btn-t btn-sm" disabled={pending} onClick={() => upload(null)}>{t("Vrátit výchozí")}</button>}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

/** The built-in sounds: a tap plays one and keeps it. */
function Tones({ sound }: { sound: Sound }) {
  const [value, setValue] = useState(sound.tone);
  const [seen, setSeen] = useState(sound.tone);
  if (seen !== sound.tone) { setSeen(sound.tone); setValue(sound.tone); }
  const [, start] = useTransition();
  const [err, setErr] = useState(false);
  const pick = (tone: AskTone) => {
    const before = value;
    setValue(tone); setErr(false);
    void playSound({ tone, hash: null }, true);
    if (tone !== before) start(async () => { const r = await setAskToneAction(tone); if (!r.ok) { setValue(before); setErr(true); } });
  };
  return (
    <div style={{ marginTop: 8 }}>
      <div className="seg" role="group" aria-label={t("Který zvuk")}>
        {ASK_TONES.map((x) => <button key={x} type="button" aria-pressed={value === x} onClick={() => pick(x)}>{t(TONE_LABEL[x])}</button>)}
      </div>
      {err && <p className="err" role="alert">{t("Neuložilo se")}</p>}
    </div>
  );
}
