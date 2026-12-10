import { SECTION_ORNAMENT_MARKUP } from "./toolArt";

/** Hairline corner brackets, claws, tick rails, diamond and arcs behind a `.tm-sec` panel. */
export function SectionOrnaments() {
  return (
    <span
      className="tm-sec-orn"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: SECTION_ORNAMENT_MARKUP }}
    />
  );
}
