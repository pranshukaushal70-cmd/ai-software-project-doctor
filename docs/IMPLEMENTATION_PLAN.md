# Production completion implementation plan

This is a live implementation and verification record. Existing features are retained;
unchecked items are requirements, not claims of completion. Live model verification used the existing authorized local
credential with a bounded per-process request cap; no paid infrastructure was
created.

## Release status

The core Version 1 analysis-and-repair journey is verified locally, including live Gemini planning, a real source-code
repair, sandbox tests, repository lifecycle actions and patch/report downloads. Production deployment is prepared but
not performed. A local/S3-compatible artifact adapter and a dedicated-worker deployment
template are implemented. Railway ZIP sharing and sandbox execution remain disabled
until real object storage and the external sandbox host pass staging verification.

## Free hosting preparation (2026-12-21)

- Reviewed current provider terms and chose a single 2 OCPU, 12 GB ARM64
  Always Free VM as the first option. See [free hosting](free-hosting.md).
  Oracle account eligibility, card authorization, capacity and the live URL
  remain external checks. No cloud or billing account was activated.
- Added the OCI overlay, Caddy, a Render Free Blueprint and a standalone
  on-demand worker with separate Neon migration and runtime connections.
  Both profiles use baseline planning by default. Signup, ZIP intake and
  sandbox execution are closed. R2 requires subscription checkout and is excluded.
- Verified ARM64 image manifests for Node, Docker CLI, PostgreSQL, Redis and
  Caddy. Reviewed native lockfile targets. Validated the Compose policy with
  fixture values, Caddy offline and Render's JSON schema. The ARM workflow
  exercises native builds, migration, loopback HTTPS, authentication, isolation
  and worker analysis without cloud credentials. See its PR check for results.
- A live Oracle deployment, public TLS, Render cold starts, Neon migrations,
  Upstash queue behavior and free Gemini capacity require separate verification.

## Railway staging preparation (2026-12-21)

- Verified the first-parent merges of PR #21 (`772365c`) and PR #22 (`294fdfc`).
  Local main, origin/main and the remote main ref matched. All six PR #22 files
  matched the retained stash `20ae35e`.
