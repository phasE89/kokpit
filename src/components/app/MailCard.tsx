"use client";
/**
 * A proposed e-mail drawn like an e-mail (zakladatel 4. 12. 2026: "aby to vypadalo trochu jako mail, s příjemcem,
 * předmětem"): Od / Komu / Předmět, the text below as in a mail client, a long text folded under "celé znění".
 * Plain text only — never HTML.
 */
import { useState } from "react";
import type { Mail } from "@/lib/model";
import { num } from "@/lib/text";
import { t } from "@/lib/i18n";

const FOLD = 900; // characters shown before "celé znění"

export function MailCard({ mail, className = "" }: { mail: Mail; className?: string }) {
  const [open, setOpen] = useState(false);
  const long = mail.text.length > FOLD;
  const shown = long && !open ? `${mail.text.slice(0, FOLD).replace(/\s+\S*$/, "")}…` : mail.text;
  return (
    <figure className={`mailcard ${className}`} aria-label={t("E-mail: {subject}", { subject: mail.predmet })}>
      <dl className="mail-head">
        {mail.od && <div><dt>{t("Od")}</dt><dd>{mail.od}</dd></div>}
        <div><dt>{t("Komu")}</dt><dd>{mail.komu}{mail.pocet ? <span className="mail-n"> · {t("{n} příjemců", { n: num(mail.pocet, 0) })}</span> : null}</dd></div>
        <div className="mail-subj"><dt>{t("Předmět")}</dt><dd>{mail.predmet}</dd></div>
      </dl>
      <div className="mail-body">{shown}</div>
      {long && <button type="button" className="btn btn-t btn-sm mail-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? t("Sbalit") : t("Celé znění")}</button>}
    </figure>
  );
}
