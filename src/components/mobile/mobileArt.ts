/**
 * Static decorative SVG markup for the Android shell, ported from the locked mock
 * (handoff 2026-11-27, mockups/dark/mobile/mobile.html). No user data is interpolated.
 */
import type { PathSectionKey } from "../../config/pathHome";

/** Card emblem (`.ch-orn`, 240×240) per stacked home card. */
export const MOBILE_CARD_EMBLEM_MARKUP: Readonly<Record<PathSectionKey, string>> = {
  design: `<circle cx="120" cy="120" r="110" stroke="currentColor" stroke-width=".5" opacity=".3"/>
<circle cx="120" cy="120" r="104" stroke="currentColor" stroke-width=".7" opacity=".45"/>
<circle cx="120" cy="120" r="88" stroke="currentColor" stroke-width=".7" stroke-dasharray="2 5" opacity=".55"/>
<circle cx="120" cy="120" r="70" stroke="currentColor" stroke-width="1.15" opacity=".85"/>
<circle cx="120" cy="120" r="54" stroke="currentColor" stroke-width=".7" opacity=".45"/>
<circle cx="120" cy="120" r="20" stroke="currentColor" stroke-width=".6" opacity=".4"/>
<line x1="120" y1="10" x2="120" y2="230" stroke="currentColor" stroke-width=".55" opacity=".32"/>
<line x1="10" y1="120" x2="230" y2="120" stroke="currentColor" stroke-width=".55" opacity=".32"/>
<path d="M120 86 L148 120 L120 154 L92 120 Z" stroke="currentColor" stroke-width="1.2"/>
<path d="M120 70 L132 92 M120 170 L132 148 M70 120 L92 132" stroke="currentColor" stroke-width=".5" opacity=".4"/>
<circle cx="168" cy="72" r="1.6" fill="currentColor"/><circle cx="186" cy="96" r="1.6" fill="currentColor"/>
<circle cx="176" cy="54" r="1.6" fill="currentColor"/>
<path d="M168 72 L176 54 L186 96" stroke="currentColor" stroke-width=".7" opacity=".5"/>`,
  sheets: `<rect x="28" y="36" width="184" height="168" stroke="currentColor" stroke-width=".7" opacity=".5"/>
<rect x="36" y="44" width="168" height="152" stroke="currentColor" stroke-width=".5" opacity=".25"/>
<path d="M28 76 H212 M68 36 V204 M108 36 V204 M148 36 V204 M188 36 V204 M28 116 H212 M28 156 H212" stroke="currentColor" stroke-width=".6" opacity=".4"/>
<rect x="68" y="76" width="40" height="40" stroke="currentColor" stroke-width="1.15"/>
<path d="M28 36 h12 M200 36 h12 M28 204 h12 M200 204 h12" stroke="currentColor" stroke-width="1" opacity=".5"/>
<circle cx="168" cy="156" r="3" fill="currentColor"/>
<circle cx="188" cy="96" r="1.5" fill="currentColor" opacity=".7"/>`,
  packs: `<circle cx="148" cy="120" r="96" stroke="currentColor" stroke-width=".5" opacity=".3"/>
<circle cx="148" cy="120" r="86" stroke="currentColor" stroke-width=".7" opacity=".55"/>
<circle cx="148" cy="120" r="64" stroke="currentColor" stroke-width=".7" opacity=".7"/>
<circle cx="148" cy="120" r="42" stroke="currentColor" stroke-width="1.15" opacity=".85"/>
<circle cx="148" cy="120" r="22" stroke="currentColor" stroke-width=".7" opacity=".5"/>
<rect x="136" y="108" width="24" height="24" rx="3" stroke="currentColor" stroke-width=".8" opacity=".7"/>
<path d="M148 24 V54 M148 186 V216 M52 120 H82 M214 120 H238" stroke="currentColor" stroke-width=".6" opacity=".45"/>
<path d="M148 34 l3 8 -3 8 -3 -8 z" fill="currentColor" opacity=".5"/>`,
};

/** Joint between stacked cards (`.stack-connector`, 24×36). */
export const MOBILE_STACK_CONNECTOR_MARKUP = `<path d="M12 2 V14" stroke="currentColor" stroke-width="1.2" opacity=".55"/>
<circle cx="12" cy="2" r="2.1" fill="currentColor"/>
<path d="M12 14 L16 18 L12 22 L8 18 Z" fill="currentColor" opacity=".85"/>
<path d="M12 22 V34" stroke="currentColor" stroke-width="1.2" opacity=".55"/>
<circle cx="12" cy="34" r="2.1" fill="currentColor"/>`;

/** Home gear (`#homeSettings`, 24×24). */
export const MOBILE_GEAR_ICON_MARKUP = `<circle cx="12" cy="12" r="3.1" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 3.2l.8 2.1 2.2-.5 1.1 2 2.2.6.3 2.2 2.1 1.2-.5 2.2 2.1.8-2.1.8.5 2.2-2.1 1.2-.3 2.2-2.2.6-1.1 2-2.2-.5L12 20.8l-.8-2.1-2.2.5-1.1-2-2.2-.6-.3-2.2-2.1-1.2.5-2.2-2.1-.8 2.1-.8-.5-2.2 2.1-1.2.3-2.2 2.2-.6 1.1-2 2.2.5Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>`;

/** Tool header report button (`#btnReport`, 24×24). */
export const MOBILE_REPORT_ICON_MARKUP = `<path d="M6 4.5h9l5 5V19.5H6Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M15 4.5V10h5M9 13h8M9 16.5h6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`;
