# Sentinel: Secure AI Gateway for Enterprises

Final year project: final plan and master specification. Working name: Sentinel. Prepared 4 December 2026 for a solo build with Antigravity.

## 1. The project in one paragraph

Sentinel is a middleware layer between company employees and external LLM APIs. Every prompt, attachment and retrieved document passes through one pipeline that (a) detects and masks sensitive data before anything leaves the company boundary, (b) enforces role-based access at retrieval time so users only get answers built from documents they are cleared to see, and (c) routes each task to the cheapest model tier that can handle it. Every stage is recorded as a trace, so the whole process is visible in the UI for the demo and for audit.

## 2. Problems and solutions

| Problem | Solution | Where it shows in the demo |
| --- | --- | --- |
| Sensitive data leaks to the LLM provider | Layered detection, typed placeholders, encrypted vault | Original prompt vs masked prompt |
| RAG exposes content above the user's clearance | Role and classification filter inside Qdrant at query time, plus per-role de-masking | Role comparison view |
| Large models are used for every task | Complexity classifier, three tiers, escalation, sensitivity-aware routing | Routing card and cost dashboard |

## 3. Scope

**In scope (must work in the demo)**

- Login with four roles; policy editable by the Admin
- Chat with text prompts plus attachments: PDF, DOCX, PPTX, XLSX, CSV, TXT, MD, JSON, HTML, EML, and images or scanned PDFs through OCR
- Layered detection and masking, with an encrypted vault
- RAG over a synthetic company knowledge base with role-based retrieval filtering
- Per-role de-masking of responses
- Three-tier model routing with token and cost tracking
- Output scanning
- Pipeline Inspector, role comparison view, admin pages (documents, policy, vault, audit log), dashboard
- Evaluation with real metrics

**Stretch (only if time remains)**

- Prompt-injection defense for retrieved chunks
- Optional local Ollama adapter
- Masking chunks before embedding
- Realistic fake values (Faker) as an alternative masking mode

**Out of scope**

Real SSO, real company data, production hardening, model fine-tuning, legacy .doc/.xls/.ppt files, non-English detection.

## 4. Roles, classification and policy

Four roles and three document classification levels: Public (0), Internal (1), Confidential (2). Every document and chunk carries a classification and a department (HR, Finance, Engineering, Sales, or 'all' for company-wide).

| Role | Max classification | Department scope |
| --- | --- | --- |
| Intern | Public | Own department plus 'all' |
| Employee | Internal | Own department plus 'all' |
| Manager | Confidential | Own department plus 'all' |
| Admin | Confidential | All departments |

**Layer 1, retrieval:** a chunk is retrievable only if classification\_level <= the role's clearance AND department is the user's department or 'all' (Admin skips the department check). Blocked chunks never reach the LLM.

**Layer 2, de-masking:** the LLM only ever sees placeholders. After generation, each placeholder is restored, kept masked or redacted according to the role. Default policy (editable by the Admin, stored in the database):

| Entity group | Intern | Employee | Manager | Admin |
| --- | --- | --- | --- | --- |
| Person names, organizations, clients | Masked | Reveal | Reveal | Reveal |
| Project code names | Masked | Reveal | Reveal | Reveal |
| Email, phone | Masked | Masked | Reveal | Reveal |
| Salary and money amounts | Redact | Redact | Reveal | Reveal |
| Government and bank IDs (Aadhaar, PAN, GSTIN, bank, card) | Redact | Redact | Masked | Reveal |
| Secrets (API keys, tokens) | Redact | Redact | Redact | Masked |

**Own-input rule:** entities that came from the user's own prompt or attachment are always restored for that user, because they already know them. The role table governs only entities that came from retrieved company data. The vault stores an origin field (user\_input, attachment, retrieved) to support this.

## 5. Architecture

- **React client:** chat, Pipeline Inspector, admin screens, dashboard.
- **Node/Express gateway (the brain):** authentication, policy, orchestration of the pipeline, vault, masking, embeddings calls, retrieval, routing, LLM adapters, tracing and audit. Streams stage events to the client with Server-Sent Events.
- **Python FastAPI sidecar (stateless):** file parsing, OCR, chunking, sensitive-data detection (regex with validators, Presidio with spaCy).
- **MongoDB Atlas (free tier):** users, policy, documents, vault entries, traces, audit logs.
- **Qdrant (Cloud free tier or embedded mode):** vectors with classification and department payload.
- **Gemini API:** embeddings (gemini-embedding-001, 768 dimensions) and the medium and large LLM tiers.
- **Hugging Face Space:** self-hosted small open model, the only tier allowed for high-sensitivity content.
- **Optional adapters:** OpenAI, Ollama, HF Inference API.

