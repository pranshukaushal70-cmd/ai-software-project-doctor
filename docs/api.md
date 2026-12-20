# API

## Repository lifecycle and session management (2026-12-18)

The existing response envelope, session authentication, same-origin mutation checks
and request IDs apply to these endpoints. Unknown/unowned resources return 404.

| Endpoint | Behavior |
|---|---|
| `POST /api/analysis` (JSON) | Existing `url`, `mode`; optional `branch` and full lowercase 40/64-character `commitSha`. Exact commit takes precedence. Nested GitLab groups supported. |
| `GET /api/repositories/:id/analyses?page=1&pageSize=50` | Owner-scoped newest-first analysis history; maximum page size 200; returns `repository`, `items`, `total`, `page`, `pageSize`. No source or patches. |
| `POST /api/analysis/:id/retry` | Failed analyses only; creates a new attempt and preserves history/commit selection. Returns 202 with `analysisId`, `status`. Missing retained ZIP: 409, upload again. |
| `DELETE /api/repositories/:id` | Permanently cascades owned data; active analyses/plans/runs: 409. Uploaded archive is removed, or cleanup is retried by the worker sweep. |
| `GET /api/auth/sessions` | Up to 100 active owner sessions with dates, browser details and `current`; no token/hash. `Cache-Control: no-store`. |
| `DELETE /api/auth/sessions` | Rate-limited revocation of the owner's other sessions, keeping this browser signed in. Returns `revoked` count. |

JSON bodies are bounded to 64 KiB. Multipart input is bounded by actual streamed
bytes to `MAX_UPLOAD_MB` plus 64 KiB overhead before form parsing; the file itself
still has the original limit. Invalid multipart is 400, oversized bodies 413.
Repository URLs reject credentials, custom ports, malformed escapes, query/fragment
and unsupported view paths. Git redirects are disabled. A commit SHA is verified by
the worker, not assumed valid because it passed the request schema.

All responses use one envelope:

```json
{ "success": true, "data": { } }
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [], "requestId": "…" } }
```

Mutating requests must send an `Origin` header matching the app origin. Authenticated routes use the `pd_session`
cookie. Every response includes `X-Request-Id`.

Error codes: `VALIDATION_ERROR` 400, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409,
`PAYLOAD_TOO_LARGE` 413, `UNSAFE_ARCHIVE` 422, `CLONE_FAILED` 422, `RATE_LIMITED` 429 (with `Retry-After`),
`INTERNAL_ERROR` 500.

