# Sentinel Pipeline Contract

This document defines the exact stage IDs, execution order, `StageResult` shape, SSE event shapes, and persisted vs. live-only fields produced by `POST /api/chat` and `POST /api/chat/compare`. Phase 7 (Inspector UI) and Phase 9 (Compare UI) rely on this contract.

## 1. Stage Order (Machine IDs)

1. `auth`
2. `intake`
3. `detect`
4. `mask`
5. `retrieve`
6. `mask_context`
7. `route`
8. `build_prompt`
9. `generate`
10. `output_scan`
11. `demask`
12. `persist`

> Routing (`route`) runs after retrieval (`retrieve` and `mask_context`) so the sensitivity score incorporates retrieved chunk classifications and context entities.

## 2. StageResult Shape

Every stage emits and records a `StageResult`:

```json
{
  "stage": "auth",
  "status": "ok | error | skipped",
  "input": {},
  "output": {},
  "decisions": {},
  "durationMs": 4
}
```

## 3. Per-Stage Output Fields (Persisted vs. Live-Only)

`toPersistable(stage)` enforces a strict per-stage allowlist before saving to MongoDB (`traces`). Any field marked **Live-only** is emitted in live SSE/JSON responses (where authorized) and stripped before persistence.

| # | Stage ID | Persisted `output` fields | Live-only `output` fields |
| --- | --- | --- | --- |
| 1 | `auth` | `userId`, `name`, `role`, `department`, `clearance`, `scope` | — |
| 2 | `intake` | `messageChars`, `attachments: [{ attachmentId, filename, chars, truncated }]`, `warnings?` | — |
| 3 | `detect` | `entities: [{ type, start, end, detector, confidence, source }]`, `dictionaryTermsUsed`, `mode` | `originalPrompt` (author's own message; stored separately as `originalPromptEncrypted`) |
| 4 | `mask` | `maskedPrompt`, `attachments: [{ attachmentId, filename, maskedText }]`, `placeholders: [{ placeholder, type, origin }]`, `droppedEntities` | — |
| 5 | `retrieve` | `embedding: { provider, model, dim, queryMasked }`, `filter: { maxClassification, departments }`, `chunks: [{ docId, title, page, heading, department, classification_level, score }]`, `blockedChunks?` (Admin / Compare only: `[{ docId, title, department, classification_level, score, reason }]`) | — (raw chunk `text` never leaves memory) |
| 6 | `mask_context` | `chunks: [{ docId, title, maskedText, entityCount }]`, `contextTokens`, `trimmed: [{ docId, title, page, score, reason }]` | `chunks[].beforeText` (Admin with `options.demo: true` only) |
| 7 | `route` | `tier`, `taskType`, `complexity`, `sensitivity`, `selfHosted`, `classifierUsed`, `reasons`, `maxOutputTokens` | — |
| 8 | `build_prompt` | `messages: [{ role, content }]` (masked only), `contextTokens` | — |
| 9 | `generate` | `tier`, `model`, `provider`, `selfHosted`, `attempts`, `tokensIn`, `tokensOut`, `latencyMs`, `cost`, `baselineCost`, `savings`, `escalated` | `maskedAnswer` (raw pre-`output_scan` text; post-scan safe text is persisted in `trace.maskedResponse`) |
| 10 | `output_scan` | `findings: [{ type, action }]`, `counts: { remasked, redacted, unverified, total }` | — |
| 11 | `demask` | `role`, `revealed`, `masked`, `redacted`, `unknown` | `answer` (de-masked final answer) |
| 12 | `persist` | `traceId` | — |

## 4. SSE Event Shapes

Headers on SSE responses (`POST /api/chat` default, `POST /api/chat/compare` when streaming):

- `Content-Type: text/event-stream`
- `Cache-Control: no-cache, no-transform`
- `Connection: keep-alive`
- `X-Accel-Buffering: no`

Heartbeat comment every 15 seconds:

```text
: heartbeat
```

Events:

1. **`event: stage`** — emitted as each stage completes:
   ```json
   { "stage": "detect", "status": "ok", "input": {}, "output": {}, "decisions": {}, "durationMs": 18 }
   ```
2. **`event: compare_role`** (`POST /api/chat/compare` only) — emitted when each role completes:
   ```json
   { "role": "intern", "department": "Engineering", "traceId": "...", "answer": "...", "summary": {}, "blockedChunks": [], "retrieved": [], "counts": { "revealed": 0, "masked": 1, "redacted": 0 } }
   ```
3. **`event: result`** — emitted once at the end of a successful run:
   - For `/api/chat`: `{ "traceId", "sessionId", "answer", "summary", "traceSaved" }`
   - For `/api/chat/compare`: `{ "compareId", "results": [...] }`
4. **`event: error`** — emitted on failure (no stack trace):
   ```json
   { "code": "SIDECAR_UNREACHABLE", "message": "Sidecar service is unreachable." }
   ```

When `POST /api/chat?stream=false` is used, a single JSON response is returned:

```json
{
  "traceId": "...",
  "sessionId": "...",
  "answer": "...",
  "summary": {},
  "traceSaved": true,
  "stages": []
}
```
