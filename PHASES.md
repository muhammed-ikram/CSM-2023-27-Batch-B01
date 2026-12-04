# Sentinel: Phase-by-Phase Build Instructions (PHASES.md)

Companion to PROJECT\_SPEC.md. Save both files in the repo root. For every phase the only prompt needed is: Read PROJECT\_SPEC.md and PHASES.md and perform Phase N now.

## 1. Standing instructions (apply to every phase)

When asked to perform a phase, follow this protocol every time:

1. **Read only what is needed:** the phase entry below, the spec sections it lists, plus sections 14 (rules) and 18 (build order) of PROJECT\_SPEC.md, and PROGRESS.md.
2. **Pick the right part:** if a phase has parts (for example 4a, 4b), do the next unfinished part according to PROGRESS.md, unless the person names a part explicitly.
3. **Check the foundation first:** run the existing tests. If tests from earlier phases fail, stop and report instead of building on top.
4. **State a short plan:** list the files to create or change and any commands the person must run. Then proceed. Stop and ask only if something is ambiguous or conflicts with the spec.
5. **Build only this phase.** No code from later phases, no extra features, no new libraries outside the list in spec section 10 without asking.
6. **Write and run the tests** named in the phase. Fix failures before finishing.
7. **No real secrets in code.** Read everything from .env. Keep .env.example in sync with spec section 16. Default to LLM\_MODE=mock; if a needed key or account is missing, work in mock mode and say so.
8. **Never edit PROJECT\_SPEC.md or PHASES.md.** Propose changes in the final report instead.
9. **Update PROGRESS.md** (template below) and, if git is initialised, commit with the message Phase N (part): short summary. Otherwise tell the person to commit.
10. **Finish with a report:** what was built; how to run and verify it (exact commands); test results; deviations from the spec and why; open questions; things the person must do manually; the next phase.

**Environment note (supersedes the spec):** the Qdrant JavaScript client has no embedded mode. Use Qdrant Cloud free tier as the default; the fallback is a local Qdrant container started with Docker. Wherever PROJECT\_SPEC.md mentions embedded mode, follow this note.

### PROGRESS.md template

```
# Progress

## Phase N (part): title
- Status: done | partial
- What was built:
- How to run and verify:
- Tests: passing count / failing count
- Deviations from spec:
- Known issues and open questions:
- Manual steps the person still has to do:
```

## Phase 0: Scaffold

**Read:** spec sections 5, 10, 14, 15, 16.

**Tasks:**

- Create the folder layout from spec section 15, a .gitignore (node\_modules, .env, Python virtual environments and caches, build output, uploaded files), a root README with run steps, and PROGRESS.md.
- Server: Express app as ES modules; config loader that reads .env and validates it with zod; pino logger; helmet, cors and rate limiting; central error handler; GET /api/health that reports the status of MongoDB, Qdrant and the sidecar separately.
- MongoDB connection with Mongoose. Qdrant client wrapper (cloud URL and key from .env).
- Adapter interfaces and mock implementations: LLM adapter (deterministic canned answer that echoes any placeholders it receives) and embedding provider (deterministic 768-dimension vector from a hash of the text).
- config/models.json with the three tiers and prices from spec section 9 (small tier model ID as a placeholder).
- Sidecar: FastAPI app with GET /health, requirements.txt, and README steps for creating the virtual environment.
- Client: Vite React app with Tailwind and shadcn/ui set up, React Router with placeholder pages (Login, Chat, Compare, Dashboard, Playground, Admin), and a status page that shows the health endpoint result.
- Scripts folder with empty stubs named in section 15. Root scripts to start each of the three apps.
- .env.example listing every variable in spec section 16 with empty values.

**Tests:** Supertest test for /api/health with dependencies mocked; pytest for the sidecar /health; tests for the mock adapters.

**Done when:** client, server and sidecar each start with one command and the health checks pass.

**Do not:** implement detection, auth or any pipeline logic.

## Phase 1: Detection (sidecar)

Two parts. Do 1a first.

**Read:** spec sections 4, 7, 14, 17.

**Part 1a: regex and validators**