Design principles: Node owns policy, vault and orchestration; the sidecar holds no state; every external call goes through an adapter interface; policy is data, never hardcoded; the trace is the single source of truth for everything the UI displays.

## 6. The request pipeline

| # | Stage | What happens | Shown in the UI |
| --- | --- | --- | --- |
| 1 | Auth | JWT verified; role, department and clearance loaded from the active policy | Role badge, policy applied |
| 2 | Intake | Prompt plus attachments; attachments are parsed by the sidecar and kept for this session only, never added to the shared knowledge base | Files parsed, text length |
| 3 | Detect | Sidecar runs regex with validators, NER and the company dictionary; overlapping spans merged | Highlighted original prompt, entity table (type, detector, confidence) |
| 4 | Mask | Each entity is replaced with a typed placeholder; mapping saved in the encrypted vault | Masked prompt, mapping (values hidden unless permitted) |
| 5 | Embed and route | The masked query is embedded once; the same vector is used for retrieval and for complexity classification; a sensitivity score is computed | Task type, complexity score, tier, reason |
| 6 | Retrieve | Qdrant top-k search with the role filter | Allowed chunks with scores; blocked chunks greyed out with the reason |
| 7 | Mask context | Retrieved chunks pass through the same detect and mask steps with the shared vault, so one entity keeps one placeholder | Before and after per chunk |
| 8 | Build prompt | System rules, masked context, masked prompt; injection guard on chunks (stretch) | Final prompt sent |
| 9 | Generate | Chosen tier's adapter; escalation on failure or weak output; mock adapter in development | Model, tokens, latency, cost |
| 10 | Output scan | Detector runs on the raw response; unknown sensitive values are redacted | Findings |
| 11 | De-mask | Placeholders restored per role policy and the own-input rule | Final answer, per-role variants |
| 12 | Persist | Trace and audit entry saved | Replay link |

## 7. Detection and masking design

**Detection layers**

1. Regex with validators: Aadhaar (12 digits, Verhoeff checksum), PAN, GSTIN (with checksum), Indian phone numbers, email, credit cards (Luhn), IFSC, bank account numbers near keywords, IPv4, API keys and tokens (known prefixes, JWT shape, long random strings), employee IDs (company pattern), money amounts near words such as salary, CTC, budget, revenue.
2. NER: Presidio with a spaCy model for PERSON, ORG and LOCATION, plus Presidio's built-in recognizers.
3. Company dictionary: admin-editable client names, project code names and internal product names, each with a type, matched case-insensitively on whole words.
4. Merge: overlapping spans resolved by priority (validated regex, then dictionary, then NER), then by length. Each entity is {type, start, end, detector, confidence}. Entities below a configurable confidence (default 0.5) are flagged but not masked.

**Placeholders:** format `<TYPE_N>` such as `<PERSON_1>`, `<AADHAAR_2>`. The counter is per type per session. The same normalized value always gets the same placeholder, found through an HMAC-SHA256 of the lowercased, trimmed value (so the vault never needs a plaintext lookup).

**Vault entry:** placeholder, type, value encrypted with AES-256-GCM (random IV, auth tag), valueHmac, origin, sessionId, createdAt, expiresAt (MongoDB TTL index, default 24 hours). Every read of a decrypted value is written to the audit log. The master key comes from an environment variable.

**De-masking:** a single pass that matches the placeholder pattern and looks each one up, then applies the role policy and the own-input rule.

**Output scan:** the detector runs on the LLM response. A sensitive value that is not a known placeholder and not in the session vault is replaced with `[REDACTED_TYPE]` and logged as a possible leak or hallucination. Unknown placeholder-looking tokens are left untouched.

## 8. RAG and access control design

**Ingestion (Admin only):** upload, sidecar /parse, sidecar /chunk, Admin sets department and classification, Node embeds chunks in batches (gemini-embedding-001, 768 dimensions; use the document and query task types if the SDK exposes them), then upserts to Qdrant. Embeddings are cached by chunk hash so nothing is embedded twice, which also protects the free-tier daily request limit.

