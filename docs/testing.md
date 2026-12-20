# Testing (Phase 10)

## December 2026 verification

On Windows use `npm.cmd`/`npx.cmd` if PowerShell blocks the `.ps1` shims; do not
weaken execution policy. Node v24.21.0 was used for this delivery.

New regression suites cover clone process flags and final disk measurements,
malformed URLs/nested GitLab groups, streamed body limits, history/retry/deletion
ownership, session revocation, explicit branch/commit selection, worker roles,
pending-job reconciliation and OpenAI-compatible structured-output contracts.
Management UI tests exercise history loading, retry navigation, deletion confirmation
and backend failures, and session revocation. They use deterministic fetch/DB mocks;
they do not prove live database constraints or Docker isolation.

The live baseline passed 874 unit tests with four Docker tests skipped. Later
verification counts and exact outcomes are maintained in
[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md), rather than inferred from historical CI.
The final suite passed 946 tests with four Docker tests skipped. A built local
production server also passed nine HTTP smoke checks covering public pages,
settings authentication, anonymous lifecycle/session APIs and cross-origin rejection;
it ran on an ephemeral port with a matching APP_URL and was stopped after the checks.
The production build requires access to Google Fonts under the existing `next/font`
configuration. An allowed-network build passed with Next.js 16.5.3. Sandboxed builds
without that access fail rather than silently changing typography.

The detection benchmark executed with 97.3% precision, recall and F1 on its fixed
fixtures. Those are fixture measurements, not a claim of accuracy on arbitrary code.
An initial sandboxed benchmark failed resolving the Windows account through tsx;
the unrestricted rerun succeeded.

`npm run db:deploy` was attempted and failed with P1001 (PostgreSQL unavailable).
`npm run e2e` was attempted and refused because the isolated `pd-e2e` web container
was not running. Do not count either as passed. Run the documented Docker-enabled
stack and both sandbox modes before production sign-off. No real provider call was
made; billing or sensitive credentials require separate authorization.

Three layers, from fast and isolated to slow and complete. Everything here is deterministic; the real-model evaluation
is separate ([benchmark.md](benchmark.md)).

| Layer | Command | Needs | What it proves |
|---|---|---|---|
| Unit and integration | `npm test` | Node only | Every package in isolation (fake Prisma, fake SDK client, scripted providers), the e2e tooling, the benchmark scorer and the detection-benchmark regression check |
| Sandbox against Docker | `PD_DOCKER_TESTS=1 npx vitest run --project sandbox` | A Docker engine with Linux containers | Network off, read-only filesystem, limits, timeouts and clean-up with real containers |
| End to end | `npm run e2e:up && npm run e2e` | Docker, Chromium for Playwright (`npx playwright install chromium` in `e2e/`) | The production images, PostgreSQL, Redis, the worker and the real provider code over HTTP, in the browser and through the API |

## End-to-end tests

The stack is [docker-compose.e2e.yml](../docker-compose.e2e.yml) on top of the production compose file, driven by
[scripts/e2e.mjs](../scripts/e2e.mjs):

```bash
npm run e2e:up                  # build images, start, wait until healthy (project "pd-e2e")
npm run e2e                     # Playwright: API specs, then browser specs
npm run e2e -- --project api    # only the API specs; any Playwright arguments work
npm run e2e:logs                # web, worker and stub logs
npm run e2e:down                # stop and delete the stack's volumes
E2E_SANDBOX=1 npm run e2e:up    # the same with docker-compose.sandbox.yml (worker gets the Docker socket)
E2E_SANDBOX=1 npm run e2e
```

**Isolation from your environment.** The stack uses its own compose project, its own volumes and
[e2e/stack.env](../e2e/stack.env) (throwaway database password and session secret), never your `.env`. PostgreSQL and
Redis are not published to the host, so it runs next to `npm run services:up`; the web app (3000) and the stub (4010)
are published on localhost. Its API key is a fixed placeholder and `ANTHROPIC_BASE_URL` points at the stub, so the
end-to-end stack **cannot reach the real Anthropic API**. OSV.dev is off, so results do not depend on the network.