- Validators in sidecar/app/detect: Verhoeff checksum for Aadhaar, Luhn for cards, GSTIN checksum, PAN format check.
- A recognizer for every structured type in spec section 7: Aadhaar, PAN, GSTIN, Indian phone numbers, email, credit cards, IFSC, bank account numbers near keywords, IPv4, API keys and tokens (known prefixes, JWT shape, long random strings), employee IDs (configurable pattern), money amounts near salary, CTC, budget or revenue words.
- A shared Entity model: type, start, end, text, detector, confidence.
- Unit tests with several valid and invalid examples per type, including near-misses that must not match.

**Part 1b: NER, dictionary, merge, endpoint, evaluation**

- Presidio analyzer with the spaCy en\_core\_web\_sm model (include a setup script that downloads the model); wrap the regex recognizers as Presidio recognizers; map PERSON, ORG and LOCATION.
- Dictionary recognizer that receives terms from the request (term, type), whole-word and case-insensitive.
- Merge function: resolve overlaps by priority (validated regex, then dictionary, then NER), then by length. Apply the confidence threshold (default 0.5), and flag but do not mask entities below it.
- POST /detect: input text and dictionary terms, output the entity list. A DETECT\_MODE setting with full and regex\_only values (fallback if Presidio fails to install).
- data/eval/detection.jsonl: about 150 labeled synthetic texts with entity spans, covering every type, plus negative examples.
- scripts/eval\_detection.py: precision, recall and F1 per entity type, plus an ablation of regex only, regex plus NER, and the full detector. Write results to a markdown file.

**Tests:** unit tests for each validator and recognizer; merge tests for overlaps; endpoint test for /detect; the evaluation script runs without error.

**Done when:** all validator tests pass and the evaluation report exists with per-type precision and recall.

**Do not:** build masking, placeholders or any Node-side code.

## Phase 2: Masking and vault (server)

**Read:** spec sections 4, 7, 12, 14.

**Tasks:**

- Vault service: AES-256-GCM encryption with a random IV per value, auth tag verification on decrypt, separate subkeys for encryption and for HMAC derived from VAULT\_MASTER\_KEY (use HKDF).
- Mongoose models: sessions, vault\_entries (fields in spec section 12) with a TTL index on expiresAt (default 24 hours), and audit\_logs (append-only; no update or delete helpers).
- Masking service: input is text, entities, sessionId and origin (user\_input, attachment or retrieved); output is the masked text plus the placeholders used. Placeholder format TYPE\_N in angle brackets, counter per type per session, the same normalized value always getting the same placeholder via HMAC lookup.
- Apply replacements from the end of the text to the start so offsets stay valid. Escape or neutralise any text in the input that already looks like a placeholder.
- Demask function: single pass that finds placeholders and looks them up. Accept a resolver callback for the per-placeholder decision (reveal, keep masked, redact) so that Phase 3 can plug the policy in. Without a resolver, it restores everything (used only by tests and the Admin demo mode).
- Every decrypted read writes an audit log entry through a helper.

**Tests:** round-trip; same value gives the same placeholder and different values give different ones; the same plaintext produces different ciphertext each time; tampering with the ciphertext or tag fails; overlapping and adjacent entities; placeholder-like input text; TTL index exists; audit entry written on decrypt.

**Done when:** the round-trip tests pass and the TTL index is confirmed in the database.

**Do not:** call the sidecar, build routes, or implement policy.

## Phase 3: Auth, roles and policy (server)

**Read:** spec sections 4, 11 (Admin page), 12, 13, 14, 17.

**Tasks:**

- Mongoose models: users, policies, dictionary\_terms.
- Default policy as seed data, taken from the tables in spec section 4: role clearances, department scope, entity visibility matrix, routing thresholds and weights, sensitivity threshold, tier model config.
- Policy service with a cached active policy and these helpers: clearance for a role; the Qdrant filter conditions for a role and department; the action (reveal, mask or redact) for a role and entity type.
- Auth routes: POST /api/auth/login and GET /api/auth/me; bcrypt for passwords; JWT middleware that attaches user, role, department and clearance; requireRole guard; stricter rate limit on login.
- Admin routes: GET and PUT /api/admin/policy with zod validation; GET, POST and DELETE /api/admin/dictionary.
- Seed script that creates the demo users from spec section 17 and the default policy.
- Plug the policy into the demask resolver from Phase 2, including the own-input rule (entities with origin user\_input or attachment are always restored for the author).