- Added service-specific configs in `deploy/railway/` and validated all three
  against the live Railway JSON schema. See [deployment](deployment.md#railway-staging)
  for service variables, migration gate, acceptance tests, monitoring and rollback.
- Local PostgreSQL reported nine applied migrations. Redis returned PONG with
  append-only persistence and noeviction. Historical records included 13 Gemini
  plans with PASSED validation and four Gemini runs with stored changes.
- The running worker initially refused its health probe and lacked the storage
  package. The running web image lacked the ZIP default. Rebuilt and replaced
  only web and worker after checking for idle queues and matching credentials.
  Both probes returned 200. Both services had sandbox off and no Docker socket.
  Verified the combined worker role and disabled install gate.
- Local HTTP smoke passed on two controlled accounts. Verified signup, login,
  protected cookies, anonymous and cross-origin rejection, disabled ZIP intake,
  ownership isolation, repository history, logout and session revocation.
  Confirmed both COMPLETED rows directly in PostgreSQL after logout. The demo
  scored 69 with 32 findings and public GitHub `sindresorhus/slugify` scored 84
  with four findings. The analysis queue had zero waiting or active jobs.
- Verified the base Compose gates and dedicated VM configuration with fixture
  values. No external VM, live bucket or cloud resource was modified.
- Blocked on Railway authentication. CLI 5.91.2 required login for both
  `whoami` and `list`. Verify the existing staging project and no-charge capacity
  before deployment. Staging migration, HTTPS, authentication, analysis and live
  Gemini still require a deployed environment. Keep ZIP and sandbox off pending
  private storage and isolated host checks.

## Baseline and audit (2026-12-18)

- Existing uncommitted changes: generated Prisma client files only. Preserve them.
- Node: v24.21.0. PowerShell blocks npm.ps1; use npm.cmd without changing policy.
- Baseline typecheck passed; 874 unit tests passed, four Docker tests skipped.
  The build compiled but reported vulnerable Next.js dependencies; patched below.
- Docker daemon is not available locally. Database/Redis/container tests require
  running services. Record actual failures; do not substitute historical CI results.
- Existing implementation: deterministic multi-stage analysis, repository index,
  evidence-validated plans, scoped edits, transactional run approval state machine,
  isolated Docker tests, bounded repairs, immutable reports, responsive web UI,
  model stub, Playwright, detection benchmarks and production Compose/CI.

## Live infrastructure and integration update (2026-12-20)

- Docker Engine is reachable (Docker 29.8.2, `desktop-linux`). PostgreSQL and
  Redis were healthy; all nine migrations were already applied. Rebuilt the
  migration, web and worker images from the current working tree and ran the
  migration container successfully; the database and Redis volumes were kept.
- Root cause of the Windows `ERR_EMPTY_RESPONSE`: the running application
  containers were two-month-old images with a stale Docker Desktop published-port
  endpoint. The web container itself passed its internal health check and Next.js
  logged `Network: http://0.0.0.0:3000`; Compose correctly published
  `127.0.0.1:3000:3000`. The Windows Docker backend owned the listener but reset
  host HTTP requests. Recreating the app containers refreshed that endpoint; no
  host-binding or Compose port change was needed.
- Windows-host verification after recreation: both `http://localhost:3000/` and
  `http://127.0.0.1:3000/` returned HTTP 200 and 84,158 bytes of HTML. The web
  container became healthy on `127.0.0.1:3000->3000/tcp` and logs show Next.js
  16.5.3 bound to `0.0.0.0:3000`.
- Rebuilt and restarted the isolated E2E stack on port 3002, preserving its
  PostgreSQL and Redis volumes. The first test attempt correctly received 403
  because `APP_URL` remained on port 3000; restarted it with `APP_URL` matching
  `E2E_BASE_URL` on port 3002. No CSRF control was changed.
- `npm.cmd run e2e` on the corrected isolated stack: **34 passed, 4 skipped** in
  55.3 seconds. Coverage included signup/protected navigation, demo and ZIP
  analysis, traversal rejection, ownership isolation, planning, scoped edits,
  approval gates, patch/report downloads and responsive UI. The skipped checks
  require the sandbox-enabled E2E overlay.
- `PD_DOCKER_TESTS=1 npx.cmd vitest run --project sandbox` with temp files on D:
  **23 passed across 2 files**, including all four real Docker sandbox tests;
  no labeled test containers or volumes remained afterward. Node and Python
  images were cached before the run.
- `E2E_SANDBOX=1 npm.cmd run e2e` on the isolated stack with the sandbox overlay:
  **37 passed, 1 skipped** in 2.4 minutes. The approved test and bounded repair
  consent journeys executed in Docker; the one skip is the intentionally
  sandbox-disabled behavior case. Dependency installation remained disabled.
- Stopped the isolated E2E containers/network after the run without `--volumes`;
  verified its PostgreSQL, Redis and workspace volumes are still present. The
  production-profile development stack remains running on port 3000.
- At this initial checkpoint, the configured Gemini key was present without
  printing it; one bounded planning request returned HTTP 503 and was surfaced
  as `api-error`. That result is retained as history; the successful live plan,
  patch and source repair are recorded in the final verification below.
- Disk after rebuild/tests: C: 4.10 GB free, D: 68.42 GB free. Docker build cache
  and volumes were not pruned or deleted.

## Final verification update (2026-12-20)

- The prior “live provider verification is still incomplete” note above was true
  at that checkpoint and is superseded here. The local authorized Gemini key was
  used without printing or persisting it. `gemini-3.5-flash-lite` completed a
  repository-index-grounded plan and generated a scoped patch; both structured
  plan and patch validations passed. One transient 503 is now retried once with
  jitter; every HTTP attempt counts against `AI_MAX_REQUESTS`.
- Full live test-only flow: upload/analyze `tiny-node`, generate and approve a
  Gemini plan, generate a patch to `test/math.test.js`, explicitly approve tests,
  then run `npm test` in a disposable Docker container. Network was disabled;
  both tests passed. The run reached `READY_FOR_REVIEW` with an actual diff.
- Full live source repair: on `tiny-node-failing`, Gemini selected
  `src/math.js`, validated a plan, and changed `subtract` from `a + b` to
  `a - b`. After explicit test approval, the sandbox ran the repository's
  `npm test` with network disabled: **2 passed, 0 failed**. The patch remained
  in the isolated fixture workspace and was not applied to the product source.
- Authenticated live downloads: the generated patch endpoint returned HTTP 200
  (`text/x-diff`); a run report exported as Markdown and JSON, both HTTP 200.
- `tiny-node` and `tiny-node-failing` are controlled fixtures, not claims about
  arbitrary project test success. The live source repair validates the user
  approval, scope, patch validation, sandbox and UI-facing result data path.
- Additional lifecycle E2E: actual public GitHub `octocat/Hello-World` clone
  and analysis, unsafe-upload failure/retry with both history entries,
  repository data deletion and independent-session logout. The focused
  Playwright API lifecycle spec passed **3/3**.
- Final Vitest run: **947 passed, 4 skipped**, 80 files (one file skipped; the
  four opt-in Docker tests were separately run and passed). Workspace TypeScript
  checks completed without diagnostics. The root `lint` script aliases that
  same typecheck and does not provide a separate static linter.
- Production Next.js build passed, including TypeScript and all 24 static page
  generation entries. Its first attempt was blocked by network denial while
  fetching the existing Inter and JetBrains Mono Google Fonts; the authorized
  network-enabled retry succeeded. No source/font workaround was needed.
- Earlier Playwright suites remain valid: sandbox off **34 passed / 4 skipped**;
  sandbox on **37 passed / 1 expected skip**. The lifecycle spec was then run
  separately and passed 3/3. Real Docker sandbox suite was **23/23 passed**.
- The 2,225-entry expanded Git status was investigated. About 2,149 entries
  came from generated local runtime/transform caches under `.cache`, `.tmp`,
  `playwright-transform-cache` and `tsx-hp`; those test-created files were
  removed and ignore rules added. The remaining working-tree entries are source,
  tests, docs, lock/config and generated Prisma client changes; these were
  preserved. The Prisma output is tracked generated code, not a cache. Neither
  `.env` nor any provider credential is tracked. Temporary live-test scripts and
  Gemini Compose overrides were removed after use.
- Local production web stack and persistent databases were left untouched. All
  test changes and generated analysis data were isolated to `pd-e2e`; its
  PostgreSQL, Redis and workspace volumes must be retained when stopping it.
- Railway has no existing `railway.toml`/`railway.json`; the existing Dockerfile
  is the deployment config. Its `APP_TARGET` build argument selects `web`,
  `worker` or `migrate`. Railway's current official docs support declared
  Dockerfile build arguments and private service DNS. One volume belongs to one
  Railway service, so ZIP uploads require shared object storage or must be
  disabled. Railway services do not provide this project's Docker sandbox.
  Deployment instructions now make these constraints and per-service targets
  explicit; no paid service or public deployment was created.
- After final verification and stopping only `pd-e2e` containers, C: had 1.69 GB
  free and D: had 68.34 GB free. The E2E PostgreSQL, Redis and workspace volumes
  (`pd-e2e_pgdata`, `pd-e2e_redisdata`, `pd-e2e_workspace`) remain present.
- Remaining release blockers at that checkpoint are superseded by the storage work
  below. Real object-store credentials/provider and a separate sandbox host are still
  unavailable, so ZIP uploads and production sandbox execution remain disabled.

## Prioritized work

### P0 — ingestion and resource safety (phase 2, 10)

- [x] Reject malformed escapes and ambiguous repository URLs with validation errors.
- [x] Support nested GitLab groups and validate explicit branch names at the git boundary.
- [x] Enforce disk limits during ordinary clone and validate resolved commit IDs.
- [x] Bound multipart bodies before form parsing, including chunked requests.
- [x] Verify ingestion regression tests and compatibility.

### P1 — repository lifecycle and reliability (phase 2, 8, 9)

- [x] Owner-scoped analysis history and failed-analysis retry APIs.
- [x] Repository deletion with active-work safeguards and retained-upload cleanup.
- [x] Connect repository management controls to real APIs.
- [x] Separate analysis/engineering worker roles with validated concurrency.
- [x] Evaluate outbox, queue redelivery, dead letters and process-crash recovery.
  Added pending-record reconciliation with idempotent job IDs. A full outbox and
  execution leases remain open; automatic billable execution retries are not enabled.
- [x] Add local/S3-compatible object storage abstraction before enabling uploads across isolated hosts.
  `@pd/storage` provides bounded UUID-keyed CRUD/list operations; web and analysis/engineering
  workers use the same interface, with local development storage retained. Six contract tests
  exercise local storage, signed S3 operations, bounds, key validation and independent worker
  access and rejection of non-TLS remote endpoints. A real provider/bucket integration
  remains unverified; keep production ZIP off.

### P2 — analyzer and intelligence (phase 3, 4)

- [x] Audit supported language/parser matrix; distinguish syntax support from heuristics.
  AST metrics: JS/TS/TSX, Python, Java, C/C++; indexed symbol/reference resolution is
  strongest for JS/TS/Python. Go has file/dependency detection, not equivalent AST support.
- [ ] Evaluate cognitive complexity and finding confidence without invented metrics.
- [ ] Evaluate incremental indexing by analyzer version and content hash.
- [x] Keep bounded lexical/graph retrieval; introduce pgvector only with measured benefit.
- [x] Expose validated branch and exact-commit selection through API, form and worker.
- [ ] Private repository credentials need durable, owner-scoped
  credential lifecycle design; never put tokens in URLs, jobs, logs or patches.

### P3 — AI and repair (phase 5, 6)

- [ ] Verify provider errors, timeouts, cancellation, budgets and injection boundaries.
- [x] Add OpenAI-compatible provider using existing structured-output contracts.
- [ ] Add explicit reviewer/documentation responsibilities without fabricating review.
- [x] Preserve human approval gates and no automatic commit/push policy.
- [ ] Optional GitHub PR creation requires separate explicit authorization.

### P4 — sandbox, frontend, reporting (phase 7, 8, 11)

- [ ] Verify Docker isolation against a live engine; unavailable is never passing.
- [ ] Evaluate restricted installation egress, log streaming and parsed test results.
- [x] Complete settings/session revocation and history/management UX.
- [ ] Evaluate PDF and before/after reports while retaining immutable fingerprints.

### P5 — verification, deployment and documentation (phase 12–14)

- [ ] Execute typecheck/lint, unit tests, build, migrations, benchmark and Playwright.
- [ ] Real-provider tests require valid credentials and authorized billable usage.
- [x] Update architecture/API/database/AI/security/deployment/testing documentation.
  Retain the established lowercase architecture/api/security/deployment/testing paths;
  do not create case-colliding duplicates on Windows. Add DATABASE.md and AI_AGENTS.md.
- [x] Review Railway constraints using current official documentation before deployment
  recommendations. No paid infrastructure or external deployment without approval.
- [x] Document backups, restore and separately hosted sandbox requirements.
- [ ] Add/verify production monitoring alerts and execute a restore drill.

## Verification results

| Executed check | Actual result |
|---|---|
| Baseline `npm.cmd run typecheck` | Passed all workspaces |
| Baseline `npm.cmd test` | 874 passed, 4 skipped (Docker) |
| Final combined unit suite `npm.cmd test` | 946 passed, 4 skipped; 79 files passed, 1 skipped |
| `npm.cmd run lint` | Passed; repository intentionally defines lint as workspace typecheck |
| `npm.cmd run build` after dependency patches | Passed with Next.js 16.5.3, 24 static-generation entries; external Google Fonts access required |
| Built-server HTTP smoke on an isolated ephemeral port | 9 checks passed: landing/login 200, settings redirect 307, five anonymous API operations 401, cross-origin delete 403; child server stopped afterward |
| `npm.cmd audit --json` after fixes | Exit 0, zero advisories, including development dependencies |
| `npm.cmd ls effect next happy-dom --depth=3` | Prisma 7.10.0 retained; Effect 3.22.1 override; Next 16.5.3; Happy DOM 21.0.4 |
| `npm.cmd run bench:detection` | Passed; precision/recall/F1 97.3%; 1 false positive and 1 false negative on the fixed fixtures |
| `npm.cmd run db:deploy` | Failed P1001: no PostgreSQL at localhost:5432; no migration success claimed |
| `npm.cmd exec --workspace @pd/db -- prisma validate` | Passed; patched Prisma CLI loads the existing schema successfully |
| `npm.cmd run e2e` | Refused: isolated pd-e2e web container not running; no Playwright success claimed |
| Sandbox Compose `config --quiet` | Passed with test DOCKER_SOCKET_GID=0; static configuration validation only |
| `git diff --check` | Passed; Git reports expected LF/CRLF conversion warnings |

Initial blocked checks are not erased: PowerShell rejected npm.ps1; sandboxed
Google Fonts and npm registry requests failed; a sandboxed tsx benchmark failed
with uv_os_get_passwd ENOMEM. Allowed-network/account reruns succeeded. One targeted
Vitest invocation accidentally combined a worker-only project filter with a web
test path and selected no tests; the corrected seven-file run passed 50 tests.
Intermediate UI/typecheck failures (router mock, FormError props) were fixed and
the full combined suite then passed. No real provider, live Docker isolation,
database concurrency/cascade, queue integration or restore drill passed locally.
The first HTTP smoke used the temporary port without updating APP_URL and correctly
received 403 on a mutation. Re-running with APP_URL set to the temporary server's
actual origin passed all nine checks. CSRF checks were not changed or weakened.

## Phase delivery record and next actions

The fourteen-phase objective remains **in progress**, not production-complete.
Rows below distinguish existing features, delivered changes and remaining work.

| Phase | Implemented / preserved; files | Verification and remaining work / configuration |
|---|---|---|
| 1 Audit | Reviewed application/package boundaries, schema, ingest, providers, controls, sandbox, reports, fixtures, scripts, Docker/CI and environment template; this plan records prioritized gaps | Baseline executed. No production credentials read or published. Re-audit remaining feature implementations as delivered. |
| 2 Ingestion | shared repo-url/schemas; analyzer ingest/clone; worker pipeline/uploads; web analysis/repository services and lifecycle routes; form and dashboard controls | Public GitHub clone/analysis and unsafe ZIP retry/history/deletion/logout passed in E2E. ZIP fixture and guards pass. GitLab live and private credentials remain unverified; race-free duplicate constraint remains open. |
| 3 Analysis | Existing AST/metrics/security/dependency/architecture/practices/scoring pipeline retained | Existing analyzer tests and fixed detection benchmark pass. Go AST, cognitive complexity and calibrated per-finding confidence remain open. No coverage or metrics fabricated. |
| 4 Intelligence | Existing file hashes, symbols, graph and bounded retrieval retained; commit selection connected | Index tests pass. pgvector deferred with rationale in AI_AGENTS.md; incremental indexing and measured semantic retrieval remain open. |
| 5 AI | agent providers/prompt/edit-prompt; bounded Gemini 503 retry; all provider adapters and Compose/env wiring | Gemini 3.5 Flash-Lite live plan and patch passed validation using indexed repository context. Provider errors, timeouts and cap behavior have unit coverage. No independent semantic-review agent; full in-flight cancellation remains open. |
| 6 Repair | Existing plan/test/repair approval state machine, hash checks, diffs, discard, patch download retained | Live Gemini changed `src/math.js` in the controlled failing fixture; approved no-network sandbox tests passed 2/2. Live patch and Markdown/JSON report downloads returned 200. No product source patch applied and no commit/push/PR performed. |
| 7 Sandbox | Existing isolated Docker driver retained | Four real-Docker integration tests pass on Docker Desktop; all temporary test containers/volumes were cleaned. Sandbox-enabled Playwright: 37 passed, 1 expected skip, including actual approved execution and bounded repair. Installation bridge networking is not destination-restricted; egress restrictions, streaming logs and full in-flight cancellation remain open. |
| 8 Frontend | repository-actions, session-settings, settings page/nav, branch/commit form; existing analysis/planner/report UI retained | Existing sandbox-off/on Playwright UI/API suites passed, lifecycle spec passed 3/3, live run values and downloadable patch/report were checked against APIs. Build passed. Screen-reader and manual device checks remain unverified. |
| 9 Reliability | worker config/roles, reconciliation, shared artifact storage, worker readiness probe and retention sweeper | Config/reconciliation tests pass; storage contract tests pass. Full transactional outbox, execution leases, dead-letter operations, real S3 and production Redis tests remain open. |
| 10 Security | bounded body reader, redirects/ref validation, owner-scoped management, session revocation, dependency patches/override, CI audit gate | Full unit suite and E2E auth/ownership/session tests passed; patch/report routes are authenticated. Secret redaction/provider error tests pass; keys were absent from browser output and Git. Local sandbox had no network. Package install egress destination restrictions and production host controls remain open. |
| 11 Reports | Existing immutable snapshots, fingerprints, redaction, Markdown/JSON export retained | Existing report/API/UI tests pass. PDF export and structured before/after comparison remain open; no invented test outcomes. |
| 12 QA | New body/ingestion/repository/session/management UI/clone/OpenAI/worker/reconciliation/upload retention tests; existing stub retained | 947 unit tests passed, 4 skipped; sandbox unit suite 23 passed; E2E suites 34/4 and 37/1; lifecycle 3/3; live Gemini source repair test 2/2; typecheck and production build passed. Detection benchmark remains 97.3% precision/recall. |
| 13 Deployment | Existing production Docker/CI retained; local/S3 artifact adapter; worker loopback readiness endpoint; dedicated Linux sandbox-worker compose definition; Railway service/env guide | Both root and dedicated-worker Compose definitions pass static config validation. Latest production web build passes without broad filesystem tracing. Storage has local protocol tests, not a live provider test. No Railway deployment or paid infrastructure. ZIP and sandbox stay off until real storage and isolated worker pass staging. Backup restore, monitoring and rollout remain operational. |
| 14 Documentation | README, architecture.md, api.md, security.md, deployment.md, testing.md; new DATABASE.md, AI_AGENTS.md and this plan | README and plan updated with current measured results, non-verified items and exact Railway/sandbox limits. |

### Remaining release work

1. For Railway staging, configure each service's `APP_TARGET`, private DB/Redis
   references, `JWT_SECRET`, `APP_URL` and provider variables using the steps in
   `docs/deployment.md`; run `migrate` before `web` and `worker`. This needs the
   operator's Railway project and may incur charges, so it was not performed.
2. Keep `ZIP_UPLOADS_ENABLED=false` on all production web/analysis services until
   S3-compatible credentials and a real bucket pass upload, worker read, analysis,
   retry and cleanup verification. Configure `ARTIFACT_STORAGE_DRIVER=s3` only then.
3. Keep sandbox execution off on Railway. To offer it in production, provision
   an isolated Linux engineering worker host using `docker-compose.sandbox-worker.yml`.
   Verify secured DB/Redis access, gVisor/runtime policy, network denial, cleanup and
   recovery there before enabling `SANDBOX_ENABLED` on the web service.
4. Optional enhancements deferred from v1: GitLab live-provider test, private
   repository authorization, semantic/vector retrieval, PDF export, GitHub PR
   automation, multi-agent semantic review and distributed queue operations.
