"use client";
/** Nastavení → Zvuk nové zprávy (migration 035): the switch of this device, a try, and the owner's own sound file. */
import { useState, useTransition } from "react";
import { useBoard } from "./state";
import { playSound, useSound } from "./sound";
import { uploadSoundAction } from "@/app/actions";
import { SOUND_MAX } from "@/lib/sound";
import { t } from "@/lib/i18n";

export function SoundSettings() {
  const { soundHash } = useBoard();
  const { on, toggle } = useSound(soundHash);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const upload = (file: File | null | undefined) => {
    if (file === undefined) return;
    setErr(null);
    if (file && file.size > SOUND_MAX) { setErr(t("Zvuk může mít nejvýš 1 MB.")); return; }
    start(async () => {
      let fd: FormData | null = null;
      if (file) { fd = new FormData(); fd.append("sound", file); }
      const r = await uploadSoundAction(fd);
      if (r.ok) void playSound(r.hash); else setErr(r.error);
    });
  };
  return (
    <section className="section" aria-labelledby="zvuk-h">
      <h2 className="h2" id="zvuk-h" style={{ marginBottom: 8 }}>{t("Zvuk nové zprávy")}</h2>
      <label className="push-project">
        <span className="grow">
          {t("Přehrát zvuk, když přijde zpráva")}
          <span className="sub" style={{ display: "block", fontSize: 13 }}>
            {t("Z kteréhokoli projektu, když máš Kokpit otevřený — i na jiné záložce. Prohlížeč zvuk dovolí, až na stránku jednou klepneš. Platí jen pro tohle zařízení.")}
          </span>
        </span>
        <input type="checkbox" role="switch" className="switch" checked={on} onChange={toggle} aria-label={t("Přehrát zvuk, když přijde zpráva")} />
      </label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        <button type="button" className="btn btn-o btn-sm" onClick={() => void playSound(soundHash)}>{t("Vyzkoušet")}</button>
        <label htmlFor="zvuk-soubor" className="btn btn-o btn-sm">{pending ? t("Ukládám…") : soundHash ? t("Vyměnit zvuk") : t("Nahrát vlastní zvuk")}</label>
        <input id="zvuk-soubor" type="file" accept="audio/wav,audio/mpeg,audio/ogg,.wav,.mp3,.ogg" className="sr-only" disabled={pending}
               onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
        {soundHash && <button type="button" className="btn btn-t btn-sm" disabled={pending} onClick={() => upload(null)}>{t("Vrátit výchozí")}</button>}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}