**The model stub** ([e2e/model-stub](../e2e/model-stub)) is a dependency-free Node server standing in for the Messages
API. The worker's real `AnthropicProvider` (SDK, structured-output request, error mapping) talks to it over HTTP. It
answers from the request alone: a plan naming the non-test file the evidence points to, and one exact, harmless edit (a
comment line) per file in the modify scope. `[stub:error]` or `[stub:refuse]` in a task's text script a 500 error or a
refusal. It records what it received (`GET /__stub/requests`, never headers or keys), which lets the specs check what
data reached "the model". Its unit tests build planner and editor messages with the real prompt builders and validate
its answers against the real output schemas, so a prompt or schema change that breaks the stub fails `npm test` first.
It proves plumbing, gates and safety checks, not planning or editing quality.

**What the specs cover** ([e2e/specs](../e2e/specs)), replacing the manual checks of earlier phases:

| Spec | Phase | Checks |
|---|---|---|
| `api/platform` | 1, 10 | Health endpoint, request ids, CSP, cookie flags (`HttpOnly`, `Secure`, `SameSite=Lax`), 401 without a session, 403 for cross-site and Origin-less POSTs, wrong password |
| `api/analysis` | 2–5 | Demo analysis through the worker; every planted issue at its file; files, dependencies (OSV off), architecture cycle; triage set and cleared; another user gets 404 everywhere; ZIP upload analysed; path-traversal archive fails safely |
| `api/intelligence` | 6 | Manifest (no secret values), modules, symbols, references, importers, impact, agent context; path validation; isolation |
| `api/engine` | 7–8 | Plan via the stub (provider, model, validation; the planner sees no file contents); provider error and refusal end the plan with safe messages; gate 1 (no run before approval, 404/403); edits only to the planned file (the editor sees only the scope); gate 2 (no execution while the sandbox is off; with `E2E_SANDBOX=1`, `npm test` runs without network and passes); install step refused; patch is a private attachment that `git apply` applies to the fixture, whose tests still pass; discard deletes it |
| `api/repair` | 8 (M1) | Repair policy on the failing fixture: sandbox off, nothing runs and no decision is recorded; with `E2E_SANDBOX=1`, failing tests without consent go to review with no repair model call (stub request log) and one test run, and with consent repairs stop at the configured budget; the run's status, audit messages and report (decision, attempts allowed and used, iterations used of configured) match |
| `api/reports` | 9 | Analysis, plan and run reports; de-duplication; latest; exports (headers, no secrets, no diffs); isolation; strict validation |
| `ui/app` | 1, 5, 6, 8, 9 | Sign-up and redirects; demo analysis started from the UI and every tab rendered; Intelligence tab; 390 px without horizontal scrolling; planner shows the reviewed run, report opens, Reports page; no page or console errors |
| `ui/repair-consent` | 8 (M1) | With `E2E_SANDBOX=1`: the repair checkbox is unticked by default; the approval request carries `{install:false, repair:false}`, or `repair:true` once ticked, and the server records the same decision; no page or console errors |

`E2E_SANDBOX` must match the stack: the engine spec asserts the run's `sandbox.enabled` against it, so a misconfigured
stack fails rather than silently skipping the sandbox checks.

**Fixtures.** [e2e/fixtures/tiny-node](../e2e/fixtures/tiny-node) is a dependency-free Node project whose `npm test`
passes without the install step; [tiny-node-failing](../e2e/fixtures/tiny-node-failing) is the same shape with a planted
bug, so its tests always fail (the stub's comment-only edits never fix it) and the repair specs' outcomes are
deterministic. `.gitattributes` keeps fixture files LF on every platform, because the analyzer and the
code engine see bytes (hashes, line numbers and patches would otherwise differ on Windows checkouts).

**Users and rate limits.** Global setup creates three users (`owner`, `intruder`, and `repair` for the repair-policy
specs, whose runs would otherwise exceed the owner's per-user engine budget of 10 per hour) and browser sessions for
`owner` and `repair`; the browser spec signs up one more. The web tier's rate limits (five sign-ups per hour per client address, per-user budgets for analyses,
plans and runs) would stop a second run against the same stack, so `npm run e2e` first clears the limiter counters
(`rl:*` keys) in the e2e stack's own Redis (`node scripts/e2e.mjs reset`); the job queues are not touched, and the
limits themselves are unchanged and covered by unit tests. Playwright runs with one worker so analyses can be shared
between specs.

## In CI

See [ci.md](ci.md): the end-to-end job runs twice, with the sandbox off (the default deployment) and on.
