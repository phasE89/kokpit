import type { ReactNode } from "react";

/**
 * Small drawn flags for project areas (3 : 2). Simplified on purpose (no coats of arms beyond a hint) — they are
 * identity marks at 10–14 px, not heraldry. Unknown code → the code in a box.
 */
const W = 15;
const H = 10;

const FLAGS: Record<string, (h: number) => ReactNode> = {
  CZ: () => (<><rect width={W} height={H / 2} fill="#fff" /><rect y={H / 2} width={W} height={H / 2} fill="#D7141A" /><path d={`M0 0 L${W / 2} ${H / 2} L0 ${H}Z`} fill="#11457E" /></>),
  SK: () => (<><rect width={W} height={H / 3} fill="#fff" /><rect y={H / 3} width={W} height={H / 3} fill="#0B4EA2" /><rect y={(2 * H) / 3} width={W} height={H / 3} fill="#EE1C25" /><path d="M3.3 2.6h3.4v3.3c0 1.2-.8 2-1.7 2.4-.9-.4-1.7-1.2-1.7-2.4Z" fill="#EE1C25" stroke="#fff" strokeWidth=".5" /></>),
  AT: () => (<><rect width={W} height={H} fill="#ED2939" /><rect y={H / 3} width={W} height={H / 3} fill="#fff" /></>),
  PL: () => (<><rect width={W} height={H / 2} fill="#fff" /><rect y={H / 2} width={W} height={H / 2} fill="#DC143C" /></>),
  DE: () => (<><rect width={W} height={H / 3} fill="#000" /><rect y={H / 3} width={W} height={H / 3} fill="#DD0000" /><rect y={(2 * H) / 3} width={W} height={H / 3} fill="#FFCE00" /></>),
  HU: () => (<><rect width={W} height={H / 3} fill="#CE2939" /><rect y={H / 3} width={W} height={H / 3} fill="#fff" /><rect y={(2 * H) / 3} width={W} height={H / 3} fill="#477050" /></>),
  CH: () => (<><rect width={W} height={H} fill="#DA291C" /><path d="M6.5 2.5h2v2h2v2h-2v2h-2v-2h-2v-2h2Z" fill="#fff" /></>),
  FR: () => (<><rect width={W / 3} height={H} fill="#0055A4" /><rect x={W / 3} width={W / 3} height={H} fill="#fff" /><rect x={(2 * W) / 3} width={W / 3} height={H} fill="#EF4135" /></>),
  IT: () => (<><rect width={W / 3} height={H} fill="#009246" /><rect x={W / 3} width={W / 3} height={H} fill="#fff" /><rect x={(2 * W) / 3} width={W / 3} height={H} fill="#CE2B37" /></>),
  NL: () => (<><rect width={W} height={H / 3} fill="#AE1C28" /><rect y={H / 3} width={W} height={H / 3} fill="#fff" /><rect y={(2 * H) / 3} width={W} height={H / 3} fill="#21468B" /></>),
  UA: () => (<><rect width={W} height={H / 2} fill="#0057B7" /><rect y={H / 2} width={W} height={H / 2} fill="#FFD700" /></>),
};

export function Flag({ code, height = 11, label }: { code: string | null | undefined; height?: number; label?: string }) {
  const f = code ? FLAGS[code.toUpperCase()] : undefined;
  if (!f) return code ? <span className="areacode" aria-hidden={label ? undefined : true}>{code}</span> : null;
  return (
    <svg className="flag" width={(height * W) / H} height={height} viewBox={`0 0 ${W} ${H}`} role={label ? "img" : undefined}
         aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      {f(H)}
    </svg>
  );
}

export function AreaMark({ area, flag, label }: { area: string; flag: string | null; label?: string }) {
  return flag ? <Flag code={flag} label={label} /> : <span className="areacode" title={label}>{area}</span>;
}
