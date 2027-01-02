// Decorative SVG markup ported verbatim from the locked TM2 PC tools mock
// (handoff 2026-11-27, dark PC tools pass 7: tool emblems, section ornaments).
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
  menuMaker: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="44" y="44" width="152" height="152" rx="40" stroke="currentColor" stroke-width=".8" opacity=".55"/>
<rect x="64" y="64" width="112" height="112" rx="28" stroke="currentColor" stroke-width=".6" stroke-dasharray="3 6" opacity=".45"/>
<path d="M120 84 L130 108 L156 110 L136 127 L142 152 L120 139 L98 152 L104 127 L84 110 L110 108 Z" stroke="currentColor" stroke-width="1.1" opacity=".8"/>
<circle cx="120" cy="120" r="104" stroke="currentColor" stroke-width=".6" opacity=".3"/>
</svg>`,
  fontMaker: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="104" stroke="currentColor" stroke-width=".6" opacity=".3"/>
<path d="M40 164 H200" stroke="currentColor" stroke-width=".7" opacity=".55"/>
<path d="M40 76 H200" stroke="currentColor" stroke-width=".6" stroke-dasharray="3 6" opacity=".45"/>
<path d="M76 164 L114 76 H126 L164 164 H148 L139 142 H101 L92 164 Z" stroke="currentColor" stroke-width="1.1" opacity=".8"/>
<path d="M107 128 H133 L120 96 Z" stroke="currentColor" stroke-width=".9" opacity=".7"/>
<rect x="56" y="56" width="128" height="128" stroke="currentColor" stroke-width=".6" stroke-dasharray="2 6" opacity=".4"/>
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
  massFx: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="70" y="70" width="116" height="116" rx="18" stroke="currentColor" stroke-width=".8" stroke-dasharray="3 5" opacity=".45"/>
<rect x="54" y="54" width="116" height="116" rx="18" stroke="currentColor" stroke-width="1.2"/>
<rect x="66" y="66" width="92" height="92" rx="11" stroke="currentColor" stroke-width=".8" opacity=".7"/>
<path d="M78 112 V90 A12 12 0 0 1 90 78 H112" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
<path d="M146 112 V134 A12 12 0 0 1 134 146 H112" stroke="currentColor" stroke-width=".8" stroke-linecap="round" opacity=".5"/>
<circle cx="112" cy="112" r="40" stroke="currentColor" stroke-width=".6" opacity=".3"/>
<text x="112" y="121" text-anchor="middle" font-size="26" font-family="IBM Plex Mono,monospace" fill="currentColor">fx</text>
<path d="M196 40 V60 M186 50 H206" stroke="currentColor" stroke-width="1" opacity=".7"/>
<circle cx="40" cy="196" r="2" fill="currentColor" opacity=".7"/>
</svg>`,
  audio: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="88" stroke="currentColor" stroke-width=".8" stroke-dasharray="3 5" opacity=".45"/>
<circle cx="120" cy="120" r="74" stroke="currentColor" stroke-width=".6" opacity=".3"/>
<path d="M52 120 H188" stroke="currentColor" stroke-width=".6" opacity=".4"/>
<path d="M60 110 V130 M72 98 V142 M84 82 V158 M96 102 V138 M108 66 V174 M120 90 V150 M132 74 V166 M144 104 V136 M156 86 V154 M168 100 V140 M180 112 V128" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
<path d="M132 52 V188" stroke="currentColor" stroke-width="1" opacity=".7"/>
<path d="M127 46 H137 L132 53 Z" fill="currentColor" opacity=".7"/>
<circle cx="40" cy="196" r="2" fill="currentColor" opacity=".7"/>
</svg>`,
  convertToNewVersion: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<rect x="36" y="80" width="72" height="80" rx="6" stroke="currentColor" stroke-width="1.1"/>
<text x="72" y="126" text-anchor="middle" font-size="22" font-family="IBM Plex Mono,monospace" fill="currentColor">2.1</text>
<rect x="132" y="80" width="72" height="80" rx="6" stroke="currentColor" stroke-width="1.1"/>
<text x="168" y="126" text-anchor="middle" font-size="22" font-family="IBM Plex Mono,monospace" fill="currentColor">2.2</text>
<path d="M112 120 H128 M128 120 L120 114 M128 120 L120 126" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
</svg>`,
  showcase: `<svg viewBox="0 0 240 240" fill="none" aria-hidden="true">
<circle cx="120" cy="120" r="104" stroke="currentColor" stroke-width=".6" opacity=".3"/>
<rect x="48" y="56" width="144" height="128" rx="12" stroke="currentColor" stroke-width="1.1"/>
<path d="M64 76 H112" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
<path d="M64 86 H92" stroke="currentColor" stroke-width=".7" stroke-linecap="round" opacity=".6"/>
<rect x="64" y="100" width="24" height="24" rx="5" stroke="currentColor" stroke-width="1" opacity=".85"/>
<circle cx="108" cy="112" r="12" stroke="currentColor" stroke-width="1" opacity=".85"/>
<path d="M140 100 L152 112 L140 124 L128 112 Z" stroke="currentColor" stroke-width="1" opacity=".85"/>
<rect x="160" y="100" width="18" height="24" rx="5" stroke="currentColor" stroke-width="1" opacity=".6"/>
<rect x="64" y="136" width="52" height="32" rx="6" stroke="currentColor" stroke-width=".8" opacity=".6"/>
<rect x="124" y="136" width="54" height="32" rx="6" stroke="currentColor" stroke-width=".8" stroke-dasharray="3 5" opacity=".5"/>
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
