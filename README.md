# PyTab (`pytab-webmcp`)

> **"Your notebook is already in the browser. Now your agent can be too."**

![PyTab Banner](./pytab-thumbnail-3x2-v2.png)

**PyTab** *(package slug: `pytab-webmcp`)* is a portable, client-side computational notebook extension for **JupyterLite**, **JupyterLab 4.6**, and **Notebook 7**—requiring **no server extension, no backend, no API keys, no embedded chat UI, and no bundled LLM**—that exposes live, in-browser notebook state to compatible browser AI agents via the W3C **WebMCP** (`document.modelContext.registerTool()`) standard.

Extending the **JupyterLite WebMCP** architecture, PyTab turns an AI assistant from a disconnected copy-paste helper into a visible, permission-bounded **second editor** inside your active browser tab—complete with **full inline Propose/Deny staging** for mutations and execution, plus a **shim-resilient WebMCP adapter**.

---

## Why PyTab? The Unsaved In-Browser State Problem

A working computational notebook lives inside **browser tab memory**, and almost none of its most critical state exists on disk:

* **Unsaved CodeMirror buffer edits** (`sharedModel.getSource()`)
* **Active mouse text selections** (`focus.textSelection`) and **rendered output selections**
* **In-memory WebAssembly Pyodide (or server) kernel variables**, execution order, and rendered charts
* **Browser-local IndexedDB workspace files**

Existing notebook AI workflows fail to capture this live session state:

1. **Copy-pasting into chat windows or sidebars** hands the model a static, dead snapshot that loses mouse highlights, execution history, and unsaved edits.
2. **Server-side MCP integrations** read `.ipynb` bytes off disk, which misses unsaved edits, requires a running Jupyter server and credentials, and fails completely on serverless deployments like **JupyterLite**.

---

## Key Features

* **22 Live-Memory WebMCP Tools:** Registered once at plugin activation via `document.modelContext.registerTool()`, reading live `NotebookPanel`, `sharedModel`, IndexedDB, and Pyodide kernel state at invocation time.
* **Full Inline Propose/Deny Staging:** When **Propose mode** is toggled on in the Agent panel, `jupyter_update_cell`, `jupyter_insert_cell`, `jupyter_delete_cell`, and `jupyter_run_cells` pause inline at the target cell with **Accept** / **Deny** controls. Denials resolve cleanly as non-error `PROPOSAL_DENIED` results with an optional user reason.
* **Read-Hash-Write Concurrency (`sourceHash`):** Mutating calls require the `sourceHash` from a prior read. Unsaved human edits invalidate the hash and reject stale writes with `STALE_CELL`—never silently merging or overwriting.
* **Human-Only Access Controls:** Set any cell or notebook to `write`, `read`, or `none` (hidden). No agent tool can read or alter permissions, and `none` targets return `CELL_NOT_FOUND` or `NOTEBOOK_NOT_FOUND`.
* **No Hidden Execution:** No "execute arbitrary string" tool or hidden kernel introspection—all computation happens in visible notebook cells.
* **Live Presence & Honest Status Signaling:** Non-shifting `box-shadow: inset` rings, inline status badges (`Reading…`, `Applying…`, `Running…`, `Done`, `Failed`), `±N changed` LCS line diffs, `Run by Browser agent` output labels, and an honest status bar (`WebMCP ready` / `WebMCP unavailable`).
* **Shim-Resilient Adapter:** Feature-detects `document.modelContext` and normalizes JSON-stringified arguments and `{ content, structuredContent, isError }` envelopes across native browsers, polyfills, and local relays.

---

## Guardrails: Policy Templates & Audit Trail

Access controls stay **human-only**. The Access tab exposes reusable presets that write `write`, `read`, or `none` into notebook and cell metadata in one click:

