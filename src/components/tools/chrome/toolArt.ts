// Decorative SVG markup ported verbatim from the locked TM2 PC tools mock
// (handoff 2026-11-27, dark PC tools pass 7: tool emblems, section ornaments, Traverse #fx art).
// Generated once from the mock; class names gain the repo's `tm-` prefix.
// Static, trusted, aria-hidden decoration only — never interpolate user data here.
import type { AppToolId } from "../../../config/toolNavigation";

/** Pages that carry an emblem watermark: every tool plus the app pages. */
export type ToolEmblemId = AppToolId | "settings" | "about" | "onboarding";

/** Per-tool emblem watermark (`.tool-emblem-bg`, ~16% opacity, behind content). */
export const TOOL_EMBLEM_MARKUP: Record<ToolEmblemId, string> = {
  iconEditor: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="104" stroke="currentColor" stroke-width=".7" opacity=".45"/>
<circle cx="120" cy="120" r="88" stroke="currentColor" stroke-width=".7" stroke-dasharray="2 5" opacity=".5"/>
<circle cx="120" cy="120" r="70" stroke="currentColor" stroke-width="1.1" opacity=".8"/>
<circle cx="120" cy="120" r="54" stroke="currentColor" stroke-width=".7" opacity=".45"/>
<line x1="120" y1="16" x2="120" y2="224" stroke="currentColor" stroke-width=".6" opacity=".35"/>
<line x1="16" y1="120" x2="224" y2="120" stroke="currentColor" stroke-width=".6" opacity=".35"/>
<path d="M120 86 L148 120 L120 154 L92 120 Z" stroke="currentColor" stroke-width="1.2"/>
<circle cx="168" cy="72" r="1.5" fill="currentColor"/><circle cx="186" cy="96" r="1.5" fill="currentColor"/>
<circle cx="176" cy="54" r="1.5" fill="currentColor"/>
<path d="M168 72 L176 54 L186 96" stroke="currentColor" stroke-width=".7" opacity=".5"/>
</svg>`,
  glowMaker: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="36" stroke="currentColor" stroke-width="1.2"/>
<circle cx="120" cy="120" r="56" stroke="currentColor" stroke-width=".8" opacity=".7"/>
<circle cx="120" cy="120" r="76" stroke="currentColor" stroke-width=".7" opacity=".5"/>
<circle cx="120" cy="120" r="96" stroke="currentColor" stroke-width=".6" opacity=".35"/>
<circle cx="120" cy="120" r="112" stroke="currentColor" stroke-width=".5" opacity=".22"/>
<circle cx="120" cy="120" r="8" fill="currentColor" opacity=".8"/>
</svg>`,
  geodeButtons: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="72" y="72" width="96" height="48" rx="10" stroke="currentColor" stroke-width="1.2"/>
<rect x="86" y="108" width="96" height="48" rx="10" stroke="currentColor" stroke-width=".8" opacity=".55"/>
<circle cx="120" cy="120" r="100" stroke="currentColor" stroke-width=".6" opacity=".35"/>
<path d="M120 40 L132 64 L120 56 L108 64 Z" stroke="currentColor" stroke-width=".8"/>
</svg>`,
  menuRecolor: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="88" stroke="currentColor" stroke-width=".7" opacity=".4"/>
<circle cx="120" cy="120" r="58" stroke="currentColor" stroke-width=".7" opacity=".45"/>
<path d="M120 28 A92 92 0 0 1 208 120" stroke="currentColor" stroke-width="1.2" opacity=".8"/>
<path d="M120 52 A68 68 0 0 1 188 120" stroke="currentColor" stroke-width="1.1" opacity=".7"/>
<circle cx="120" cy="120" r="6" fill="currentColor" opacity=".7"/>
</svg>`,
  particleEditor: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="8" fill="currentColor"/>
<circle cx="92" cy="96" r="4" fill="currentColor" opacity=".8"/>
<circle cx="150" cy="88" r="3.5" fill="currentColor" opacity=".7"/>
<circle cx="164" cy="126" r="3" fill="currentColor" opacity=".6"/>
<circle cx="86" cy="140" r="2.5" fill="currentColor" opacity=".55"/>
<circle cx="132" cy="156" r="3" fill="currentColor" opacity=".5"/>
<circle cx="120" cy="120" r="70" stroke="currentColor" stroke-width=".6" stroke-dasharray="2 6" opacity=".5"/>
<ellipse cx="120" cy="176" rx="48" ry="10" stroke="currentColor" stroke-width=".7" opacity=".4"/>
</svg>`,
  splitter: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="40" y="40" width="160" height="160" stroke="currentColor" stroke-width=".7" opacity=".4"/>
<path d="M40 80 H200 M40 120 H200 M40 160 H200 M80 40 V200 M120 40 V200 M160 40 V200" stroke="currentColor" stroke-width=".6" opacity=".45"/>
<path d="M28 28 L120 120 L212 28" stroke="currentColor" stroke-width="1.1"/>
<path d="M28 212 L120 120 L212 212" stroke="currentColor" stroke-width="1.1"/>
</svg>`,
  merger: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<path d="M40 50 L100 50 L140 120 L100 190 L40 190" stroke="currentColor" stroke-width="1.1"/>
<path d="M200 50 L140 50 L100 120 L140 190 L200 190" stroke="currentColor" stroke-width="1.1"/>
<path d="M88 120 H152" stroke="currentColor" stroke-width="1.4"/>
<circle cx="120" cy="120" r="96" stroke="currentColor" stroke-width=".6" opacity=".3"/>
</svg>`,
  porter: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="36" y="70" width="88" height="100" stroke="currentColor" stroke-width="1"/>
<rect x="132" y="86" width="64" height="68" stroke="currentColor" stroke-width="1"/>
<path d="M128 120 H108 M128 120 L118 112 M128 120 L118 128" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
<path d="M70 40 V70 M70 40 L62 50 M70 40 L78 50" stroke="currentColor" stroke-width="1" opacity=".7"/>
</svg>`,
  upscaler: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="48" y="120" width="40" height="40" stroke="currentColor" stroke-width="1"/>
<rect x="92" y="92" width="56" height="56" stroke="currentColor" stroke-width=".9" opacity=".7"/>
<rect x="132" y="56" width="72" height="72" stroke="currentColor" stroke-width="1.1"/>
<path d="M68 112 L160 68" stroke="currentColor" stroke-width=".7" stroke-dasharray="3 4" opacity=".5"/>
</svg>`,
  randomizer: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="54" y="54" width="72" height="72" rx="10" stroke="currentColor" stroke-width="1.1"/>
<circle cx="74" cy="74" r="4" fill="currentColor"/>
<circle cx="90" cy="90" r="4" fill="currentColor"/>
<circle cx="106" cy="106" r="4" fill="currentColor"/>
<rect x="114" y="114" width="72" height="72" rx="10" stroke="currentColor" stroke-width="1.1" opacity=".7"/>
<circle cx="132" cy="132" r="4" fill="currentColor" opacity=".7"/>
<circle cx="168" cy="168" r="4" fill="currentColor" opacity=".7"/>
<path d="M132 70 C 170 70, 170 110, 170 110" stroke="currentColor" stroke-width="1.1"/>
<path d="M164 100 L170 110 L154 108" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>
</svg>`,
  convertToNewVersion: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="36" y="80" width="72" height="80" rx="6" stroke="currentColor" stroke-width="1.1"/>
<text x="72" y="126" text-anchor="middle" font-size="22" font-family="IBM Plex Mono,monospace" fill="currentColor">2.1</text>
<rect x="132" y="80" width="72" height="80" rx="6" stroke="currentColor" stroke-width="1.1"/>
<text x="168" y="126" text-anchor="middle" font-size="22" font-family="IBM Plex Mono,monospace" fill="currentColor">2.2</text>
<path d="M112 120 H128 M128 120 L120 114 M128 120 L120 126" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
</svg>`,
  texturePackInstaller: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="52" y="64" width="136" height="112" rx="6" stroke="currentColor" stroke-width="1.1"/>
<path d="M52 92 H188" stroke="currentColor" stroke-width=".8" opacity=".7"/>
<rect x="74" y="48" width="40" height="20" rx="3" stroke="currentColor" stroke-width=".9"/>
<path d="M84 140 H156 M84 156 H132" stroke="currentColor" stroke-width=".8" opacity=".6"/>
</svg>`,
  settings: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="78" stroke="currentColor" stroke-width=".7" opacity=".4"/>
<circle cx="120" cy="120" r="48" stroke="currentColor" stroke-width=".9" opacity=".55"/>
<g stroke="currentColor" stroke-width="1.1" opacity=".7">
<path d="M120 34 V54 M120 186 V206 M34 120 H54 M186 120 H206"/>
<path d="M59 59 L73 73 M167 167 L181 181 M181 59 L167 73 M73 167 L59 181"/>
</g>
<circle cx="120" cy="120" r="8" fill="currentColor" opacity=".7"/>
</svg>`,
  about: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="100" stroke="currentColor" stroke-width=".7" opacity=".4"/>
<circle cx="120" cy="120" r="78" stroke="currentColor" stroke-width=".8"/>
<circle cx="120" cy="120" r="52" stroke="currentColor" stroke-width=".7" stroke-dasharray="2 5"/>
<ellipse cx="120" cy="120" rx="100" ry="36" stroke="currentColor" stroke-width=".6" opacity=".45"/>
<line x1="120" y1="20" x2="120" y2="220" stroke="currentColor" stroke-width=".6" opacity=".4"/>
<circle cx="120" cy="120" r="6" fill="currentColor"/>
</svg>`,
  onboarding: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="90" stroke="currentColor" stroke-width=".6" opacity=".35"/>
<circle cx="80" cy="128" r="14" stroke="currentColor" stroke-width="1.1"/>
<circle cx="120" cy="128" r="14" stroke="currentColor" stroke-width="1.1"/>
<circle cx="160" cy="128" r="14" stroke="currentColor" stroke-width="1.1"/>
<path d="M80 128 H160" stroke="currentColor" stroke-width=".8" opacity=".6"/>
<path d="M120 70 L120 100" stroke="currentColor" stroke-width="1.1"/>
<circle cx="120" cy="66" r="5" fill="currentColor" opacity=".75"/>
</svg>`,
};

/** Section ornaments (`.sec-orn`): corner brackets, mid-side claws, tick rails, diamond, arcs. */
export const SECTION_ORNAMENT_MARKUP = `<span class="tm-sec-corner tl"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M1.5 13.5 L1.5 6.5 Q1.5 1.5 6.5 1.5 H13.5" stroke="rgba(238,244,255,.55)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="1" y="1" width="2.4" height="2.4" fill="rgba(238,244,255,.5)"/></svg></span>
<span class="tm-sec-corner tr"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M1.5 13.5 L1.5 6.5 Q1.5 1.5 6.5 1.5 H13.5" stroke="rgba(238,244,255,.55)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="1" y="1" width="2.4" height="2.4" fill="rgba(238,244,255,.5)"/></svg></span>
<span class="tm-sec-corner bl"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M1.5 13.5 L1.5 6.5 Q1.5 1.5 6.5 1.5 H13.5" stroke="rgba(238,244,255,.55)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="1" y="1" width="2.4" height="2.4" fill="rgba(238,244,255,.5)"/></svg></span>
<span class="tm-sec-corner br"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M1.5 13.5 L1.5 6.5 Q1.5 1.5 6.5 1.5 H13.5" stroke="rgba(238,244,255,.55)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="1" y="1" width="2.4" height="2.4" fill="rgba(238,244,255,.5)"/></svg></span>
<span class="tm-sec-claw west"><svg viewBox="0 0 10 14" fill="none" aria-hidden="true"><path d="M1.2 4.2 H2.2 L5 7 L2.2 9.8 H1.2" stroke="rgba(238,244,255,.42)" stroke-width="0.9" stroke-linejoin="round"/></svg></span>
<span class="tm-sec-claw east"><svg viewBox="0 0 10 14" fill="none" aria-hidden="true"><path d="M1.2 4.2 H2.2 L5 7 L2.2 9.8 H1.2" stroke="rgba(238,244,255,.42)" stroke-width="0.9" stroke-linejoin="round"/></svg></span>
<span class="tm-sec-ticks top"></span>
<span class="tm-sec-ticks bot"></span>
<span class="tm-sec-diamond"></span>
<span class="tm-sec-arcs"></span>`;

/** House glyph for the crescent header Home pill (`#btnHome .back-ico`). */
export const TOOL_HOME_ICON_MARKUP = `<path d="M4 11.5 L12 5 L20 11.5 V19 A1.5 1.5 0 0 1 18.5 20.5 H5.5 A1.5 1.5 0 0 1 4 19 Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M10 20.5v-6h4v6" stroke="currentColor" stroke-width="1.7"/>`;

/** Traverse overlay: hairline sky (`.fx-sky`, viewBox 1440×900, xMidYMid slice). */
export const TRAVERSE_SKY_MARKUP = `<path d="M180 -20 Q 260 450 180 920" fill="none" stroke="rgba(238,244,255,.18)" stroke-width=".8"/>
<path d="M400 -20 Q 330 450 400 920" fill="none" stroke="rgba(238,244,255,.18)" stroke-width=".8"/>
<path d="M720 -20 Q 800 450 720 920" fill="none" stroke="rgba(238,244,255,.18)" stroke-width=".8"/>
<path d="M1040 -20 Q 970 450 1040 920" fill="none" stroke="rgba(238,244,255,.18)" stroke-width=".8"/>
<path d="M1260 -20 Q 1340 450 1260 920" fill="none" stroke="rgba(238,244,255,.18)" stroke-width=".8"/>
<path d="M-20 80 Q 720 170 1460 80" fill="none" stroke="rgba(197,184,255,.22)" stroke-width=".8"/>
<path d="M-20 220 Q 720 350 1460 220" fill="none" stroke="rgba(197,184,255,.22)" stroke-width=".8"/>
<path d="M-20 400 Q 720 560 1460 400" fill="none" stroke="rgba(197,184,255,.22)" stroke-width=".8"/>
<path d="M-20 580 Q 720 700 1460 580" fill="none" stroke="rgba(197,184,255,.22)" stroke-width=".8"/>
<path d="M-20 760 Q 720 840 1460 760" fill="none" stroke="rgba(197,184,255,.22)" stroke-width=".8"/>
<path d="M-20 860 Q 720 910 1460 860" fill="none" stroke="rgba(197,184,255,.22)" stroke-width=".8"/>
<ellipse cx="980" cy="400" rx="620" ry="420" fill="none" stroke="rgba(238,244,255,.18)" stroke-width=".7"/>
<ellipse cx="980" cy="400" rx="420" ry="280" fill="none" stroke="rgba(238,244,255,.18)" stroke-width=".7"/>`;

/** Traverse overlay: notched frame (`.fx-frame`, preserveAspectRatio none). */
export const TRAVERSE_FRAME_MARKUP = `<path class="tm-fx-frame-outer" d="M 56 20 H 1384 L 1400 36 H 1420 V 56 L 1420 844 V 864 L 1400 880 H 1384 L 56 880 L 40 864 H 20 V 844 L 20 56 V 36 L 40 20 Z" fill="none" stroke="rgba(238,244,255,.32)" stroke-width="1.1"/>
<path class="tm-fx-frame-inner" d="M 68 32 H 1372 L 1408 68 V 832 L 1372 868 H 68 L 32 832 V 68 Z" fill="none" stroke="rgba(197,184,255,.16)" stroke-width=".8"/>`;

/** Traverse overlay: corner brackets (`.fx-corners`). */
export const TRAVERSE_CORNERS_MARKUP = `<g transform="translate(36 28) scale(1 1)"><path d="M0 0 H 54 Q 62 0 62 8 V 18 M0 0 V 54 Q 0 62 8 62 H 18" fill="none" stroke="rgba(238,244,255,.5)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 10 H 28 M10 10 V 28" fill="none" stroke="rgba(197,184,255,.35)" stroke-width=".8" stroke-linecap="round"/><rect x="0" y="0" width="4" height="4" fill="rgba(238,244,255,.55)"/></g>
<g transform="translate(1404 28) scale(-1 1)"><path d="M0 0 H 54 Q 62 0 62 8 V 18 M0 0 V 54 Q 0 62 8 62 H 18" fill="none" stroke="rgba(238,244,255,.5)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 10 H 28 M10 10 V 28" fill="none" stroke="rgba(197,184,255,.35)" stroke-width=".8" stroke-linecap="round"/><rect x="0" y="0" width="4" height="4" fill="rgba(238,244,255,.55)"/></g>
<g transform="translate(36 872) scale(1 -1)"><path d="M0 0 H 54 Q 62 0 62 8 V 18 M0 0 V 54 Q 0 62 8 62 H 18" fill="none" stroke="rgba(238,244,255,.5)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 10 H 28 M10 10 V 28" fill="none" stroke="rgba(197,184,255,.35)" stroke-width=".8" stroke-linecap="round"/><rect x="0" y="0" width="4" height="4" fill="rgba(238,244,255,.55)"/></g>
<g transform="translate(1404 872) scale(-1 -1)"><path d="M0 0 H 54 Q 62 0 62 8 V 18 M0 0 V 54 Q 0 62 8 62 H 18" fill="none" stroke="rgba(238,244,255,.5)" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 10 H 28 M10 10 V 28" fill="none" stroke="rgba(197,184,255,.35)" stroke-width=".8" stroke-linecap="round"/><rect x="0" y="0" width="4" height="4" fill="rgba(238,244,255,.55)"/></g>`;

/** Traverse overlay: the Gate astrolabe (`.fx-astro`) — static rings, cube, spinning tick rings. */
export const TRAVERSE_ASTRO_MARKUP = `<svg class="tm-fx-astro-static" viewBox="0 0 440 440" aria-hidden="true">
<circle cx="220" cy="220" r="208" fill="none" stroke="rgba(238,244,255,.32)" stroke-width="1.15"/>
<circle cx="220" cy="220" r="188" fill="none" stroke="rgba(238,244,255,.16)" stroke-width=".8"/>
<circle cx="220" cy="220" r="158" fill="none" stroke="color-mix(in srgb, var(--tool-acc, #4CBCFF) 45%, #eef4ff)" stroke-width="1"/>
<circle cx="220" cy="220" r="128" fill="none" stroke="rgba(238,244,255,.28)" stroke-width="1"/>
<circle cx="220" cy="220" r="96" fill="rgba(10,16,36,.28)" stroke="rgba(180,215,255,.22)" stroke-width=".8"/>
<circle cx="220" cy="220" r="64" fill="none" stroke="rgba(238,244,255,.2)" stroke-width=".8"/>
<g class="tm-fx-astro-constellation"><line x1="220" y1="168" x2="248" y2="182" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="248" y1="182" x2="262" y2="210" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="262" y1="210" x2="246" y2="238" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="246" y1="238" x2="200" y2="244" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="200" y1="244" x2="178" y2="214" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="178" y1="214" x2="190" y2="186" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="190" y1="186" x2="220" y2="168" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="220" y1="168" x2="220" y2="200" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="220" y1="200" x2="236" y2="220" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="236" y1="220" x2="262" y2="210" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<line x1="220" y1="200" x2="178" y2="214" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<circle cx="220" cy="168" r="1.3" fill="rgba(238,244,255,.45)"/>
<circle cx="248" cy="182" r="1.3" fill="rgba(238,244,255,.45)"/>
<circle cx="262" cy="210" r="1.3" fill="rgba(238,244,255,.45)"/>
<circle cx="246" cy="238" r="1.3" fill="rgba(238,244,255,.45)"/>
<circle cx="200" cy="244" r="1.3" fill="rgba(238,244,255,.45)"/>
<circle cx="178" cy="214" r="1.3" fill="rgba(238,244,255,.45)"/>
<circle cx="190" cy="186" r="1.3" fill="rgba(238,244,255,.45)"/>
<circle cx="220" cy="200" r="1.3" fill="rgba(238,244,255,.45)"/>
<circle cx="236" cy="220" r="1.3" fill="rgba(238,244,255,.45)"/></g>
<path d="M220 188 L224 212 L248 220 L224 228 L220 252 L216 228 L192 220 L216 212 Z" fill="none" stroke="rgba(238,244,255,.45)" stroke-width="1"/><path d="M220 198 L220 242 M200 220 L240 220" stroke="rgba(197,184,255,.28)" stroke-width=".7"/>
<path d="M220 204 L238 214 V234 L220 244 L202 234 V214 Z" fill="none" stroke="rgba(238,244,255,.85)" stroke-width="1.4" stroke-linejoin="round"/><path d="M220 204 V244 M202 214 L220 224 L238 214" fill="none" stroke="rgba(238,244,255,.45)" stroke-width="1"/>
<g transform="translate(367.08 72.92) rotate(45)"><path d="M-11 -7 L-11 -16 L0 -22 L11 -16 L11 -7" fill="none" stroke="rgba(238,244,255,.5)" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round"/><path d="M-5 0 L0 6 L5 0" fill="none" stroke="rgba(197,184,255,.4)" stroke-width=".8" stroke-linejoin="round"/></g>
<g transform="translate(367.08 367.08) rotate(135)"><path d="M-11 -7 L-11 -16 L0 -22 L11 -16 L11 -7" fill="none" stroke="rgba(238,244,255,.5)" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round"/><path d="M-5 0 L0 6 L5 0" fill="none" stroke="rgba(197,184,255,.4)" stroke-width=".8" stroke-linejoin="round"/></g>
<g transform="translate(72.92 367.08) rotate(225)"><path d="M-11 -7 L-11 -16 L0 -22 L11 -16 L11 -7" fill="none" stroke="rgba(238,244,255,.5)" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round"/><path d="M-5 0 L0 6 L5 0" fill="none" stroke="rgba(197,184,255,.4)" stroke-width=".8" stroke-linejoin="round"/></g>
<g transform="translate(72.92 72.92) rotate(315)"><path d="M-11 -7 L-11 -16 L0 -22 L11 -16 L11 -7" fill="none" stroke="rgba(238,244,255,.5)" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round"/><path d="M-5 0 L0 6 L5 0" fill="none" stroke="rgba(197,184,255,.4)" stroke-width=".8" stroke-linejoin="round"/></g>
<text x="220.0" y="6.0" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.42)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="7.5" letter-spacing=".12em">01</text><text x="434.0" y="220.0" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.42)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="7.5" letter-spacing=".12em">02</text><text x="220.0" y="434.0" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.42)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="7.5" letter-spacing=".12em">03</text><text x="6.0" y="220.0" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.42)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="7.5" letter-spacing=".12em">04</text>
<circle class="tm-fx-astro-prog" cx="220" cy="220" r="128" fill="none"/>
</svg>
<svg class="tm-fx-astro-spin tm-fx-spin-a" viewBox="0 0 440 440" aria-hidden="true">
<line x1="220.00" y1="24.00" x2="220.00" y2="16.00" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="237.08" y1="24.75" x2="237.43" y2="20.76" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="254.04" y1="26.98" x2="254.73" y2="23.04" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="270.73" y1="30.68" x2="271.76" y2="26.81" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="287.04" y1="35.82" x2="288.40" y2="32.06" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="302.83" y1="42.36" x2="304.52" y2="38.74" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="318.00" y1="50.26" x2="322.00" y2="43.33" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="332.42" y1="59.45" x2="334.72" y2="56.17" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="345.99" y1="69.86" x2="348.56" y2="66.79" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="358.59" y1="81.41" x2="361.42" y2="78.58" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="370.14" y1="94.01" x2="373.21" y2="91.44" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="380.55" y1="107.58" x2="383.83" y2="105.28" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="389.74" y1="122.00" x2="396.67" y2="118.00" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="397.64" y1="137.17" x2="401.26" y2="135.48" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="404.18" y1="152.96" x2="407.94" y2="151.60" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="409.32" y1="169.27" x2="413.19" y2="168.24" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="413.02" y1="185.96" x2="416.96" y2="185.27" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="415.25" y1="202.92" x2="419.24" y2="202.57" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="416.00" y1="220.00" x2="424.00" y2="220.00" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="415.25" y1="237.08" x2="419.24" y2="237.43" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="413.02" y1="254.04" x2="416.96" y2="254.73" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="409.32" y1="270.73" x2="413.19" y2="271.76" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="404.18" y1="287.04" x2="407.94" y2="288.40" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="397.64" y1="302.83" x2="401.26" y2="304.52" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="389.74" y1="318.00" x2="396.67" y2="322.00" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="380.55" y1="332.42" x2="383.83" y2="334.72" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="370.14" y1="345.99" x2="373.21" y2="348.56" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="358.59" y1="358.59" x2="361.42" y2="361.42" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="345.99" y1="370.14" x2="348.56" y2="373.21" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="332.42" y1="380.55" x2="334.72" y2="383.83" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="318.00" y1="389.74" x2="322.00" y2="396.67" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="302.83" y1="397.64" x2="304.52" y2="401.26" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="287.04" y1="404.18" x2="288.40" y2="407.94" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="270.73" y1="409.32" x2="271.76" y2="413.19" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="254.04" y1="413.02" x2="254.73" y2="416.96" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="237.08" y1="415.25" x2="237.43" y2="419.24" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="220.00" y1="416.00" x2="220.00" y2="424.00" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="202.92" y1="415.25" x2="202.57" y2="419.24" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="185.96" y1="413.02" x2="185.27" y2="416.96" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="169.27" y1="409.32" x2="168.24" y2="413.19" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="152.96" y1="404.18" x2="151.60" y2="407.94" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="137.17" y1="397.64" x2="135.48" y2="401.26" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="122.00" y1="389.74" x2="118.00" y2="396.67" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="107.58" y1="380.55" x2="105.28" y2="383.83" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="94.01" y1="370.14" x2="91.44" y2="373.21" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="81.41" y1="358.59" x2="78.58" y2="361.42" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="69.86" y1="345.99" x2="66.79" y2="348.56" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="59.45" y1="332.42" x2="56.17" y2="334.72" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="50.26" y1="318.00" x2="43.33" y2="322.00" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="42.36" y1="302.83" x2="38.74" y2="304.52" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="35.82" y1="287.04" x2="32.06" y2="288.40" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="30.68" y1="270.73" x2="26.81" y2="271.76" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="26.98" y1="254.04" x2="23.04" y2="254.73" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="24.75" y1="237.08" x2="20.76" y2="237.43" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="24.00" y1="220.00" x2="16.00" y2="220.00" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="24.75" y1="202.92" x2="20.76" y2="202.57" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="26.98" y1="185.96" x2="23.04" y2="185.27" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="30.68" y1="169.27" x2="26.81" y2="168.24" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="35.82" y1="152.96" x2="32.06" y2="151.60" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="42.36" y1="137.17" x2="38.74" y2="135.48" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="50.26" y1="122.00" x2="43.33" y2="118.00" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="59.45" y1="107.58" x2="56.17" y2="105.28" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="69.86" y1="94.01" x2="66.79" y2="91.44" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="81.41" y1="81.41" x2="78.58" y2="78.58" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="94.01" y1="69.86" x2="91.44" y2="66.79" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="107.58" y1="59.45" x2="105.28" y2="56.17" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="122.00" y1="50.26" x2="118.00" y2="43.33" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="137.17" y1="42.36" x2="135.48" y2="38.74" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="152.96" y1="35.82" x2="151.60" y2="32.06" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="169.27" y1="30.68" x2="168.24" y2="26.81" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="185.96" y1="26.98" x2="185.27" y2="23.04" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<line x1="202.92" y1="24.75" x2="202.57" y2="20.76" stroke="rgba(238,244,255,.42)" stroke-width="1"/>
<text class="tm-fx-lbl" x="220.00" y="34.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">ICON</text>
<text class="tm-fx-lbl" x="313.00" y="58.92" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">GLOW</text>
<text class="tm-fx-lbl" x="381.08" y="127.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">GEODE</text>
<text class="tm-fx-lbl" x="406.00" y="220.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">RECOLOR</text>
<text class="tm-fx-lbl" x="381.08" y="313.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">PARTICLES</text>
<text class="tm-fx-lbl" x="313.00" y="381.08" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">SPLITTER</text>
<text class="tm-fx-lbl" x="220.00" y="406.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">MERGER</text>
<text class="tm-fx-lbl" x="127.00" y="381.08" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">PORTER</text>
<text class="tm-fx-lbl" x="58.92" y="313.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">UPSCALER</text>
<text class="tm-fx-lbl" x="34.00" y="220.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">RANDOM</text>
<text class="tm-fx-lbl" x="58.92" y="127.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">VERSION</text>
<text class="tm-fx-lbl" x="127.00" y="58.92" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.5)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.8" font-weight="500" letter-spacing=".08em">INSTALL</text>
</svg>
<svg class="tm-fx-astro-spin tm-fx-spin-b" viewBox="0 0 440 440" aria-hidden="true">
<path d="M263.48 54.52 L265.88 57.72 L263.48 60.92 L261.08 57.72 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M338.79 98.01 L341.19 101.21 L338.79 104.41 L336.39 101.21 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M382.28 173.32 L384.68 176.52 L382.28 179.72 L379.88 176.52 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M382.28 260.28 L384.68 263.48 L382.28 266.68 L379.88 263.48 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M338.79 335.59 L341.19 338.79 L338.79 341.99 L336.39 338.79 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M263.48 379.08 L265.88 382.28 L263.48 385.48 L261.08 382.28 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M176.52 379.08 L178.92 382.28 L176.52 385.48 L174.12 382.28 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M101.21 335.59 L103.61 338.79 L101.21 341.99 L98.81 338.79 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M57.72 260.28 L60.12 263.48 L57.72 266.68 L55.32 263.48 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M57.72 173.32 L60.12 176.52 L57.72 179.72 L55.32 176.52 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M101.21 98.01 L103.61 101.21 L101.21 104.41 L98.81 101.21 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<path d="M176.52 54.52 L178.92 57.72 L176.52 60.92 L174.12 57.72 Z" fill="none" stroke="rgba(238,244,255,.4)" stroke-width=".8"/>
<text class="tm-fx-lbl-term" x="324.65" y="115.35" text-anchor="middle" dominant-baseline="middle" fill="rgba(197,184,255,.52)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.6" font-weight="500" letter-spacing=".08em">ATTEMPT</text>
<text class="tm-fx-lbl-term" x="324.65" y="324.65" text-anchor="middle" dominant-baseline="middle" fill="rgba(197,184,255,.52)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.6" font-weight="500" letter-spacing=".08em">PRACTICE</text>
<text class="tm-fx-lbl-term" x="115.35" y="324.65" text-anchor="middle" dominant-baseline="middle" fill="rgba(197,184,255,.52)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.6" font-weight="500" letter-spacing=".08em">NORMAL</text>
<text class="tm-fx-lbl-term" x="115.35" y="115.35" text-anchor="middle" dominant-baseline="middle" fill="rgba(197,184,255,.52)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.6" font-weight="500" letter-spacing=".08em">PORTAL</text>
</svg>
<svg class="tm-fx-astro-spin tm-fx-spin-c" viewBox="0 0 440 440" aria-hidden="true">
<line x1="220.00" y1="92.00" x2="220.00" y2="85.00" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="236.04" y1="93.01" x2="236.48" y2="89.54" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="251.83" y1="96.02" x2="252.70" y2="92.63" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="267.12" y1="100.99" x2="268.41" y2="97.73" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="281.66" y1="107.83" x2="283.35" y2="104.77" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="295.24" y1="116.45" x2="299.35" y2="110.78" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="307.62" y1="126.69" x2="310.02" y2="124.14" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="318.63" y1="138.41" x2="321.32" y2="136.18" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="328.07" y1="151.41" x2="331.03" y2="149.54" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="335.82" y1="165.50" x2="338.98" y2="164.01" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="341.74" y1="180.45" x2="348.39" y2="178.28" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="345.73" y1="196.02" x2="349.17" y2="195.36" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="347.75" y1="211.96" x2="351.24" y2="211.74" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="347.75" y1="228.04" x2="351.24" y2="228.26" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="345.73" y1="243.98" x2="349.17" y2="244.64" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="341.74" y1="259.55" x2="348.39" y2="261.72" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="335.82" y1="274.50" x2="338.98" y2="275.99" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="328.07" y1="288.59" x2="331.03" y2="290.46" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="318.63" y1="301.59" x2="321.32" y2="303.82" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="307.62" y1="313.31" x2="310.02" y2="315.86" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="295.24" y1="323.55" x2="299.35" y2="329.22" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="281.66" y1="332.17" x2="283.35" y2="335.23" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="267.12" y1="339.01" x2="268.41" y2="342.27" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="251.83" y1="343.98" x2="252.70" y2="347.37" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="236.04" y1="346.99" x2="236.48" y2="350.46" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="220.00" y1="348.00" x2="220.00" y2="355.00" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="203.96" y1="346.99" x2="203.52" y2="350.46" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="188.17" y1="343.98" x2="187.30" y2="347.37" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="172.88" y1="339.01" x2="171.59" y2="342.27" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="158.34" y1="332.17" x2="156.65" y2="335.23" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="144.76" y1="323.55" x2="140.65" y2="329.22" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="132.38" y1="313.31" x2="129.98" y2="315.86" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="121.37" y1="301.59" x2="118.68" y2="303.82" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="111.93" y1="288.59" x2="108.97" y2="290.46" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="104.18" y1="274.50" x2="101.02" y2="275.99" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="98.26" y1="259.55" x2="91.61" y2="261.72" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="94.27" y1="243.98" x2="90.83" y2="244.64" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="92.25" y1="228.04" x2="88.76" y2="228.26" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="92.25" y1="211.96" x2="88.76" y2="211.74" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="94.27" y1="196.02" x2="90.83" y2="195.36" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="98.26" y1="180.45" x2="91.61" y2="178.28" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="104.18" y1="165.50" x2="101.02" y2="164.01" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="111.93" y1="151.41" x2="108.97" y2="149.54" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="121.37" y1="138.41" x2="118.68" y2="136.18" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="132.38" y1="126.69" x2="129.98" y2="124.14" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="144.76" y1="116.45" x2="140.65" y2="110.78" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="158.34" y1="107.83" x2="156.65" y2="104.77" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="172.88" y1="100.99" x2="171.59" y2="97.73" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="188.17" y1="96.02" x2="187.30" y2="92.63" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<line x1="203.96" y1="93.01" x2="203.52" y2="89.54" stroke="rgba(238,244,255,.38)" stroke-width=".8"/>
<text class="tm-fx-lbl-minor" x="220.00" y="104.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.42)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.4" font-weight="500" letter-spacing=".08em">0</text>
<text class="tm-fx-lbl-minor" x="336.00" y="220.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.42)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.4" font-weight="500" letter-spacing=".08em">25</text>
<text class="tm-fx-lbl-minor" x="220.00" y="336.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.42)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.4" font-weight="500" letter-spacing=".08em">50</text>
<text class="tm-fx-lbl-minor" x="104.00" y="220.00" text-anchor="middle" dominant-baseline="middle" fill="rgba(238,244,255,.42)" font-family="IBM Plex Mono,ui-monospace,monospace" font-size="6.4" font-weight="500" letter-spacing=".08em">75</text>
</svg>`;

/** Path the line draws and the orb rides (`.fx-path .run`, `.fx-orb` offset-path). */
export const TRAVERSE_PATH_D = "M-40 560 C 220 530, 560 375, 980 400 C 1120 412, 1280 400, 1440 400";