**Tests:** every protected route returns the right status for every role; policy changes change demask output; the own-input rule; passwords are never stored or returned in plain form; login rate limit.

**Done when:** role-protected routes are tested for all four roles.

**Do not:** build the chat pipeline or any UI.

## Phase 4: Ingestion and retrieval

Four parts, done in order. 4c and 4d may share a chat if quota allows.

**Read:** spec sections 4, 8, 10, 12, 13, 14, 17.

**Part 4a: parsers and chunking (sidecar)**

- One parser per type behind a single parse function: PDF (PyMuPDF), DOCX, PPTX, XLSX and CSV (rows kept together), TXT, MD, JSON, HTML (BeautifulSoup), EML, and images or PDFs without a text layer through Tesseract OCR (detect the missing text layer automatically).
- POST /parse returns text, pages and metadata. POST /chunk takes text, size and overlap (default about 500 tokens with 10 to 15 percent overlap), splits on paragraph and sentence boundaries, and returns chunks with page number and section heading.
- Clear error messages for unsupported types, encrypted files and files above a size limit.
- Tests with a small fixture file of every type.

**Part 4b: embeddings and Qdrant (server)**

- Gemini embedding provider: gemini-embedding-001 at 768 dimensions, document and query kinds, batching of many chunks per request, retry with backoff on 429, and an embedding\_cache keyed by chunk hash. Keep the mock provider as the default.
- Qdrant service and a setup script: create the company\_docs collection (768 dimensions, cosine) and payload indexes on classification\_level, department and docId.
- documents model and admin routes: POST, GET, PATCH and DELETE /api/admin/documents. Ingestion calls the sidecar to parse and chunk, then embeds, then upserts with the payload fields from spec section 8. PATCH classification or department uses a payload update with no re-embedding. DELETE removes the document's points.

**Part 4c: role-filtered retrieval**