| Template | Notebook | Cells | Effect |
| :--- | :--- | :--- | :--- |
| Full access | `write` | `write` | Default; agents may edit and run. |
| Read-only notebook | `read` | `read` | Every mutation returns `NOTEBOOK_ACCESS_DENIED`. |
| Hidden notebook | `none` | `none` | The notebook looks nonexistent to every tool. |
| Read-only cells | `write` | `read` | Notebook actions stay available; cell edits are denied. |
| Hidden cells | `write` | `none` | Cell targets return `CELL_NOT_FOUND`. |

Each accepted proposal is recorded in cell metadata as an approved patch with its `previousSourceHash`, `appliedSourceHash`, execution count, and whether the human edited the source before accepting. Cell provenance distinguishes `human` from `agent` edits with timestamps, and all writes go through `sharedModel` APIs so agent edits, comments, and provenance compose with live Yjs sessions (for example `jupyter-collaboration`).

## Testing & QA

```bash
npm install
npm test                 # Jest unit suites (65 tests: hashing, diffs, access, proposals, adapter)
npm run lint             # Prettier + ESLint
npm run build:lib        # TypeScript compile
bash scripts/build-jupyterlite.sh   # JupyterLite + Pyodide site with COOP/COEP headers
cd ui-tests && npm install && npx playwright install chromium && npx playwright test
```

Playwright suites inject a `document.modelContext` shim to verify registration of all 22 tools, round-trip execution, Propose/Deny for update/insert/delete/run, moved-cell proposal persistence, and behavior when WebMCP is unavailable.

## Architecture & Decoupled Plugin Topology

PyTab enforces a strict one-way dependency chain with zero cycles and no DOM/CSS selectors on any correctness path:

```text
JupyterLab APIs → src/jupyter/* (notebooks, cells, execution, focus)
                     ↓
                  Semantic Operations (access guards, sourceHash, bounds, review)
                     ↓
                  src/webmcp/* (shim-resilient adapter, schemas, envelopes)
                     ↓
                  document.modelContext
```

The extension is partitioned into **seven decoupled plugins** so that all core notebook features continue working even when WebMCP is unavailable:

| Plugin ID | Works Without WebMCP | Responsibility |
| :--- | :--- | :--- |
| `pytab-webmcp:review` | Yes | Threaded comments stored in `.ipynb` metadata, cell markers, and text/output re-anchoring. |
| `pytab-webmcp:access` | Yes | Per-cell/notebook `write`, `read`, `none` permissions, restricted markers, and provenance. |
| `pytab-webmcp:activity` | Yes | Bounded in-memory log of recent tool invocations, timings, and structured outcomes. |
| `pytab-webmcp:propose` | Yes | Human-only Direct/Propose toggle and unified Promise-pause inline proposal queue. |
| `pytab-webmcp:panel` | Yes | Right-sidebar **Agent** panel (Activity, Comments, Access tabs), presence badges, and inline banners. |
| `pytab-webmcp:output-selection` | Yes | Rendered output-selection capture with replacement fingerprints and "Ask about this output" chip. |
| `pytab-webmcp:tools` | No | Registers all 22 WebMCP tools at activation (`document.modelContext.registerTool()`). |

---

## The 22-Tool WebMCP Surface

| Category | Tools | Access & Hints |
| :--- | :--- | :--- |
| **Workspace & Inspection** | `jupyter_get_context`, `jupyter_list_workspace`, `jupyter_get_cells`, `jupyter_get_cell_access`, `jupyter_export_notebook`, `jupyter_get_output_selection` | `read` (`readOnlyHint: true`, `untrustedContentHint: true` on content) |
| **Navigation & Lifecycle** | `jupyter_open_notebook`, `jupyter_create_notebook`, `jupyter_focus_cell`, `jupyter_focus_comment`, `jupyter_save_notebook`, `jupyter_kernel_action` | `write` / `write (UI)` / `write (view)` |
| **Cell Mutation & Execution** | `jupyter_insert_cell`, `jupyter_update_cell`, `jupyter_delete_cell`, `jupyter_run_cells` | `write` (gated by `sourceHash` & Propose/Deny staging) |
| **Review Collaboration** | `jupyter_list_comments`, `jupyter_get_comment`, `jupyter_create_comment`, `jupyter_reply_comment`, `jupyter_resolve_comment`, `jupyter_reopen_comment` | `read` / `write` (`untrustedContentHint: true`) |