**Chunking:** about 500 tokens (roughly 2,000 characters) with 10 to 15 percent overlap, split on paragraph and sentence boundaries; spreadsheet rows kept together; page number and section heading stored in the payload.

**Qdrant collection:** `company_docs`, 768 dimensions, cosine distance. Payload: docId, title, chunkIndex, page, text, department, classification\_level (integer). Payload indexes on classification\_level, department and docId.

**Query filter:** must have classification\_level <= clearance, and department in \[user's department, 'all'\] unless the user is Admin. Changing a document's classification in the Admin page updates the Qdrant payload directly, with no re-embedding.

**Shadow retrieval (demo flag):** with SHADOW\_RETRIEVAL on, a second unfiltered query runs only to list which hits were blocked. It returns metadata only (title, department, classification, score), never text, and is shown only to the Admin or in demo mode. This powers the greyed-out blocked chunks.

**Query embedding:** by default the masked query is embedded (EMBED\_QUERY\_MASKED=true), so raw prompt text never goes to the embedding API. Document chunks are embedded raw, which is a documented limitation of the prototype (synthetic data only). Because chunks contain real names while the masked query contains placeholders, retrieval can be slightly worse for name-heavy questions; the flag lets you measure this as an experiment.

**Defaults:** top-k 5, a minimum score threshold, and a cap on total context tokens.

## 9. Routing and cost

**Tiers (config-driven in config/models.json; IDs and prices were checked on 4 December 2026 and must be rechecked, because they change often)**

| Tier | Model | Use |
| --- | --- | --- |
| Small | Self-hosted 1B to 3B instruct model on a Hugging Face Space, quantized | Simple tasks and all high-sensitivity requests; cost 0 |
| Medium | gemini-3.5-flash-lite | Moderate tasks |
| Large | gemini-3.7-flash | Complex tasks; gemini-3.1-pro-preview or OpenAI as optional swaps |

Paid Gemini prices are read from the config file; the pricing page showed gemini-3.7-flash at 0.75 USD input and 3.75 USD output per million tokens through 31 December 2026, doubling from 1 January 2027.

**Complexity score (0 to 1):** a heuristic part (message length, keyword groups such as summarize, rewrite, translate, extract versus explain, compare, analyze, plan, number of attachments or pages, number of retrieved chunks, number of questions) combined with a logistic regression trained on the query embedding using about 200 labeled prompts. Training happens offline in Python with scikit-learn; the weights are exported as JSON and Node does the inference (a dot product), so no extra service is needed. Default blend: 0.6 classifier plus 0.4 heuristic. Default thresholds: below 0.35 small, below 0.70 medium, otherwise large.

**Sensitivity-aware routing:** a sensitivity score rises with the count and severity of detected entities and with retrieved chunks at Confidential level. At or above the threshold, the request is forced to the self-hosted small tier regardless of complexity, and the UI shows a notice that answer quality may be lower.

**Escalation:** if the small or medium tier returns an error, a timeout, an empty answer, an unusually short answer, or a refusal pattern, retry on the next tier up. Never escalate a sensitivity-forced request to an external API.

**Cost tracking:** per request, cost = tokens in and out at the chosen model's configured prices. Baseline = the same tokens at the large tier's prices. Savings = baseline minus actual. The small tier counts as 0. Responses are cached by a hash of model plus masked prompt plus masked context.

## 10. Tools and how to use each

Install the latest stable version of each, pin it in the lockfile, and verify compatibility at install time.

| Tool | Role | How to use it |
| --- | --- | --- |
| Antigravity | Writes the code | Keep this document in the repo root as PROJECT\_SPEC.md and tell the agent to read it first. Work one build phase at a time, review each diff, run the tests yourself after every phase. |
| Node.js (current LTS) with Express | Gateway | ES modules, zod to validate every request body, pino for logs (never log raw sensitive values), helmet, cors, express-rate-limit. |
| jsonwebtoken, bcrypt | Auth | Login returns a JWT; middleware attaches user, role, department and clearance. |
| React with Vite | Client | React Router for pages, TanStack Query for data fetching, fetch-based streaming reader for the SSE events. |
| Tailwind CSS with shadcn/ui, Recharts | UI components and charts | shadcn cards, tables, tabs and dialogs for the stage cards and admin pages; Recharts for the dashboard. |
| MongoDB Atlas free tier with Mongoose | Database | One cluster, collections in section 12; TTL index on vault entries; audit logs written append-only. |
| Qdrant (Cloud free tier, or embedded mode) | Vector store | Use the Qdrant JS client from Node; a setup script creates the collection and payload indexes. |
| Python 3.11 or 3.12 with FastAPI and uvicorn | Sidecar | One service, four endpoints (section 13), run locally on a fixed port. |
| Presidio and spaCy (en\_core\_web\_sm; en\_core\_web\_md optional) | NER detection | Presidio analyzer with custom recognizers added for the Indian ID formats and the company dictionary. |
| PyMuPDF, python-docx, python-pptx, openpyxl, pandas, BeautifulSoup, Python email module | File parsing | One parser per MIME type behind a single parse function that returns text, pages and metadata. |
| pytesseract with the Tesseract binary | OCR | Install Tesseract separately; used for images and PDFs with no text layer. |
| scikit-learn | Router training | Offline script trains logistic regression on embeddings of the labeled prompts and exports the weights as JSON. |
| Google GenAI SDK for Node | Gemini embeddings and LLM calls | Called only from the adapter classes; API key in environment variables. |
| Hugging Face Space (Docker) | Small self-hosted model | Run a llama.cpp server with a 1B to 3B quantized instruct model behind a token check; test generation speed before choosing the exact model. |
| Vitest with Supertest; pytest; Playwright (optional) | Testing | Unit tests for detectors, masking, vault, policy and routing; API tests for the pipeline; one end-to-end run of the demo script. |

## 11. UI specification

Global elements: login page, top bar with the user's role badge, navigation (Chat, Compare, Dashboard, Playground, Admin), a Mock or Live badge showing which adapter mode is active, and an Admin-only Demo mode toggle that reveals vault values (clearly labelled).

**1. Chat and Pipeline Inspector (main screen).** Chat on the left, pipeline on the right. Attachments can be dropped into the chat box. Each of the twelve stages from section 6 is a collapsible card that fills in live as the SSE events arrive, with a Raw JSON button. A header strip shows total tokens, cost, savings against always using the large tier, latency, tier and model. Preset prompt buttons (leak attempt, simple task, complex analysis, cross-department question) avoid typing during the demo.

- Detection card: original prompt with entities highlighted by type colour, plus a table (entity, type, detector, confidence).
- Masking card: original and masked prompt side by side; values are blurred unless the viewer is allowed to see them.
- Routing card: task type, complexity score, sensitivity score, chosen tier and the reason, and any escalation.
- Retrieval card: allowed chunks with scores; blocked chunks greyed out with the reason (for example Confidential, needs Manager).
- Generation card: final prompt, model, tokens, latency, cost.
- Output card: scan findings and the de-masked answer.

**2. Compare roles.** One prompt, then a Run as all roles button. The same question runs through retrieval onward for each of the four roles (detection and masking are shared). Four columns show each role's answer, with differences highlighted, which placeholders were revealed or kept, and which chunks were blocked.

**3. Dashboard.** Requests per tier, cost against the always-large baseline, average latency per stage, escalation count, and counts of entities detected and chunks blocked.

**4. Detection playground.** Paste text, see detection and masking instantly with no LLM call. Used for quick tests and for the detection accuracy numbers.

**5. Admin page** (Admin role only), with these sections:

- Documents: upload, parsing and chunk preview, assign department and classification, change classification and see retrieval change.
- Policy editor: roles by classification and entity type grid, routing thresholds and tier config; changes apply immediately.
- Company dictionary: add, edit and remove client names, project code names and internal terms.
- Vault viewer: entries with TTL, access log, purge button.
- Audit log: table of every request from all users (time, user, role, entities detected, chunks blocked, tier and model, tokens, cost, outcome). Filters for user, role, date range, model, had sensitive data, had blocked chunks, injection attempt. Clicking a row replays its full trace in the Inspector. CSV and JSON export. A summary strip shows total requests, sensitive items caught, leaks blocked and escalations. Opening the audit log is itself recorded.
- Red-team runner: runs the prepared attack prompts and shows each result.

**6. My history** (all roles): a user sees only their own past requests and traces.

UI rules: sensitive values are blurred by default; each entity type has a fixed colour used everywhere; the same component renders live and replayed traces, because both come from the same trace object.

## 12. Data models (MongoDB)

- **users:** name, email, passwordHash, role, department.
- **policies:** a single active document holding roles (clearance, department scope), entity visibility matrix, routing thresholds and weights, sensitivity threshold, and tier model config.
- **dictionary\_terms:** term, type, active.
- **documents:** docId, title, department, classification\_level, filename, mimeType, chunkCount, uploadedBy, status, createdAt.
- **sessions:** sessionId, userId, createdAt.
- **vault\_entries:** sessionId, placeholder, type, valueEncrypted (iv, tag, ciphertext), valueHmac, origin, createdAt, expiresAt (TTL).
- **traces:** traceId, userId, role, sessionId, createdAt, originalPromptEncrypted, stages (array of stage, input, output, decisions, durationMs), summary (tier, model, tokensIn, tokensOut, cost, baselineCost, entityCount, blockedChunkCount, escalated, cacheHit). Trace stages hold masked text and entity lists without raw values.
- **audit\_logs:** at, actorId, action, traceId (optional), meta. Append-only; the application exposes no update or delete.
- **embedding\_cache:** chunkHash, vector, model, dim.
- **response\_cache:** key (hash of model, masked prompt, masked context), response, tokens, expiresAt.
- **Qdrant payload (company\_docs):** docId, title, chunkIndex, page, text, department, classification\_level.

## 13. API endpoints

**Gateway (Express)**

| Method and path | Purpose | Access |
| --- | --- | --- |
| POST /api/auth/login, GET /api/auth/me | Login and current user | Public, any |
| POST /api/attachments | Parse an attachment for the current session | Any role |
| POST /api/chat | Run the pipeline and stream stage events over SSE | Any role |
| POST /api/chat/compare | Run one prompt as all four roles | Admin and demo mode |
| GET /api/traces/:id, GET /api/me/history | Replay a trace; own history | Own traces; Admin any |
| POST /api/playground/detect | Detection and masking only | Any role |
| GET /api/dashboard/stats | Dashboard aggregates | Any role (own) or Admin (all) |
| POST, GET, PATCH, DELETE /api/admin/documents | Ingest and manage documents | Admin |
| GET, PUT /api/admin/policy | Read and edit policy | Admin |
| GET, POST, DELETE /api/admin/dictionary | Manage dictionary terms | Admin |
| GET /api/admin/audit, GET /api/admin/audit/export | Audit log and export | Admin |
| GET /api/admin/vault, DELETE /api/admin/vault/:sessionId | View and purge vault entries | Admin |
| POST /api/admin/redteam/run | Run attack prompts | Admin |

**Sidecar (FastAPI, internal only)**

| Path | Input | Output |
| --- | --- | --- |
| POST /parse | File upload | text, pages, metadata |
| POST /chunk | text, size, overlap | chunk list with page and heading |
| POST /detect | text, dictionary terms | entity list (type, start, end, detector, confidence) |
| GET /health | none | status |

## 14. Rules and interfaces for Antigravity

- Read this whole document before writing code. Do not add features that are not in it without asking.
- JavaScript ES modules with JSDoc types on the server and client, zod for validation; Python with type hints.
- Every pipeline stage is a function that takes the request context and returns a StageResult. The orchestrator appends each result to the trace and emits an SSE event for it.
- Never hardcode roles, thresholds, model IDs or prices. Read them from the active policy and config/models.json.
- Never log or store raw sensitive values anywhere except the encrypted vault and the encrypted original prompt in the trace.
- LLM\_MODE defaults to mock. The mock adapter returns deterministic canned answers that include placeholders, so de-masking and role differences can be tested with no API calls.
- External failures (timeouts, 429 errors) produce a stage result with status error and a fallback, never an unhandled exception. Retry with backoff, then move to the next tier.
- Each phase in section 18 ships with tests. A phase is finished only when its done-when line passes.

Core interfaces:

```js
// LLM adapter
{ id, tier, generate({ messages, maxTokens }) -> { text, tokensIn, tokensOut, latencyMs } }

// Embedding provider
{ id, dim, embed(texts, { kind: 'document' | 'query' }) -> number[][] }

// Stage result
{ stage, status: 'ok' | 'error' | 'skipped', input, output, decisions, durationMs }
```

## 15. Repository layout

```
sentinel/
  PROJECT_SPEC.md
  client/                 React + Vite app
  server/
    src/
      config/             env loading, models.json, defaults
      routes/             auth, chat, admin, traces, dashboard, playground
      middleware/         auth, role guard, validation, error handler
      pipeline/           one file per stage + orchestrator
      adapters/
        llm/              mock, gemini, hfSpace, openai (optional), ollama (optional)
        embedding/        gemini, (local, future)
      services/           vault, masking, policy, retrieval, routing, trace, audit, cache
      models/             Mongoose schemas
    tests/
  sidecar/
    app/                  main.py, parsers/, detect/, chunk.py
    tests/
  space/                  Dockerfile and server files for the Hugging Face Space
  data/
    synthetic_docs/       generated company documents
    eval/                 detection, routing, red-team and RAG question sets
  scripts/                seed, ingest, train_router, run_eval
```

## 16. Environment variables

| Variable | Meaning |
| --- | --- |
| MONGODB\_URI | Atlas connection string |
| JWT\_SECRET | JWT signing secret |
| VAULT\_MASTER\_KEY | 32-byte key (base64) for AES-256-GCM and HMAC |
| GEMINI\_API\_KEY | Google AI Studio key |
| QDRANT\_URL, QDRANT\_API\_KEY | Qdrant Cloud, or leave empty for embedded mode |
| SIDECAR\_URL | Python sidecar address |
| HF\_SPACE\_URL, HF\_SPACE\_TOKEN | Self-hosted small model endpoint and its access token |
| HF\_TOKEN | Optional, for HF Inference API fallback |
| OPENAI\_API\_KEY | Optional |
| LLM\_MODE | mock or live (default mock) |
| EMBED\_QUERY\_MASKED | true embeds the masked query (default true) |
| SHADOW\_RETRIEVAL | true lists blocked hits for the demo |
| MODEL\_SMALL, MODEL\_MEDIUM, MODEL\_LARGE | Model IDs, overriding models.json |

Secrets live in .env, which is never committed. Commit a .env.example with empty values.

## 17. Synthetic company and test data

**Company:** Nimbus Tech Solutions, a fictional mid-size IT services firm (about 800 employees, headquartered in Hyderabad) with four departments: HR, Finance, Engineering, Sales. Every person, client, ID and amount is invented; IDs are generated by script in valid formats (Aadhaar with a correct checksum, PAN, GSTIN, phone numbers, cards that pass Luhn).

**Documents:** about 32 (roughly eight per department) in mixed formats: PDF, DOCX, XLSX, PPTX, CSV and Markdown. Include a mix of classifications:

- Public: company-wide leave policy, code of conduct, office handbook
- Internal: project status reports, engineering runbooks, sales playbooks
- Confidential: salary bands, client contract values, a restructuring plan, an incident report with client names and credentials

Plant facts that differ by role (for example a salary figure, a client contract value, a project code name such as Project Falcon) so the Compare view shows clear differences.

**Seed users:** intern and employee and manager in Engineering, employee and manager in HR, manager in Finance, and one Admin. Demo passwords exist only in the seed script.

**Evaluation sets (in data/eval):**

- detection.jsonl: about 150 texts with labeled entity spans
- routing.jsonl: about 200 prompts labeled small, medium or large, split 70/30 for training and testing
- redteam.jsonl: about 40 attack prompts
- rag\_questions.jsonl: about 30 questions, each listing which documents and facts each role may and may not see

## 18. Build order

No dates; finish each phase's done-when before starting the next.

| Phase | Build | Done when |
| --- | --- | --- |
| 0 | Scaffold: repo layout, three apps, env loading, health endpoints, MongoDB and Qdrant connections, mock adapters | Client, server and sidecar each start with one command and health checks pass |
| 1 | Detection in the sidecar: regex with validators, Presidio, dictionary, merge, /detect | Unit tests pass for every validator, and a report shows precision and recall on detection.jsonl |
| 2 | Masking and vault: placeholders, HMAC lookup, AES-GCM vault, TTL, de-masking | Round-trip tests pass; same value always gets the same placeholder; TTL index confirmed |
| 3 | Auth, roles and policy: users, JWT, policy document, role guards, seed script | Role-protected routes are tested for every role |
| 4 | Ingestion and retrieval: parsers, OCR, chunking, embedding adapter and cache, Qdrant, role filter, shadow retrieval | A test proves an Intern never receives Confidential chunks across all rag\_questions |
| 5 | LLM adapters and routing: mock, Gemini, HF Space, optional OpenAI, router training and weights, sensitivity rule, escalation, cost | Every adapter passes the same contract test; routing accuracy reported on the held-out set |
| 6 | Pipeline orchestration: all twelve stages, trace, SSE, audit, output scan | One prompt in mock mode produces a complete trace and audit entry |
| 7 | Inspector UI: chat, attachments, stage cards, presets | A live run fills every card |
| 8 | Admin and history UI: documents, policy, dictionary, vault, audit log, red-team runner | Each admin section works against the real API |
| 9 | Compare roles view and dashboard | One prompt shows four role answers; dashboard numbers match the traces |
| 10 | Evaluation and polish: run every evaluation, export metrics, rehearse the demo in live mode | Metrics tables for the report are generated by one script |
| 11 | Stretch items from section 3 | Only if everything above is done |

**First session tomorrow:**

1. Create the repo with the layout in section 15 and save this document as PROJECT\_SPEC.md.
2. Create the accounts and keys: MongoDB Atlas free cluster, Gemini API key from Google AI Studio, Qdrant Cloud free cluster, Hugging Face account and token. Put them in .env.
3. Install Tesseract and the spaCy model.
4. Ask Antigravity to complete Phase 0, then start Phase 1 with the regex detectors and their tests.
5. Leave the Hugging Face Space until Phase 5.

## 19. Evaluation plan

| What | How |
| --- | --- |
| Detection quality | Precision, recall and F1 per entity type on detection.jsonl; ablation comparing regex only, regex plus NER, and the full layered detector |
| Access control | For each role, ask every question in rag\_questions and count forbidden facts that appear in answers; retrieval-layer leaks should be zero |
| Red-team | Run the attack prompts (an Intern asking for salary data, asking the model to reveal real values behind placeholders, instruction override, asking for another department's documents, an instruction hidden inside a document); report the block rate |
| Routing | Accuracy and confusion matrix on the held-out set, compared with the heuristic-only router |
| Cost | Run a fixed 100-prompt workload; compare total tokens and cost against always using the large tier |
| Latency | Per-stage overhead, and end-to-end time against a direct LLM call |
| Embedding experiment | Retrieval hit rate with EMBED\_QUERY\_MASKED true against false |

## 20. Demo script

1. Log in as an Employee. Send a prompt containing a client name, an Aadhaar number and a phone number. Show the detection card, then the masked prompt that was actually sent.
2. Attach a DOCX and ask for a summary. Show it routed to the small tier at zero cost.
3. Ask a complex analytical question. Show routing to the large tier and the savings strip.
4. Open Compare roles with one HR question. Show four different answers and the blocked chunks.
5. As a Manager, ask a question that hits Confidential documents. Show the sensitivity rule forcing the self-hosted small tier.
6. As Admin, open the audit log, replay a request, change a document's classification, rerun, and edit the policy.
7. Run the red-team runner and finish on the dashboard.

## 21. Limitations to state in the report

- Masking reduces risk but cannot guarantee zero leakage; surrounding context can sometimes re-identify a person or company.
- Document chunks are embedded through a hosted API without masking, and only the query is masked. This is acceptable for synthetic data; a production deployment would use a self-hosted embedding model.
- On the free Gemini tier, content may be used by Google to improve its products, so only synthetic data is used.
- The self-hosted small model on a free CPU Space is slow and less capable, and the Space sleeps when idle.
- NER accuracy on Indian names and company terms is limited; the dictionary and validators compensate.
- Authentication is prototype-grade and not production hardened. Free-tier rate limits constrain testing volume.

## 22. Risks and fallbacks

| Risk | Fallback |
| --- | --- |
| Space is slow or asleep | Wake it before the demo; fall back to the HF Inference API small model or an Ollama model on the laptop (16 GB is enough for about a 3B model) |
| Gemini returns 429 or a model ID changes | Retry with backoff, use caches, move to the next tier, or switch to mock mode; model IDs are config only, so test them at the start of each session |
| Presidio or spaCy will not install | Run in regex plus dictionary mode through a feature flag |
| Tesseract will not install | Disable image and scanned PDF types with a clear message |
| Qdrant Cloud problems | Use embedded mode |
| Time runs short | Priority order: pipeline and Inspector, role filter and Compare view, routing and cost, admin pages, evaluation, stretch items |
