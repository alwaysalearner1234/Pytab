# PyTab (`pytab-webmcp`) — Features & Tasks to Add

Shareable engineering checklist for **alwaysalearner1234/Pytab**, based on the current repository state and the WebMCP notebook architecture.

---

## 1. Repo & Packaging Cleanup (Immediate)
- [ ] **Resolve recovered/missing files:** Finish restoring or cleaning up `RECOVERED_PARTIALS/src/operations`, `MISSING_FILES.md`, `RECOVERY_STATUS.md`, and `SOURCE_INPUT` so the TypeScript/Python build passes cleanly.
- [ ] **Align package slug (`pytab-webmcp`):** Update `package.json`, `pyproject.toml`, and plugin IDs (`pytab-webmcp:review`, `:access`, `:activity`, `:propose`, `:panel`, `:output-selection`, `:tools`) so the package does not collide with the existing unrelated `pytab` packages on PyPI and GitHub.
- [ ] **Verify one-way dependency chain:** Ensure zero dependency cycles and no DOM/CSS selectors on any correctness path (`JupyterLab APIs → src/jupyter/* → semantic operations → src/webmcp/* → document.modelContext`).

---

## 2. Full Inline Propose/Deny Staging (Highest Priority Feature)
Currently, **Propose mode** only pauses `jupyter_update_cell`, while `jupyter_insert_cell`, `jupyter_delete_cell`, and `jupyter_run_cells` still apply directly. Extend the staging queue to cover all four:

- [ ] **Stage `jupyter_insert_cell`:** Render an inline insertion preview at the target cell index with **Accept** / **Deny** controls before inserting the cell.
- [ ] **Stage `jupyter_delete_cell`:** Render an inline deletion highlight banner on the target cell with **Accept** / **Deny** controls before removing it.
- [ ] **Stage `jupyter_run_cells`:** Render a pending-execution preview on the target cells with **Accept** / **Deny** controls before running code on the shared kernel.
- [ ] **Keep the unified Promise-pause contract:**
  - **Accept** runs the exact same underlying mutation/execution code path as Direct mode.
  - **Deny** resolves as a normal, non-error result (`isError: false`, code `PROPOSAL_DENIED`) with an optional user-typed reason so the agent can adapt on its next turn.
  - Enforce at most **one pending proposal per target cell** (`PROPOSAL_ALREADY_PENDING` on overlap).
  - Auto-deny pending proposals if the target cell is deleted or the notebook is closed/renamed so Promises never hang.
  - Honor `AbortSignal` to cancel pending proposals cleanly and remove the inline banner.
- [ ] **Inline edit / undo hooks:** Allow the user to tweak or undo a staged proposal before accepting, and record approved patches alongside execution counts and `sourceHash` verification.

---

## 3. Shim-Resilient WebMCP Adapter (`src/webmcp/*`)
Native `document.modelContext` is experimental across browsers (Chromium 146+ `#enable-webmcp-testing`, Chrome 149 / Edge 150 Origin Trials, ChatGPT's in-app browser, experimental Brave Leo). Wrap all browser bindings behind a thin adapter:

- [ ] **Feature detection & graceful absence:** Check `document.modelContext` at activation. If missing, keep the other 6 plugins working normally and show `WebMCP unavailable` in the status bar; if registration throws, surface `WebMCP error` with the reason on hover.
- [ ] **Transport & envelope normalization:** Normalize JSON-stringified arguments (Chrome's calling convention) and `{ content, structuredContent, isError }` return envelopes across native browsers, `@w3c/webmcp-polyfill`, `@mcp-b/global`, and `@mcp-b/webmcp-local-relay`.
- [ ] **Fallback for missing focus hooks:** When a shim lacks live `focus.textSelection` hooks, fall back to explicit user-granted selection snapshots via the **"Ask about this output"** handoff chip.

---

## 4. Guardrails, Policy Templates & Collaboration
- [ ] **Policy templates:** Add reusable presets for per-cell and per-notebook access levels (`write`, `read`, `none`), keeping access controls human-only (`none` targets must still return `CELL_NOT_FOUND` / `NOTEBOOK_NOT_FOUND`).
- [ ] **Audit trail & provenance:** Record each approved agent patch alongside execution counts, `sourceHash` checks (`STALE_CELL` on mismatch), and per-cell provenance (`human` vs. `agent` with timestamps).
- [ ] **Collaboration layer support:** Verify and polish live Yjs (`sharedModel`) composition with `jupyter-collaboration` so agent edits, comments, and provenance ride along cleanly in multiplayer sessions.

---

## 5. Testing & Static Deployment
- [ ] **Playwright end-to-end tests:** Test tool registration (`getTools()`), round-trip execution (`executeTool()`), moved-cell proposal persistence, Propose/Deny flows for update/insert/delete/run, and shim-injected environments.
- [ ] **Cross-platform verification:** Verify zero platform-specific code paths across **JupyterLite** (Pyodide), **JupyterLab 4.6** (`ipykernel`), and **Notebook 7**.
- [ ] **Cross-origin isolated hosting:** Configure static deployment headers (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`) so `crossOriginIsolated === true` and `SharedArrayBuffer` are active for Pyodide workers.