---

## Governing Design Constraint & Safety Invariants

Every feature is evaluated against a single constraint:

> **"Could this still make sense if the second participant were a human instead of an agent?"**

1. **Read-Hash-Write Concurrency:** Writes compose live with Yjs (`sharedModel`) and abort with `STALE_CELL` on hash mismatch.
2. **Human-Only Access Controls:** Permissions travel in `.ipynb` metadata and cannot be inspected or modified by agent tools.
3. **No Hidden Execution Path:** Agents cannot execute unrendered code strings or inspect kernel state invisibly.
4. **Untrusted-Content Hints & Bounded Payloads:** Notebook content tools set `untrustedContentHint: true` and cap payloads via `boundJson()`; oversized writes are rejected rather than truncated.
5. **Defensive Validation:** Handlers return structured errors (`INVALID_ARGUMENT`, `CELL_ACCESS_DENIED`, `PROPOSAL_ALREADY_PENDING`, `PROPOSAL_DENIED`, `KERNEL_UNAVAILABLE`, etc.).
6. **Scoped `AbortSignal` Cleanup:** Tool unregistration and `jupyter_run_cells` aborts only cancel/interrupt work initiated by that specific call.

---

## Installation & Deployment

> **Namespace Note:** The project uses the qualified package slug **`pytab-webmcp`** to avoid conflicting with existing unrelated `pytab` packages (a matplotlib table-plotting library on PyPI and a MapInfo TAB file reader on GitHub).

### Python / JupyterLab & Notebook 7

```bash
pip install pytab-webmcp
```

### Frontend / JupyterLite

```bash
npm install pytab-webmcp
```

### Static Production Hosting (JupyterLite + Pyodide)

Configure your static host to send Cross-Origin Isolation headers so `crossOriginIsolated === true` and `SharedArrayBuffer` remain active for Pyodide workers:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

---

## Browser & Shim Compatibility

| Environment | Status | Notes |
| :--- | :--- | :--- |
| **ChatGPT Desktop / In-App Browser** | Supported | Native `document.modelContext` support. |
| **Google Chrome** | Origin Trial / Early Preview | Origin Trial 149 (verified on 150); Chromium 146+ via `#enable-webmcp-testing`. |
| **Microsoft Edge** | Origin Trial / Early Preview | Origin Trial 150; Chromium 146+ via `#enable-webmcp-testing`. |
| **Brave** | Experimental | Experimental support in Brave Leo. |
| **Other Browsers / External Clients** | Polyfill / Relay | Supported via `@w3c/webmcp-polyfill`, `@mcp-b/global`, and `@mcp-b/webmcp-local-relay`. |

---

## How PyTab Compares

| Approach | Live Tab Memory | Serverless (JupyterLite) | Zero API Keys | Full Propose/Deny Staging | Shim-Resilient Adapter |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Copy-Paste Chat Sidebar** | No | Manual | No | Manual | N/A |
| **Server-Side MCP** | No (disk only) | No | Varies | No | N/A |
| **Jupyter AI Lite** | Partial | Yes | No (user API key) | Diffs / approval | N/A (embedded UI) |
| **`jupyter-webmcp`** | Command-level | Yes | Yes | Command-scoped | WebMCP registry |
| **JupyterLite WebMCP (0.x)** | Yes (22 tools) | Yes | Yes | `update_cell` only | Native / test shim |
| **PyTab (`pytab-webmcp`)** | **Yes (22 tools)** | **Yes** | **Yes** | **Update, Insert, Delete, Run** | **Yes** |