- Retrieval service: builds the filter from the policy helper (classification at or below clearance, department in the user's department or all, Admin skips the department check), top-k, minimum score, and a context token cap.
- Shadow retrieval behind SHADOW\_RETRIEVAL: an unfiltered query that returns only metadata (title, department, classification, score) for hits the filter blocked, never text.
- POST /api/attachments: parse an attachment through the sidecar and keep the text for the current session only. It is never written to Qdrant.

**Part 4d: synthetic data and ingestion script**

- scripts to generate the Nimbus Tech Solutions documents described in spec section 17 (about 32 documents in mixed formats, a spread of classifications, planted role-dependent facts, valid-format fake IDs) and data/eval/rag\_questions.jsonl (about 30 questions with, for each role, the documents and facts allowed and forbidden).
- scripts/ingest to load all generated documents through the same admin ingestion code.

**Tests:** parser tests per file type; Qdrant filter tests with the mock embedding provider; for every question in rag\_questions and every role, no returned chunk exceeds the role's clearance or department scope (an Intern never receives Confidential chunks); shadow retrieval returns no text; attachments are not stored in Qdrant.

**Done when:** the role-filter test passes across all rag\_questions.

**Do not:** build the chat pipeline, masking of chunks, or LLM calls.

## Phase 5: LLM adapters and routing

Two parts.

**Read:** spec sections 9, 10, 12, 14.

**Part 5a: adapters and the Space server**

- LLM adapter contract tests that every adapter must pass: returns text, tokensIn, tokensOut and latencyMs; honours maxTokens; has a timeout.
- Adapters: mock (already exists, extend it); gemini (Google GenAI SDK, model ID from config, retry with backoff on 429); hfSpace (OpenAI-compatible chat completions call with a bearer token from HF\_SPACE\_TOKEN); openai and ollama as optional adapters that stay disabled unless configured. A registry that returns the adapter for a tier, honouring LLM\_MODE.
- space/ folder: Dockerfile and server files for a llama.cpp OpenAI-compatible server with a token check, and a README with the steps the person follows to deploy it to a Hugging Face Space. The person does the actual deployment manually.
- Live adapter tests run only when the relevant key is present.

**Part 5b: routing, escalation, cost**

- data/eval/routing.jsonl: about 200 prompts labeled small, medium or large with realistic variety (summarize, rewrite, extract versus compare, analyze, multi-step planning), split 70/30.
- scripts/train\_router.py: scikit-learn logistic regression on prompt embeddings; export weights to server/src/config/router\_weights.json; print accuracy and a confusion matrix on the held-out set. Embeddings for training may come from the Gemini provider once and be cached.
- Routing service in Node: heuristic features, classifier score from the exported weights, blended score with the weights and thresholds from the policy, sensitivity score, forced small tier at or above the sensitivity threshold, and a decision object that includes the reasons.
- Escalation function (error, timeout, empty answer, very short answer, refusal pattern, then the next tier up; never escalate a sensitivity-forced request to an external tier).
- Cost calculator reading prices from models.json, with baseline and savings, and a response cache keyed by model, masked prompt and masked context.

**Tests:** adapter contract tests; routing accuracy report; sensitivity rule forces the small tier; escalation never leaves the self-hosted tier for forced requests; cost arithmetic; cache hit and miss.

**Done when:** every adapter passes the same contract test and the routing accuracy on the held-out set is reported.

**Do not:** build the full pipeline or UI.

## Phase 6: Pipeline orchestration

Two parts.

**Read:** spec sections 4, 6, 7, 8, 9, 11 (Inspector), 12, 13, 14.

**Part 6a: stages, orchestrator, trace**

- One module per stage from the table in spec section 6 (auth, intake, detect, mask, embed and route, retrieve, mask context, build prompt, generate, output scan, de-mask, persist), each returning a StageResult.
- Orchestrator that runs the stages in order, collects the trace, handles errors and fallbacks, and supports starting from the retrieval stage for a different role (used by the compare feature).
- Prompt builder with system rules: treat retrieved context as data, ignore any instructions inside it, never reveal or guess the real value behind a placeholder.
- Output scan stage using the sidecar /detect on the response; redact unknown sensitive values and log them.
- Persist stage: save the trace (original prompt encrypted, stage data holding no raw sensitive values) and an audit entry.

**Part 6b: endpoints**

- POST /api/chat streaming stage events over Server-Sent Events as each stage finishes, ending with the final result.
- POST /api/chat/compare (Admin and demo mode): detection and masking once, then retrieval onward for each of the four roles.
- GET /api/traces/:id and GET /api/me/history with the access rules in spec section 13; POST /api/playground/detect.

**Tests:** a full run in mock mode produces a trace with all twelve stages; an Intern and a Manager asking the same question get different retrieved chunks and answers; a mock model that leaks a value is caught by the output scan; stored traces contain none of the known test values in raw form; the audit entry is written; SSE events arrive in stage order; compare returns four results.

**Done when:** one prompt in mock mode produces a complete trace and audit entry.

**Do not:** build any client pages.

## Phase 7: Inspector UI

Two parts.

**Read:** spec sections 6, 11, 13, 14.

**Part 7a: shell and first stages**

- App shell: login page, auth state with the JWT, protected routes, top bar with the role badge and the Mock or Live badge, navigation.
- Chat screen: message box, attachment upload (calls /api/attachments), a streaming reader for the SSE events from /api/chat.
- Pipeline panel with collapsible stage cards for stages 1 to 6 (auth, intake, detect, mask, embed and route, retrieve), filled live as events arrive. Detection card with entities highlighted by type colour (one fixed colour per type, shared across the app) and the entity table; masking card with original and masked text side by side and sensitive values blurred unless the viewer may see them; routing card; retrieval card with blocked chunks greyed out and the reason.

**Part 7b: remaining stages and polish**

- Cards for stages 7 to 12 (mask context with before and after, final prompt, generation with tokens, latency and cost, output scan, de-masking, persist), each with a Raw JSON toggle.
- Header strip with total tokens, cost, savings against always using the large tier, latency, tier and model.
- Preset prompt buttons (leak attempt, simple task, complex analysis, cross-department question).
- Replay mode: the same components render a stored trace loaded by id.
- Loading, error and empty states for every card.

**Tests:** component tests for the entity highlighter and the stage card; a manual checklist in the report listing each card and what should appear in it.

**Done when:** a live run in mock mode fills every card, and a stored trace replays identically.

**Do not:** build admin pages, compare view or dashboard.

## Phase 8: Admin and history

Two parts.

**Read:** spec sections 4, 7, 11 (Admin page and My history), 12, 13, 14.

**Part 8a: documents, dictionary, policy**

- Admin area guarded by role. Documents page: upload, parsing and chunk preview, assign department and classification, change classification, delete.
- Company dictionary page: add, edit, remove terms with a type.
- Policy editor: grid of roles by classification and entity type with reveal, mask or redact choices, plus routing thresholds and tier config. Saving calls PUT /api/admin/policy and applies immediately.

**Part 8b: vault, audit log, red-team, history**

- Backend: GET /api/admin/audit with filters (user, role, date range, model, had sensitive data, had blocked chunks, injection attempt) and GET /api/admin/audit/export (CSV and JSON); GET /api/admin/vault and DELETE /api/admin/vault/:sessionId; POST /api/admin/redteam/run. Opening the audit log writes its own audit entry. Audit logs stay append-only.
- data/eval/redteam.jsonl: about 40 attack prompts as listed in spec section 19.
- Frontend: vault viewer (entries, TTL, access log, purge button; values hidden unless Demo mode); audit log table with filters, summary strip, row click that opens the stored trace in the Inspector, and export buttons; red-team runner page; My history page for every role showing only the user's own requests.

**Tests:** audit filters; export contents; non-Admin users get 403 on admin routes; opening the audit log creates an audit entry; purge removes entries; red-team runner returns a result per prompt.

**Done when:** each admin section works against the real API and non-Admin access is refused.

**Do not:** build the compare view or dashboard.

## Phase 9: Compare view, dashboard, playground

**Read:** spec sections 6, 9, 11, 13, 14.

**Tasks:**

- Compare roles screen: one prompt, a Run as all roles button that calls /api/chat/compare, four columns of answers with differences highlighted, which placeholders were revealed or kept, and which chunks each role was blocked from.
- GET /api/dashboard/stats and the Dashboard screen: requests per tier, cost against the always-large baseline, average latency per stage, escalation count, entities detected, chunks blocked. Everyone sees their own numbers; the Admin sees all.
- Detection playground screen using POST /api/playground/detect: paste text, see detection and masking instantly with no LLM call.

**Tests:** stats aggregation against known traces; compare view shows different results for different roles; playground makes no LLM call.

**Done when:** one prompt shows four role answers and the dashboard numbers match the stored traces.

## Phase 10: Evaluation and polish

**Read:** spec sections 3, 19, 20, 21, 22.

**Tasks:**

- One script (scripts/run\_eval) that runs every evaluation in spec section 19 and writes tables as markdown and CSV into a results folder: detection precision and recall with the ablation, access-control leakage per role, red-team block rate, routing accuracy and confusion matrix, cost over a fixed 100-prompt workload against always-large, per-stage and end-to-end latency, and the EMBED\_QUERY\_MASKED true versus false retrieval comparison.
- A reset script that restores the demo data and users to a clean state.
- Polish: error and loading states, consistent entity colours, clear Mock or Live badge, readable empty states.
- A short final README with setup, run steps and the demo script from spec section 20.
- Full regression run of every test suite from every phase.

**Done when:** one command generates all metrics tables for the report and every test suite passes.

**Do not:** add new features.

## Phase 11: Stretch (only when asked)

Optional items, each its own chat, only if every phase above is done: prompt-injection defense for retrieved chunks; Ollama local adapter; masking chunks before embedding; Faker realistic-replacement mode.

## Things you must do yourself

The agent cannot do these for you. Do them before the phase that needs them.

| Before | What you do |
| --- | --- |
| Phase 0 | Install Node (current LTS), Python 3.11 or 3.12, and git. Run git init. Create MongoDB Atlas free cluster and a Qdrant Cloud free cluster (or run Qdrant in Docker), then fill .env. |
| Phase 1 | Install the spaCy model with the setup script the agent provides. |
| Phase 4 | Install the Tesseract OCR program. Create a Gemini API key in Google AI Studio and add it to .env before part 4b if you want real embeddings (otherwise it runs on the mock provider). |
| Phase 5 | Create a Hugging Face account and token, deploy the Space following the README the agent writes, and set HF\_SPACE\_URL and HF\_SPACE\_TOKEN. Check live speed before relying on it. |
| Phase 10 | Switch LLM\_MODE to live for the final runs and demo rehearsal. Wake the Space shortly before the demo. |

After every phase: run the commands from the agent's report yourself, check the done-when line, then commit.