## Auth

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/auth/signup` | `{ name, email, password }` (password ≥ 10 chars) | 201 `{ user }` + session cookie |
| POST | `/api/auth/login` | `{ email, password }` | `{ user }` + session cookie |
| POST | `/api/auth/logout` | none | `{ loggedOut: true }` |
| GET | `/api/auth/me` | none | `{ user }` |

## Repositories & analyses

| Method | Path | Notes |
|---|---|---|
| GET | `/api/repositories` | The user's repositories with their latest analysis |
| POST | `/api/analysis` | JSON `{ url, mode }` **or** multipart `file=<zip>, mode`. Returns 202 `{ analysisId, status: "queued" }` |
| POST | `/api/analysis/demo` | No body. Analyses the bundled demo project ([demo/README.md](../demo/README.md)) in a `DEMO` repository the user gets once; rate limited like other analyses. Returns 202 `{ analysisId, status: "queued" }` |
| GET | `/api/analysis/:id` | Status, stage, progress, scan summary (including `summary.practices` from analyzer 0.5.0 on), repository, `healthScore` (0–100) and `scoreBreakdown` (grade, weighted score, cap, every dimension with its weight, score and deductions, caveats). Both are `null` before analyzer 0.5.0 or until the analysis completes |
| GET | `/api/analysis/:id/files` | `?page=&pageSize=&kind=&sort=path|loc|complexity|duplication` paginated list with per-file metrics, or `?view=tree` for the nested tree |
| GET | `/api/analysis/:id/findings` | `?severity=HIGH,MEDIUM&category=&type=&path=&triage=all\|untriaged\|triaged&page=&pageSize=`. Most severe first; includes `facets` (counts by severity and type, scoped by `category`/`path`/`triage` but not by the severity/type filters). Each finding has `triage: { status, reason, updatedAt } \| null`; `triage` defaults to `all`, so triaged findings are listed unless `untriaged` is requested |
| PUT | `/api/analysis/:id/findings/:findingId/triage` | JSON `{ status: "EXPECTED" \| "IGNORED", reason? }` (reason ≤ 500 chars). Stores the decision for the analysis's repository and the finding's fingerprint; returns `{ triage }`. 404 if the analysis is not yours or the finding is not in it |
| DELETE | `/api/analysis/:id/findings/:findingId/triage` | Clears the decision; returns `{ cleared }` |
| GET | `/api/analysis/:id/dependencies` | `?ecosystem=npm,PyPI&scope=all\|direct\|transitive&dev=include\|exclude\|only&vulnerable=true\|false&unused=true\|false&q=&manifest=&sort=name\|ecosystem\|manifest&page=&pageSize=`. Returns `{ summary, dependencies, page, pageSize, total, facets: { ecosystem } }`; vulnerable rows carry `vulnerability: { severity, fixedVersion, advisories }` (from OSV.dev) when the package is among the most severe listed in `summary` |
| GET | `/api/analysis/:id/architecture` | `?view=modules\|files&module=<dir>&cycles=true\|false&limit=1–2000` (default 300; `module` and `cycles` apply to the files view). Returns `{ summary, view, nodes, edges, total, truncated }`: most connected nodes first, edges addressed by node `key` (`file:<path>` / `module:<dir>`) with `inCycle` |

### Repository intelligence (Phase 6)

All are scoped to one analysis (an immutable snapshot); get a repository's latest analysis from `GET /api/repositories`.
Each returns `indexed: false` (and empty results) for analyses made before analyzer 0.6.0. Paths are repository-relative
(`src/auth/authenticate.ts`); absolute paths, `..` segments and backslashes are rejected (400).

| Method | Path | Notes |
|---|---|---|
| GET | `/api/analysis/:id/manifest` | `{ manifest, totals, symbolLanguages, truncated }`: languages, frameworks, runtimes, manifests, lockfiles, Docker, CI, infrastructure, directories, file roles, secret files (paths only) |
| GET | `/api/analysis/:id/modules` | Modules at the architecture depth with file, test and symbol counts, merged with fan-in/fan-out/instability |
| GET | `/api/analysis/:id/symbols` | `?q=&kind=FUNCTION,CLASS&path=&exported=true|false&page=&pageSize=`. Definitions with path, line range, signature and number of resolved callers |
| GET | `/api/analysis/:id/references` | `?symbolId=` (resolved calls of that symbol) or `?name=` (every indexed call of that name), paginated; each with file, line, enclosing symbol and `resolved` |
| GET | `/api/analysis/:id/imports` | `?path=&direction=imports|importers`: a file's resolved imports (repository files, packages, standard library, unresolved) or the files importing it |
| GET | `/api/analysis/:id/impact` | `?type=file|symbol|module&target=&path=&depth=1–20`: dependencies, direct and transitive dependants (with distance), call sites, related tests, routes, configuration, affected modules, and a `graph` (`nodes`, `edges`) to draw |
| POST | `/api/analysis/:id/context` | Agent interface, JSON `{ operation, … }`: `manifest`, `search`, `find_symbol`, `find_references`, `file_imports`, `file_importers`, `related_tests`, `find_route`, `impact_analysis` (see [repository-intelligence.md](repository-intelligence.md#agent-interface)). Returns `{ indexed, operation, result }`. Read-only, but as a POST it needs the `Origin` header |

The repository tree, module graph and package list come from the existing `/files?view=tree`, `/architecture` and
`/dependencies`. The resource names suggested for this phase map onto these endpoints as follows:
`/api/repository/:id/tree` → `/files?view=tree`, `/manifest` → `/manifest`, `/modules` → `/modules`,
`/dependencies` → `/imports` (files) and `/dependencies` (packages), `/symbols` → `/symbols`, `/impact` → `/impact`.

### Engineering planner (Phase 7)

Planning only: these endpoints never execute code or change a repository. All require a session; tasks are visible only
to their owner (others get 404, as for analyses). POSTs need the same-origin `Origin` header. Task creation and plan
requests share the `ai` rate limit (30 per user per hour). Design: [engineering-agent.md](engineering-agent.md).

| Method | Path | Notes |
|---|---|---|
| POST | `/api/engineering/tasks` | JSON `{ analysisId, task, scope?, constraints? }`: `task` 10–2000 characters without control characters, `scope` a repository-relative directory containing files, `constraints` up to 10 strings of up to 300 characters; unknown keys are rejected. `201` with the task. `404` for analyses the user does not own, `409` for analyses without a repository index. Does not plan |
| GET | `/api/engineering/tasks?analysisId=` | The user's tasks for that analysis, newest first (50), each with `latestPlan` (`status`, `validationStatus`, `confidence`, `inProgress`) |
| GET | `/api/engineering/tasks/:id` | The task with `latestPlan` |
| POST | `/api/engineering/tasks/:id/plan` | Starts a planning attempt: `202` with the `PENDING` plan (`provider`, `model`). `409` if one is already in progress or no AI provider is configured. Generation and validation run in the worker; poll GET |
| GET | `/api/engineering/tasks/:id/plan` | The latest plan, or `null`: `status` (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`), `inProgress`, `plan` (validated plan; items carry `certainty`, `evidence` ids and validation `flags`), `validation` (`status` `PASSED`/`WARNINGS`/`ERRORS`/`REJECTED`, `issues`, `modelConfidence`, `confidence`), `confidence`, `evidence` (`ref`, `kind`, `path`, `symbol`, `line`, `summary`, `source`), `contextStats`, `provider`, `model`, `inputTokens`, `outputTokens`, `durationMs`, `failureReason` and `error` when failed |

