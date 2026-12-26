/**
 * Centralized size and bounds caps enforced across semantic operations
 * and WebMCP result formatting.
 */
export const LIMITS = {
  /** Maximum characters accepted when writing a single cell's source. */
  MAX_CELL_SOURCE_WRITE_CHARS: 200_000,
  /** Maximum characters returned per cell source in read payloads. */
  MAX_CELL_SOURCE_READ_CHARS: 32_000,
  /** Maximum characters returned per cell output serialization. */
  MAX_CELL_OUTPUT_CHARS: 16_000,
  /** Maximum number of cells returned in a single jupyter_get_cells call. */
  MAX_CELLS_RETURNED: 50,
  /** Maximum characters for comment body/reply text. */
  MAX_COMMENT_CHARS: 8_000,
  /** Maximum characters for comment anchor quoted snippet. */
  MAX_ANCHOR_QUOTE_CHARS: 512,
  /** Maximum number of comments returned by jupyter_list_comments. */
  MAX_COMMENTS_RETURNED: 100,
  /** Maximum number of workspace entries returned by jupyter_list_workspace. */
  MAX_WORKSPACE_ENTRIES: 200,
  /** Maximum characters for jupyter_export_notebook Markdown payload. */
  MAX_EXPORT_CHARS: 120_000,
  /** Maximum characters for selected output capture. */
  MAX_OUTPUT_SELECTION_CHARS: 24_000,
  /** Maximum serialized character budget for any WebMCP tool response payload. */
  MAX_TOOL_RESULT_CHARS: 64_000,
  /** Maximum number of entries retained in the in-memory activity log. */
  MAX_ACTIVITY_LOG_ENTRIES: 150,
  /** Maximum number of coalesced provenance entries stored per cell. */
  MAX_PROVENANCE_ENTRIES_PER_CELL: 25,
  /** Maximum number of approved agent patches retained per cell. */
  MAX_APPROVED_PATCHES_PER_CELL: 25,
  /** Maximum path string length. */
  MAX_PATH_CHARS: 1024,
  /** Recent-invocation window (ms) during which status bar mentions recent agent activity. */
  RECENT_ACTIVITY_WINDOW_MS: 8_000
} as const;
