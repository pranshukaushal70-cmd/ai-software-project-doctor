# Verification status

What has been verified, phase by phase, with the dates of the end-to-end checks. The current totals are in the
[README](../README.md#verification-status); how to run each suite is in [testing.md](testing.md).

## Live integration and final local checks (2026-12-20)

Using the existing authorized Gemini credential in an isolated local E2E stack, with a three-attempt per-process cap
for the source-repair run. No key was emitted in logs or committed.

| Check | Result |
|---|---|
| Public GitHub | Playwright cloned and analysed `octocat/Hello-World`; analysis completed and indexed the actual README. |
| Repository lifecycle | The focused API E2E spec passed 3/3: malicious ZIP failure/retry/history, repository deletion, and logout/session revocation. |
| Live Gemini test-only change | Gemini 3.5 Flash-Lite returned an evidence-validated plan and a validated patch scoped to `test/math.test.js`. After approval, Docker sandbox ran `npm test`, network disabled: 2 passed, 0 failed. |
| Live Gemini source repair | On the deliberately failing `tiny-node-failing` fixture, the validated patch changed `src/math.js` from `return a + b` to `return a - b`. After approval, Docker sandbox ran `npm test`, network disabled: 2 passed, 0 failed. No product source was changed by the generated patch. |
| Patch/report retrieval | Authenticated live patch download returned 200 (`text/x-diff`). A run report exported as Markdown and JSON; both returned 200. |
| Current unit suite | 947 passed, 4 skipped; 80 files (one whole file skipped). The four real Docker tests were separately executed in the 23-test sandbox suite. |
| Typecheck, lint, build | Workspace TypeScript checks passed. Root `lint` aliases typecheck (no separate lint engine is configured). Production build passed, including all 24 static pages; fonts downloaded at build time. |
| Local host | The main app returned 200 on `localhost:3000` and `/api/health`; the production worker was rebuilt from current source and started. |

The full deterministic Playwright results remain sandbox off 34 passed / 4 skipped and sandbox on 37 passed / 1 expected
skip; the new lifecycle file adds 3/3. The E2E containers were stopped without removing their PostgreSQL, Redis or
workspace volumes. Railway was not deployed; its hosting requirements and limits are in [deployment.md](deployment.md).

## Production shared-storage preparation (2026-12-20)

| Check | Result |
|---|---|
| Local and S3-compatible artifact contract | 6 tests passed: bounded local CRUD, invalid key rejection, signed S3-compatible PUT/HEAD/GET/LIST/DELETE, size limits, independent worker access, and HTTPS enforcement for remote endpoints. No real bucket or provider credentials were used. |
| Storage integration regression | 7 targeted files, 36 tests passed across storage, archive materialization, analysis pipeline, retention cleanup, web upload retention, repository ownership/lifecycle, and worker health. |
| Compose validation | Root Compose and `docker-compose.sandbox-worker.yml` both passed `docker compose config --quiet` using placeholder values; this validates YAML/interpolation only, not container startup or host isolation. |
| Workspace typecheck | `npm.cmd run typecheck` completed successfully across all workspaces, including `@pd/storage`, web, worker, and e2e. |
| Production web build | Latest `npm.cmd run build` passed; Next.js compiled all routes and generated all 24 static pages. The storage adapter's runtime workspace path no longer triggers whole-project tracing. |
| Production dependency audit | `npm.cmd audit --omit=dev --offline --json` exited 0 with 0 production advisories (284 production dependencies). |
| Whitespace check | `git diff --check` passed; Git printed only existing LF/CRLF normalization warnings. |

Production S3 and the Linux sandbox host remain unverified because no provider bucket,
Railway project, or external host was available. Keep `ZIP_UPLOADS_ENABLED=false` and
`SANDBOX_ENABLED=false` in production until the staged checks in [deployment.md](deployment.md)
are completed. The worker Docker socket is never added to the public web service.

## Brand-link fix (2026-10-19)

PR #17 (`13f9d59`, merged as `e39fe7e`): the logo in the signed-in header (`app/(app)/layout.tsx`) linked to
`/dashboard`; it now links to the landing page (`/`), like the logo on the landing, sign-in, sign-up and 404 pages. Local
runs on the change before it was committed (the files were byte-identical to the commit), without Docker, a database or
any real AI request; dates in UTC.

| Check | Result |
|---|---|
| `apps/web/test/brand-link.test.ts` (new) | 2 of 2 passed: in the signed-in header the logo's `href` is `/` and a click hands `/` to the router; the landing, sign-in, sign-up and 404 pages also link to `/` |
| `npm test` | 66 test files passed, 1 skipped; **862 tests passed**, 0 failed, 4 skipped (866; the real-Docker sandbox tests, not run): the frontend refresh's 860 plus the 2 new tests |
| `npm run typecheck`, `npm run build`, `git diff --check` | Typecheck clean for all workspaces; the production build passed (22 pages); no whitespace errors |
| Manual check on the local app (web container on port 3000), before the commit | The logo leads to the landing page from inside the app; a smoke test of authentication, repository analysis, planner, reports and responsive layout was reported as passing. The planner's AI provider was not recorded, so this is not a real-model check |
| GitHub CI | All four jobs passed on the PR (`13f9d59`) and on the merge commit on `main` (`e39fe7e`) |

Not run for this change: the real-Docker sandbox tests and the end-to-end suite locally (both ran in CI), `npm audit`,
and any real-model request.

## Frontend refresh (2026-10-18)

Local runs on the `feat/frontend-refresh` branch, without any real AI request. The refresh changes only `apps/web`: the
animated landing page, a shared page header, empty states, notices and form styles, phone navigation, loading, error
and not-found pages, the light and dark palettes, UTC date display and accessibility fixes (see the
[README](../README.md#web-interface)). CI had not run on the branch when these results were recorded; all four CI jobs
later passed on PR #16 (`9e730c3`) and its merge commit on `main` (`f54ce6e`).

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint`, `npm run build`, `git diff --check` | Clean, all eleven workspaces; build succeeds (22 pages) |
| `npm test` | **860 passed**, 0 failed, 4 skipped (864; the real-Docker sandbox tests, not run). The refresh adds 30 tests in seven new files (the other 7 over the 823 recorded for `main` on 2026-10-15 came with PR #15): navigation active state, the shared state components and the error and not-found pages, avatar initials, scroll reveal never hiding content, the illustration's geometry, hit-testing, keyboard stepping and SVG fallback, UTC date formatting including a hydration test (server in UTC, browser in Asia/Kolkata: no mismatch), the New analysis lock icon, the Repositories status tiles as a labelled list, and one `<main>` with the `h1` on the landing, sign-in, sign-up and site-wide 404 pages |
| `npm audit` | 0 known vulnerabilities |
| End to end, full suite (38 specs), isolated compose stack (project `pd-e2e` on port 3002, model stub; never the demo stack) | Sandbox off: **34 passed**, 0 failed, 4 skipped (the sandbox-only repair specs, not run). Sandbox on: **not run** on this branch |
| Browser checks, headless Chromium, page loads only (66 checks) | Landing at 1440, 768 and 390 px in light and dark: one `h1` and `<main>`, no horizontal scrolling, illustration drawn and visible, no console errors. The illustration animates, follows the mouse, steps through nodes with the arrow keys (announced to screen readers) and holds one still frame with reduced motion. Keyboard focus visible on every landing tab stop; theme toggle switches the theme; signed-out `/dashboard` redirects to `/login`. Seven signed-in pages at three widths in both themes (42 checks): HTTP 200, one `h1` and `<main>`, no horizontal scrolling, no console errors; all nine analysis tabs render; report exports offered; unknown and malformed ids show the not-found page. 64 passed at first; one landing check sampled the illustration during its 0.7 s fade-in and passed on three re-checks; one failed (contrast, below) |
| Colour contrast (WCAG AA) | Dark theme: every checked pair passes (lowest 6.36:1). Light theme: the browser sweep found the primary colour below 4.5:1 for normal text (white on primary 4.23:1, primary text on the background 4.22:1; the light palette predated the refresh). **Fixed**: the light `--primary` is now `oklch(0.5 0.12 190)` (was `oklch(0.55 0.13 190)`); measured in headless Chromium from `globals.css`: white on primary **5.21:1**, primary text on the background **5.20:1**, on cards 5.34:1, on muted surfaces 4.84:1; every checked light and dark text pair now meets 4.5:1. The dark theme and the landing hero (always dark) are unchanged. Verified on the running demo stack after rebuilding only its web container: the served stylesheet has the new colour (`#00736f`), and on `/login` the rendered *Sign in* button measures 5.21:1 and the *Create an account* link 5.34:1 in the light theme (10.83:1 and 10.71:1 in dark), with no console errors. The isolated `pd-e2e` stack still runs the previous web image, and the end-to-end suite has not been re-run since this colour change |
| Demo stack after updating only its web container | Health check passed; worker, PostgreSQL, Redis, migrations, volumes and database row counts unchanged |

**Known behaviour.** Inside the signed-in app, a missing analysis or report shows the not-found page with HTTP 200, not
404: `app/(app)/loading.tsx` makes these pages stream, and once streaming has started Next.js keeps status 200 and adds
`<meta name="robots" content="noindex">` (documented in the Next.js `not-found` file convention). The page, its wording
and its links are correct; the API still returns 404 (`e2e/specs/api/analysis.spec.ts`, `reports.spec.ts`), and the
site-wide 404 page for unknown addresses returns 404. Restoring the status would mean removing the loading skeleton.

**Dates** are formatted in UTC and labelled (`Oct 18, 2026, 8:45 PM UTC`). Before, the analysis page formatted its
date in the server's time zone (UTC in the container) and again in the browser's, so the text differed and React
reported a hydration mismatch (error #418); viewers outside UTC now see UTC instead of their local time.

**Not verified:** the sandbox-on end-to-end specs and the real-Docker sandbox tests on this branch, a screen reader, an
automated accessibility scan, real phones and touch input, the error page under a real server failure, the loading
skeleton on a slow connection, and any real-model run since 2026-10-13.

## Real-model checks (2026-10-13)

Manual, single-shot checks with the Gemini API free tier, on isolated compose stacks (never the demo stack), with
`AI_MAX_REQUESTS` capping the worker's requests. No other provider was called.

| Model | What was checked | Result |
|---|---|---|
| `gemini-3.8-flash` (the configured default) | One plan on the uploaded `tiny-node` fixture (task: add `subtract`), sandbox off | **Plan verified**: completed, validation PASSED, confidence 0.95, 751 input / 1,421 output tokens, **217 s** (of the 300 s planner timeout) |
| `gemini-3.8-flash` | Plan and code edit (`maxIterations: 1`, tests approved with `repair: false`), sandbox on | **Not verified**: both plan requests were rejected with HTTP 503 `UNAVAILABLE` ("This model is currently experiencing high demand"), 24 minutes apart; no edit request was sent |
| `gemini-3.5-flash-lite` (set for the isolated stack only) | The same plan-and-edit task, sandbox on | **Plan and code edit verified**: plan completed in 6.3 s (validation PASSED, confidence 0.95, 760 / 1,162 tokens); the edit (980 / 488 tokens) changed only the planned files (`src/math.js` +6/−1, `test/math.test.js` +5/−1); the sandbox ran `npm test` without network: **3 of 3 passed**; the downloaded patch applied with `git apply` to a fresh copy of the fixture, and in a locked-down container (no network, read-only, unprivileged) the fixture's tests passed and a hidden assertion the model never saw (`subtract(5, 3) === 2`, `subtract(2, 5) === -3`, `add` and `multiply` unchanged) passed |

Requests: five Gemini generation requests in total (one `gemini-3.8-flash` plan; two `gemini-3.8-flash` plans rejected
with 503; one `gemini-3.5-flash-lite` plan and one edit). What remains unverified: code editing with
`gemini-3.8-flash`, real Anthropic and xAI requests, and the real-model benchmark. `GEMINI_THINKING_LEVEL` (added after
these checks) is covered by mocked tests only: the levels per model and the request field match Google's `generateContent`
documentation (REST example `"thinkingConfig": { "thinkingLevel": "low" }`), but no real request has used it yet.

**Earlier Anthropic attempts.** Two single-task attempts with `claude-opus-5-5` (2026-10-09 and 2026-10-10;
`clean-lib` fixture, tests off; local results in the git-ignored `benchmarks/results/local/`) failed at the planning
stage with "The AI provider returned an error (network).", the message for an SDK error without an HTTP status; no
tokens were recorded and no code-engine run started. The requests were attempted, but no Anthropic response has been
confirmed.

## Gemini thinking level and current totals (2026-10-14)

Local runs on the `feat/gemini-thinking-level` branch, without any real AI request:

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run build` | Clean, all workspaces; build succeeds |
| `npm test` | **823 passed**, 4 skipped (the real-Docker sandbox tests); 5 new tests cover `GEMINI_THINKING_LEVEL` (unset sends nothing; set is sent on plan and edit requests; every documented model and level accepted; unknown values, undocumented levels and models refused with clear errors) |
| `PD_DOCKER_TESTS=1 npx vitest run --project sandbox` | 23 of 23, including the 4 real-Docker integration tests; no containers or volumes left |
| End to end, full suite (38 specs), isolated compose stack (project `pd-m1`, model stub; never the demo stack) | Sandbox off: 34 passed, 4 skipped (the sandbox-only repair specs). Sandbox on: 36 passed, 1 skipped (the sandbox-off variant), 1 failed: `ui/app` "the demo analysis runs in the browser and every tab renders" met all its functional checks but failed its no-console-errors check on 8 × `net::ERR_NETWORK_CHANGED` (a host network change during the run); re-run alone, it passed |

## Final audit follow-ups (2026-10-08)

After the Phase 10 audit: `next` 16.3.6 → 16.4.0 and patched Prisma CLI dependencies (`npm audit`: 0 vulnerabilities;
the regenerated Prisma client is unchanged and migrations show no drift); rate-limit keys no longer come from
client-controlled headers without `TRUST_PROXY=true` (2 tests); README and [demo runbook](demo.md). `npm test`: **771
tests passing**, `npm run typecheck` clean, `npm run build` succeeds. The demo project's tests cannot pass in the
sandbox, even with the install step, because its lockfile is abbreviated (reproduced in the pinned Node image: `npm ci
--ignore-scripts` installs 9 packages, `npm test` exits 127); the runbook uses `e2e/fixtures/tiny-node` for the test run.

## Phase 10

At the end of Phase 10, `npm test` (Vitest, all workspaces): **769 tests passing**, plus 4 real-Docker sandbox tests that run only with
`PD_DOCKER_TESTS=1` (all passing on 2026-10-08); `npm run typecheck` is clean for all eleven workspaces and
`npm run build` succeeds.

| Area (Phase 10) | Tests |
|---|---|
| Health check (ok, degraded without details, missing Redis, hanging dependency) | 3 |
| Model stub against the real prompt builders and output schemas (request kinds, plan, determinism, scoped exact edits, redacted lines, scripted failures) and the e2e ZIP writer | 6 + 2 |
| Benchmark scorer (matching by rule, file and line span, duplicates, acceptable and out-of-scope findings, order independence, rates, aggregation, schema), agent-evaluation summary, fixtures valid, detection results reproduce the committed ones exactly | 9 + 1 + 2 |

**End to end (Phase 10, on 2026-10-08)**, automated with Playwright against the production images (compose: PostgreSQL 17,
Redis 7, migrate, web, worker, model stub; OSV.dev off), on Docker 29.8 (Linux engine): **33 of 33 specs passed** with the
sandbox off (the default deployment) and **33 of 33** with `docker-compose.sandbox.yml` (the fixture's `npm test` ran in a
sandbox container without network and passed; no sandbox containers or volumes left). Service logs contained no keys,
passwords, task text or patch content. Detection benchmark: precision 97.3 %, recall 97.3 % (36 of 37 planted issues, one
false positive; [results](../benchmarks/results/detection.md)). Planner/code-engine evaluation against the stub: 5 of 6 tasks
(the stub's planner picks the wrong file of the import cycle, as expected of a script). The real-model evaluation had not
been run by then (no API key was available); see [docs/benchmark.md](benchmark.md). Found and fixed by the end-to-end run:
the sandbox override enabled the sandbox only in the worker, so the web tier refused test execution; it now sets the
switches (never the socket) for the web tier too.

| Area (Phase 9) | Tests |
|---|---|
| Report building and storage: analysis (completed, failed, in progress), plan (approved, superseded, rejected), run (tests passed, failed, not run, skipped, awaiting approval, in progress, failed, cancelled, discarded), no secrets/evidence/code in snapshots, hostile content, Markdown escaping, determinism, de-duplication (also under a race), historical snapshots, ownership, list filters and pagination | 16 |
| Report API (generate, list, filters, pagination, latest, export; validation, 401/403/404/429, other users' reports) and report UI (sections, statuses, partial reports, security findings, escaping, large reports, list, empty and failure states) | 6 + 8 |
| Code engine: a cancel requested while changes are applied is honoured (bug found by the Phase 9 end-to-end check) | 1 |

**End to end (Phase 9, on 2026-10-03)** with the production build, the worker, PostgreSQL, Redis and Docker (sandbox and
install step enabled; local model stub, no API key): reports were generated for an analysis, for a plan before and after
its approval, and for runs whose tests passed (a dependency-free project: `npm test` exit 0 in the sandbox → `TESTS_PASSED`,
every chain step passed), failed (the demo: exit 127 → `TESTS_FAILED`), were cancelled, waited for approval (`PARTIAL`) and
were discarded (the earlier report kept its result, the new one says `DISCARDED`). Regenerating unchanged data returned the
same report; another user got 404 everywhere; cross-site and unauthenticated requests were refused. No report contained a
secret, code or a diff, and logs carried ids and outcomes only. The Reports pages passed in headless Chrome (list and filter,
detail sections, a diff loaded from the run, the "diff no longer stored" case, generation from the analysis page, Markdown
download, dark mode, 390 px, no console errors). Details: [docs/reports.md](reports.md).

| Area (Phase 8) | Tests |
|---|---|
| Run lifecycle and gated status changes (`@pd/shared`, `@pd/db`) | 6 + 8 |
| Rebuilding the analysed source (exact-commit fetch, size limit, hash verification), archive retention | 8 + 4 + 4 + 5 |
| Edit scope, context, validation, re-inspection, diffs verified with `git apply`, providers | 38 + 7 + 4 |
| Sandbox (configuration, command allowlist, container flags, driver) and real Docker (isolation probe, network only for install, Python image, timeout and clean-up) | 19 + 4 |
| Worker orchestration (start/execute jobs, repair, budgets, cancellation, forged jobs, controls, stale sweep) | 16 |
| Run API (full flow with the real engine, validation, auth/ownership/Origin/rate limit) and run UI | 5 + 8 |

**End to end (Phase 8, on 2026-10-03)** with the production build, the worker, PostgreSQL, Redis and Docker, the sandbox
enabled and a **local stub of the model API** (no API key was configured; the real provider code ran over HTTP with
scripted responses): the demo project was analysed and planned in the worker; the gates held (run before plan approval
409, other user 404, cross-site POST 403, install while disabled 409, patch before review 409); the run rebuilt and
verified the source, applied two changes, waited for approval, ran `npm test` in the sandbox without network, and went to
review; the downloaded patch applied with `git apply` to a pristine copy; discard removed it. The demo's planted password
never reached the model, logs contained no task text, code or keys, and no containers, volumes or workspaces were left.
The UI flow passed in headless Chrome (dark mode, 390 px, no console errors). Two problems found on the way were fixed (a
wasted repair round when dependencies were missing; the run timeline at 390 px). Details:
[docs/code-engine.md](code-engine.md#end-to-end-verification-2026-10-03).

| Area | Tests |
|---|---|
| Analyzer: repository intelligence (TS/JS/Python symbol extraction incl. CommonJS, default exports and `__all__`, malformed files, file roles, manifest and runtimes, untrusted version strings, secret files never read, ingestion of ignored/gitignored/binary/oversized/symlinked files, content hashing, imports escaping the root, internal/external/builtin/unresolved resolution, call resolution, cycles, PageRank, modules, importers/callers, file/symbol/module impact, depth limits, name-matched tests, unknown targets, keyword search) | 20 |
| Analyzer: practices (API endpoints for every supported framework, auth/validation/CORS/stack-trace/rate-limit rules, Prisma/SQL/SQLAlchemy schemas, auto schema sync, test counting, coverage reports incl. `coverage/`, CI, README/license/env vars/links, fingerprints) | 24 |
| Analyzer: scoring (penalties and caps, per-1,000-line dimensions, fixed penalties, duplication, applicability, security cap, triage exclusion, caveats, grades, weights) | 13 |
| Analyzer: dependencies, architecture, metrics, security, scanner, ZIP, clone | 53, 32, 31, 155, 18, 23, 7 |
| Worker: pipeline (fake Prisma and OSV.dev: ZIP upload, stages incl. `PRACTICES` and `INDEXING`, persisted score and repository index, OSV outage/disabled, demo project end to end, missing demo, triaged findings excluded from the score, retry clean-up) and row mapping (incl. index rows) | 10 + 17 |
| Web API: repository intelligence (manifest, modules, symbols, references, imports, impact, agent context; validation incl. path traversal, Origin check, 401/404 on every endpoint, unindexed analyses, graph cache) | 13 |
| Web API: analysis modules, triage, demo endpoint (auth, Origin check, rate limit, one demo repository per user, `scoreBreakdown` owner-only), services, HTTP helpers, session tokens | 13 + 7 + 4 + 20 + 7 + 7 |
| Web UI (server-rendered markup): Intelligence panel and impact view | 6 |
| Web UI (server-rendered markup): tabs incl. Practices, Health and Intelligence, Health and Practices panels, security, dependencies and architecture panels, graph layout | 10 + 7 + 8 + 8 + 6 + 6 |
| Shared: URL validation, schemas | 15 + 4 |

**End to end (Phase 6, on 2026-10-03)** against PostgreSQL 17 and Redis 7 with the production build and the worker: the
`20261004120000_repository_intelligence` migration applied with no schema drift; this repository (328 files) indexed to
1,115 symbols and 2,449 call references (1,805 resolved, including across workspace packages) with correct answers for
definitions, callers, importers and impact; a generated 2,701-file repository indexed to exactly the expected 17,500 symbols
and 7,700 internal imports (index built in 0.3 s; impact query 1.4 s cold, 0.16 s cached); the Intelligence tab worked in
headless Chromium (search, callers, impact graph, dark mode, 390 px); and the Phase 5 and earlier end-to-end checks passed
unchanged.

**End to end (Phase 5, on 2026-10-03)** against PostgreSQL 17 and Redis 7 in Docker with the production build and the
worker: the `20261003120000_practices_stage` migration applied with no schema drift (`prisma migrate diff`); the demo
project analysed through `POST /api/analysis/demo` passed every stage including `PRACTICES` and found the planted issues in
every category (with a live OSV.dev lookup); the score, breakdown and weights were persisted and served; triaging the open
high security findings excluded them from the next run's score; a ZIP upload, every analysis endpoint and cross-user
isolation (404) still worked; and the Overview, Practices and Health tabs, the dashboard score and the demo entry points
rendered in headless Chromium without console errors, in dark mode and at 390 px width without horizontal scrolling.