Plans in progress for more than 15 minutes are reported as `FAILED` (`failureReason: "timeout"`).

### Code engine (Phase 8)

Approving a plan is the first gate of the code engine: no change is generated for a plan its owner has not approved.
The endpoint records the approval only; nothing is generated, executed or changed. Plan responses above include
`approvedAt` (`null` until approved).

| Method | Path | Notes |
|---|---|---|
| POST | `/api/engineering/plans/:id/approve` | Approves the task's latest plan once it is `COMPLETED`: `200` with `{ id, approvedAt }`; approving again returns the original time. `409` for plans that are in progress, failed or superseded by a newer plan of the same task; `404` for other users' plans. Requires a session and the same-origin `Origin` header |
| POST | `/api/engineering/plans/:id/runs` | Starts a run for an approved plan: optional JSON `{ maxIterations?: 1–3, tokenBudget?: 10000–400000, maxDurationSeconds?: 60–3600 }` (unknown keys rejected). `201` with the run (`QUEUED`). `409` when the plan is not approved, names no files the code engine may change (for example only `review` items), already has a run in progress or waiting for approval, its source cannot be rebuilt (no recorded commit, ZIP archive no longer stored) or no AI model that can write code is configured (`AI_PROVIDER=baseline`). Rate limit `engine` (10 per user per hour) |
| GET | `/api/engineering/plans/:id/runs` | The plan's runs, newest first (20), summaries with `inProgress` |
| GET | `/api/engineering/runs/:id` | The run: `status`, `inProgress`, budgets and usage (`iteration`, `inputTokens`, `outputTokens`), `summary`, `notes`, `hasPatch`, `repair` (`approved`: the decision on repair attempts at the test approval, `true`, `false` or `null` before an approval; `attemptsAllowed`: what the budget allowed then; `attemptsUsed`: repair rounds started after failing tests), `testSetup` (`test.command`, `install.command` or `null`, `image`, `needsInstall`, `notes`; command lines only, never the container environment), `sandbox` (`enabled`, `installEnabled`), `events` (audit log), `changes` (per iteration and file: `operation`, `status` `APPLIED`/`REJECTED`, `flags`, `additions`, `deletions`, `diff`) and `executions` (`kind`, `command`, `image`, `network`, `exitCode`, `timedOut`, `durationMs`, redacted `output`) |
| POST | `/api/engineering/runs/:id/execute` | Second gate: `{ install?: boolean, repair?: boolean }` (both default `false`, unknown keys rejected) approves running the shown test command in the sandbox; `install: true` also approves the separate network-enabled install step, and `repair: true` allows repair attempts if the tests fail (within the run's configured `maxIterations`, which the approval never changes; without it, a failed test run goes to review unrepaired, and the worker and the run's state machine both refuse `TESTING` → `REPAIRING`). The decision is recorded on the approval event and returned as `repair` by `GET /api/engineering/runs/:id`. `409` unless the run is `AWAITING_APPROVAL`, the sandbox is enabled and (for `install`) the install step is enabled and part of the setup. Rate limit `engine` |
| POST | `/api/engineering/runs/:id/skip-tests` | Review without running anything: `AWAITING_APPROVAL` → `READY_FOR_REVIEW` |
| POST | `/api/engineering/runs/:id/cancel` | Cancels a queued or waiting run at once; a run the worker is processing stops at its next step (`cancelRequestedAt`). `409` once finished |
| POST | `/api/engineering/runs/:id/discard` | Discards a result ready for review; the stored patch and diffs are deleted |
| GET | `/api/engineering/runs/:id/patch` | The cumulative git-format patch as an attachment (`text/x-diff`, `Content-Disposition: attachment`, `Cache-Control: private, no-store`); apply with `git apply`. `409` until the run is `READY_FOR_REVIEW` |

