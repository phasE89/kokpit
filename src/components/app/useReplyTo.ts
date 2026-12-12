"use client";
import { useCallback, useEffect, useState } from "react";
import { readReply, replyKey, writeReply } from "@/lib/draft";
import { asPreview, type ReplyPreview } from "@/lib/msgreply";

export type ReplyTo = {
  /** the message the field answers (its preview), or null */
  target: ReplyPreview | null;
  /** the owner chose "Odpovědět" on a message: the quote bar shows, the field takes the focus */
  pick: (p: ReplyPreview) => void;
  /** ✕, Escape, or sent */
  clear: () => void;
  /** grows with every pick (not with a restore), so the field focuses only on the owner's action */
  picked: number;
};

/**
 * The reply target of one field, mirrored to localStorage next to its draft (`draftKey` → `replyKey`): it survives the
 * page's refresh, a remount and a reload, and is dropped after sending like the draft.
 */
export function useReplyTo(draftKey: string): ReplyTo {
  const key = replyKey(draftKey);
  const [target, setTarget] = useState<ReplyPreview | null>(null);
  const [picked, setPicked] = useState(0);
  /* eslint-disable react-hooks/set-state-in-effect -- reading localStorage is only possible after hydration */
  useEffect(() => {
    const saved = asPreview(readReply(key));
    setTarget(saved && saved.created_by ? saved : null);
  }, [key]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const pick = useCallback((p: ReplyPreview) => { setTarget(p); writeReply(key, p); setPicked((n) => n + 1); }, [key]);
  const clear = useCallback(() => { setTarget(null); writeReply(key, null); }, [key]);
  return { target, pick, clear, picked };
}
