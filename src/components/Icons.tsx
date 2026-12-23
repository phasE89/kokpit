/** One icon set, drawn for Kokpit: 24 × 24, 1.8 stroke, round caps. Decorative unless given a label. */
import { useId, type SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {children}
    </svg>
  );
}

/**
 * Kokpit's mark: a cockpit instrument (brass bezel, dark dial, cream ticks, orange zone and needle).
 * Up to 29 px the simplified drawing (bezel, a lighter dial so it stays visible on the dark rail, needle) in flat
 * colours; from 30 px the full drawing, whose gradients get ids from `useId()` so several logos on a page never share one.
 */
export function Logo({ size = 26 }: { size?: number }) {
  return size >= 30 ? <LogoFull size={size} /> : <LogoSmall size={size} />;
}

const H_TICKS = "M20.54 43.46L16.87 47.13M14.15 35.55L11.01 36.17M17.03 25.8L12.23 23.81M21.89 16.87L20.11 14.21M32 15.8L32 10.6M42.11 16.87L43.89 14.21M46.97 25.8L51.77 23.81";

function LogoSmall({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false" className="logo">
      <circle cx="32" cy="32" r="30.5" fill="#dcaa52" />
      <circle cx="32" cy="32" r="25.4" fill="#9a6b26" />
      <circle cx="32" cy="32" r="23.6" fill="#2a3a58" />
      <path d="M44.93 15.45L34.84 34.22L28.92 35.94L29.16 29.78Z" fill="#f28a26" />
      <circle cx="32" cy="32" r="4.6" fill="#f28a26" />
    </svg>
  );
}

function LogoFull({ size }: { size: number }) {
  const id = `lg${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false" className="logo">
      <defs>
        <linearGradient id={`${id}b`} x1=".15" y1=".05" x2=".85" y2=".95"><stop offset="0" stopColor="#f6dc93" /><stop offset=".45" stopColor="#d3a24a" /><stop offset="1" stopColor="#7c5419" /></linearGradient>
        <linearGradient id={`${id}i`} x1=".85" y1=".95" x2=".15" y2=".05"><stop offset="0" stopColor="#f0cf80" /><stop offset=".5" stopColor="#b8853a" /><stop offset="1" stopColor="#6e4a15" /></linearGradient>
        <radialGradient id={`${id}f`} cx=".4" cy=".35" r=".75"><stop offset="0" stopColor="#22304a" /><stop offset="1" stopColor="#0c1220" /></radialGradient>
      </defs>
      <circle cx="32" cy="32" r="30.5" fill={`url(#${id}b)`} />
      <circle cx="32" cy="32" r="26.6" fill={`url(#${id}i)`} />
      <circle cx="32" cy="32" r="24.6" fill={`url(#${id}f)`} />
      <path d={H_TICKS} stroke="#f4ead3" strokeWidth="1.9" fill="none" />
      <path d="M51.24 29.53A19.4 19.4 0 0 1 45.72 45.72" stroke="#f28a26" strokeWidth="4" fill="none" />
      <path d="M45.24 15.06L33.73 33.35L28.31 36.73L30.27 30.65Z" fill="#f28a26" />
      <circle cx="32" cy="32" r="3.6" fill={`url(#${id}b)`} />
      <circle cx="32" cy="32" r="1.3" fill="#0c1220" />
    </svg>
  );
}

