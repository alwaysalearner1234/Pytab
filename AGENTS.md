# PyTab (`pytab-webmcp`) — agent notes

## Layout
- `src/jupyter/*` — JupyterLab/ydoc adapters (no DOM selectors on correctness paths).
- `src/operations/*` — semantic operations (validation, access guards, sourceHash, proposals).
- `src/webmcp/*` — shim-resilient `document.modelContext` adapter, schemas, envelopes.
- `src/services/*` — access, activity, proposals, review, output-selection state.
- `src/ui/*` — Agent panel, cell decorations/banners, status bar.
- `src/plugins/*` — seven plugins: review, access, activity, propose, panel, output-selection, tools.
- `tests/` — Jest unit suites with live-memory doubles in `tests/helpers/mockNotebook.ts`.
- `ui-tests/` — Playwright E2E against JupyterLite with an injected WebMCP shim.

## Commands
- `npm install` then `npm test` (Jest), `npm run lint`, `npm run build:lib`.
- `bash scripts/build-jupyterlite.sh` builds `build/site`; `npm run serve:lite` serves it with COOP/COEP headers and the Playwright shim.
- `cd ui-tests && npm install && npx playwright install chromium && npx playwright test`.

## Invariants
- Only `src/plugins/tools.ts` touches `document.modelContext`; the other six plugins must work without it.
- Denials are non-error results (`isError: false`, `code: PROPOSAL_DENIED`); errors use structured `WebMCPError` codes.
- Mutations go through `sharedModel` APIs so Yjs collaboration keeps working; metadata namespace is `pytab-webmcp` with legacy `jupyterlite-webmcp` fallback.
- Every mutating/executing tool stages in Propose mode; one pending proposal per target cell; auto-deny on cell delete or notebook close/rename; honor `AbortSignal`.