All run endpoints require a session and return `404` for other users' runs and plans; POSTs need the same-origin
`Origin` header. Nothing creates a branch, commit, push or pull request.

`mode` is `LOCAL_ONLY` (default) or `AI`; it is reserved and affects neither the analysis nor the planner.

For `/dependencies` and `/architecture`, `summary` is `null` (and the lists are empty) until that analysis module has run,
for example for analyses made by an analyzer version before 0.4.0.

Planned: `/security`, `/git`, `/recommendations`.

### Reports (Phase 9)

Reports are immutable snapshots built from stored data; see [reports.md](reports.md). All endpoints require a session;
other users' reports and subjects are `404`; the POST needs the same-origin `Origin` header.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/reports` | JSON `{ type: "ANALYSIS" \| "PLAN" \| "RUN", subjectId }` (unknown keys rejected). `201` with the new report, or `200` with the existing one when nothing changed since it was generated (`created: false`). `404` for missing or other users' subjects. Rate limit `report` (30 per user per hour) |
| GET | `/api/reports` | `{ items, total, page, pageSize, pages }`, newest first; items are summaries (`id`, `type`, `status`, `outcome`, `title`, `summary`, `errorCount`, `warningCount`, `version`, ids of repository/analysis/plan/run, `generatedAt`, `repository`), never snapshots. Query: `page`, `pageSize` (≤ 100, default 20), `repositoryId`, `analysisId`, `planId`, `runId`, `type`, `status` (`COMPLETE`/`PARTIAL`), `outcome`; unknown parameters are rejected |
| GET | `/api/reports/latest?type=&subjectId=` | The newest report about that analysis, plan or run, or `null` |
| GET | `/api/reports/:id` | The report with its snapshot `data` (schema in `@pd/reports` `types.ts`, `version` 1) |
| GET | `/api/reports/:id/export?format=markdown\|json` | Attachment (`text/markdown` or `application/json`, `Cache-Control: private, no-store`). The Markdown escapes repository-controlled text |