export const IconChevron = (p: P) => <Svg {...p}><path d="m6 9 6 6 6-6" /></Svg>;
/** Three lines: opens the left panel on a phone (it slides in from the left, so no arrow pointing down). */
export const IconMenu = (p: P) => <Svg {...p}><path d="M4 7h16M4 12h16M4 17h16" /></Svg>;
export const IconRight = (p: P) => <Svg {...p}><path d="m9 6 6 6-6 6" /></Svg>;
export const IconOverview = (p: P) => <Svg {...p}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></Svg>;
export const IconNow = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Svg>;
export const IconTodo = (p: P) => <Svg {...p}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8.5 12 2.5 2.5 4.5-5" /></Svg>;
export const IconPlan = (p: P) => <Svg {...p}><path d="M4 6.5 9 4l6 2.5L20 4v13.5L15 20l-6-2.5L4 20Z" /><path d="M9 4v13.5M15 6.5V20" /></Svg>;
export const IconChart = (p: P) => <Svg {...p}><path d="M4 4v16h16" /><path d="m7.5 14.5 3.5-4 3 2.5 4.5-6" /></Svg>;
export const IconCalendar = (p: P) => <Svg {...p}><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></Svg>;
export const IconPulse = (p: P) => <Svg {...p}><path d="M3 12h4l2.5-6 5 12L17 12h4" /></Svg>;
export const IconLog = (p: P) => <Svg {...p}><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="0.6" fill="currentColor" /><circle cx="4" cy="12" r="0.6" fill="currentColor" /><circle cx="4" cy="18" r="0.6" fill="currentColor" /></Svg>;
export const IconMore = (p: P) => <Svg {...p}><circle cx="5.5" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="18.5" cy="12" r="1" fill="currentColor" /></Svg>;
export const IconPlus = (p: P) => <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>;
/** A cog with eight teeth: without its name beside it the old ring of rays read as "brightness" (the owner 22. 12. 2026). */
export const IconSettings = (p: P) => <Svg {...p}><path d="M9.90 5.22L10.41 2.74L13.59 2.74L14.10 5.22L15.31 5.72L17.43 4.32L19.68 6.57L18.28 8.69L18.78 9.90L21.26 10.41L21.26 13.59L18.78 14.10L18.28 15.31L19.68 17.43L17.43 19.68L15.31 18.28L14.10 18.78L13.59 21.26L10.41 21.26L9.90 18.78L8.69 18.28L6.57 19.68L4.32 17.43L5.72 15.31L5.22 14.10L2.74 13.59L2.74 10.41L5.22 9.90L5.72 8.69L4.32 6.57L6.57 4.32L8.69 5.72Z" strokeLinejoin="round" /><circle cx="12" cy="12" r="3" /></Svg>;
export const IconSun = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></Svg>;
export const IconMoon = (p: P) => <Svg {...p}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" /></Svg>;
export const IconAuto = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v17" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none" /></Svg>;
export const IconLogout = (p: P) => <Svg {...p}><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /><path d="m10 16-4-4 4-4M6 12h10" /></Svg>;
export const IconExternal = (p: P) => <Svg {...p}><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" /></Svg>;
export const IconRefresh = (p: P) => <Svg {...p}><path d="M20 11a8 8 0 0 0-14.5-4.5L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16" /><path d="M20 20v-4h-4" /></Svg>;
export const IconClose = (p: P) => <Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>;
export const IconCopy = (p: P) => <Svg {...p}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></Svg>;
export const IconArrowUp = (p: P) => <Svg {...p}><path d="M12 19V5M6 11l6-6 6 6" /></Svg>;
export const IconArrowDown = (p: P) => <Svg {...p}><path d="M12 5v14M6 13l6 6 6-6" /></Svg>;
export const IconUndo = (p: P) => <Svg {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></Svg>;

// kinds of items
export const IconDecision = (p: P) => <Svg {...p}><path d="M12 3.2 20.8 12 12 20.8 3.2 12Z" /><path d="M10 10a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.4" /><circle cx="12" cy="15.6" r="0.4" fill="currentColor" /></Svg>;
export const IconStep = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="m10.5 8.5 3.5 3.5-3.5 3.5" /></Svg>;
/** Reply to one message (Zprávy): an arrow back with a tail, like Messenger's. */
/** A question that waits for an answer (Zprávy: the tag of an open question and the pill that leads to it). */
export const IconAsk = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 1.8" /><path d="M12 16.8h.01" /></Svg>;
export const IconReplyTo = (p: P) => <Svg {...p}><path d="M10 7.5 5 12l5 4.5" /><path d="M5 12h8.5a5.5 5.5 0 0 1 5.5 5.5V19" /></Svg>;
export const IconReply = (p: P) => <Svg {...p}><path d="M4 5.5h16v10H9l-5 4Z" /><path d="M8 9.5h8M8 12.5h5" /></Svg>;
export const IconTile = (p: P) => <Svg {...p}><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><path d="M7 15l3-3.5 2.5 2 4.5-5" /></Svg>;
export const IconDone = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.5 2.5 4.5-5" /></Svg>;
export const IconStore = (p: P) => <Svg {...p}><path d="M4 9.5 5.5 4h13L20 9.5" /><path d="M4 9.5h16v1a3 3 0 0 1-5.3 1.9A3 3 0 0 1 12 13.5a3 3 0 0 1-2.7-1.1A3 3 0 0 1 4 10.5Z" /><path d="M5.5 13v7h13v-7" /></Svg>;
export const IconMail = (p: P) => <Svg {...p}><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></Svg>;
export const IconLink = (p: P) => <Svg {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5" /></Svg>;
export const IconTrash = (p: P) => <Svg {...p}><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" /></Svg>;
export const IconEdit = (p: P) => <Svg {...p}><path d="M15.5 4.5l4 4L9 19H5v-4Z" /></Svg>;
export const IconImage = (p: P) => <Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="9.5" r="1.6" /><path d="m4 17 5-5 4 4 2.5-2.5L20 18" /></Svg>;
export const IconWrench = (p: P) => <Svg {...p}><path d="M14.7 6.3a4 4 0 0 0-5.2 5.2L4 17v3h3l5.5-5.5a4 4 0 0 0 5.2-5.2l-2.6 2.6-2.3-.6-.6-2.3Z" /></Svg>;
export const IconChat = (p: P) => <Svg {...p}><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5Z" /></Svg>;
export const IconPlay = (p: P) => <Svg {...p}><path d="M7 4.5v15l12-7.5-12-7.5Z" fill="currentColor" stroke="none" /></Svg>;
export const IconIdea = (p: P) => <Svg {...p}><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z" /></Svg>;
export const IconTicket = (p: P) => <Svg {...p}><path d="M3.5 8A1.5 1.5 0 0 1 5 6.5h14A1.5 1.5 0 0 1 20.5 8v2.2a1.8 1.8 0 0 0 0 3.6V16a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 16v-2.2a1.8 1.8 0 0 0 0-3.6Z" /><path d="M9 10h6M9 14h4" /></Svg>;
/** A post for a social network (the Příspěvky tab): a megaphone. */
export const IconMegaphone = (p: P) => <Svg {...p}><path d="M3.5 10v4a1 1 0 0 0 1 1h2.5l8.5 4.5v-15L7 9H4.5a1 1 0 0 0-1 1Z" /><path d="M7.5 15l1.2 4.5h2.6" /><path d="M19 9.5a3.5 3.5 0 0 1 0 5" /></Svg>;
/** The sound of a new message on / off (the loudspeaker button). */
export const IconMic = (p: P) => <Svg {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" /><path d="M12 18v3" /></Svg>;
export const IconSound = (p: P) => <Svg {...p}><path d="M4 9.5v5h3.2L12 18.5v-13L7.2 9.5Z" /><path d="M15.2 9a4.2 4.2 0 0 1 0 6" /><path d="M17.8 6.4a8 8 0 0 1 0 11.2" /></Svg>;
export const IconSoundOff = (p: P) => <Svg {...p}><path d="M4 9.5v5h3.2L12 18.5v-13L7.2 9.5Z" /><path d="m15.5 9.5 5 5M20.5 9.5l-5 5" /></Svg>;
export const IconSidebar = (p: P) => <Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M9.5 4.5v15" /></Svg>;
export const IconFlagPlan = (p: P) => <Svg {...p}><path d="M5.5 21V4" /><path d="M5.5 4.5h11l-2 4 2 4h-11" /></Svg>;
/** A project in its first setup (migration 026): an hourglass in place of its mark, sand in the lower bulb. */
export const IconHourglass = (p: P) => <Svg {...p}><path d="M6.5 3.5h11M6.5 20.5h11" /><path d="M8 3.5V6a4.5 4.5 0 0 0 1.5 3.4L12 12l2.5-2.6A4.5 4.5 0 0 0 16 6V3.5" /><path d="M8 20.5V18a4.5 4.5 0 0 1 1.5-3.4L12 12l2.5 2.6A4.5 4.5 0 0 1 16 18v2.5" /><path d="M9.6 20.2h4.8L12 17.4Z" fill="currentColor" strokeWidth={1.2} /></Svg>;
