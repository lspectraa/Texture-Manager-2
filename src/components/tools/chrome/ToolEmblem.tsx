import { TOOL_EMBLEM_MARKUP, type ToolEmblemId } from "./toolArt";

/**
 * Per-tool emblem as a background watermark (`.tool-emblem-bg`, SPEC §5.3):
 * absolutely positioned, ~16% opacity, pointer-events none — never adds layout height.
 */
export function ToolEmblem({ page }: { page: ToolEmblemId }) {
  return (
    <div className="tm-tool-emblem-bg" aria-hidden="true">
      <div
        className="tm-tool-emblem"
        data-motif={page}
        dangerouslySetInnerHTML={{ __html: TOOL_EMBLEM_MARKUP[page] }}
      />
    </div>
  );
}
