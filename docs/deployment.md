# Deployment (Phase 10)

For a strict ₹0 budget, start with the [free hosting runbook](free-hosting.md).
Railway configuration is retained for separately approved environments.

## December 2026 deployment additions

Use the existing web, worker and migrate image targets. `WORKER_ROLE=all` is backward
compatible. To separate workloads, run the worker image twice with `WORKER_ROLE=analysis`
and `WORKER_ROLE=engineering`, the same DB/Redis and shared upload storage. Set
`WORKER_CONCURRENCY` and `ENGINE_CONCURRENCY` independently (integers 1–32). Never give
the web or analysis-only process Docker access. Only the isolated engineering host
needs the opt-in sandbox privileges. Do not set a single Compose worker to one role
unless another process handles the other queue.

For the OpenAI-compatible Responses adapter set `AI_PROVIDER=openai`, `OPENAI_API_KEY`,
`OPENAI_MODEL` and optionally `OPENAI_BASE_URL` on web and engineering worker. Keep
keys in the deployment secret store; `AI_MAX_REQUESTS` is per process and resets on
restart. The adapter has deterministic contract tests, not live-provider certification.

### Railway deployment evaluation

Current [Railway volume constraints](https://docs.railway.com/volumes/reference) and
[container deployment guidance](https://railway.com/guides/deploy-scale-docker-containers-railway)
were reviewed on 2026-12-18. Railway can host the web image, analysis worker and
database/cache services, but a persistent volume is not shared between web and worker.
An S3-compatible artifact adapter is now implemented; its AWS SDK protocol contract
is integration-tested locally. Keep ZIP uploads disabled until the selected real
provider bucket and separate service credentials pass an upload/analysis/retry/delete
smoke test. Do not silently write ZIPs to ephemeral web storage.

The existing sandbox requires a Linux Docker engine controlled by the engineering
worker. A platform container deployment alone does not establish that capability or
the required isolation. `docker-compose.sandbox-worker.yml` prepares the existing
engineering worker for a dedicated hardened Linux VM. It consumes BullMQ jobs through
authenticated Redis, gets the Docker socket only on that VM, and publishes no ports.
Keep `SANDBOX_ENABLED=false` on Railway until encrypted database/Redis connectivity,
runtime policy, test execution, cleanup and worker recovery pass staging checks. Never
expose the Docker socket or host mounts to repository test containers.

No Railway infrastructure was created or deployed. Validate current pricing and
isolation with the operator before paid deployment. See [DATABASE.md](DATABASE.md)
for backup/recovery and [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for the
remaining provider and hosting verification work.

Project Doctor ships as three images built from one [Dockerfile](../Dockerfile) and a compose file that runs them next
to PostgreSQL and Redis. This page covers building and running them, migrations, configuration, and the one decision
that changes the security model: giving the worker Docker access for the sandbox.

## Images

| Target | Runs | Contents | User |
|---|---|---|---|
| `web` | `node apps/web/server.js` (Next.js standalone server) | The traced production server only; no dev dependencies, no source of other apps | `node` (uid 1000) |
| `worker` | `tsx apps/worker/src/index.ts` (analysis pipeline, planner, code engine) | Production dependencies, the TypeScript sources of the packages it uses, `git`, the Docker CLI (used only when the sandbox is on) and `demo/storefront` | `node` |
| `migrate` | `prisma migrate deploy`, once | All dependencies (the Prisma CLI is a dev dependency) and `packages/db` | `node` |

- Base images are pinned by digest (`node:24-slim`, the image the sandbox also uses; `docker:29-cli` for the CLI binary
  only). Debian, not Alpine: `@node-rs/argon2` ships glibc binaries.
- Application files are owned by root and read-only for the app user. Compose additionally runs every container with a
  read-only root filesystem, `cap_drop: [ALL]` and `no-new-privileges`; only `/tmp`, the shared workspace volume and the
  Next.js cache are writable.
- `.dockerignore` keeps `.env*`, `.git`, `node_modules` and build output out of the build context: no secret is ever
  baked into an image. Credentials reach the containers as environment variables at run time.
- The worker runs TypeScript with `tsx`, as in development (every package exports `.ts` sources). This costs some
  start-up time and image size; bundling the worker is a possible later optimisation.
- `web` has a `HEALTHCHECK` against `GET /api/health` (database and Redis reachable; it reports only `ok`/`unavailable`).

## Running with compose

```bash
node scripts/setup-env.mjs                 # .env with a random JWT_SECRET and database password
docker compose --profile app up -d --build # postgres, redis, migrate (once), web, worker
open http://localhost:3000
```

`npm run services:up` still starts only PostgreSQL and Redis for local development; the application services are in the
`app` profile so they never start by accident.

Start order: `migrate` waits for a healthy PostgreSQL and must **exit successfully** before `web` and `worker` start
(`service_completed_successfully`), so the application never runs against an unmigrated schema. A failed migration
leaves the stack stopped with the error in `docker compose logs migrate`.

The web port is published on `127.0.0.1` only (`WEB_PORT`, default 3000). Put a TLS-terminating reverse proxy in front
for anything beyond the local machine and set `APP_URL` to the public origin: in production the session cookie is
`Secure` (browsers keep it over plain http only for `localhost`) and every POST is checked against `APP_URL`'s origin.
Set `TRUST_PROXY=true` only behind a proxy that overwrites `X-Forwarded-For` (rate limits key on the client address).
Without it, forwarding headers are ignored and the per-IP limits on login and sign-up apply to all clients together
([security.md](security.md#rate-limiting)).

Local Compose defaults to `ARTIFACT_STORAGE_DRIVER=local`; in that mode uploads go to the
`workspace` volume shared by `web` and `worker`. Split production services must select
`ARTIFACT_STORAGE_DRIVER=s3` and configure the same bucket and prefix on web and workers.
Use separate credentials: web needs object put/get/head/delete; workers need get/head,
delete, and prefix-limited list for retention cleanup. Keep the bucket private, encrypted,
and TLS-only. Uploads are streamed back with the configured byte limit, and repository
ownership is checked through the database before access. Do not turn ZIP uploads on until
the actual provider passes upload, independent worker read, analysis, retry and delete.

The containers run in production, where registration is closed unless `SIGNUP_ENABLED=true`. Set it in `.env` to create
the first accounts, then remove it (or set `false`) to close registration again; existing accounts can always sign in.

## Configuration

The containers read the same variables as a local installation ([README](../README.md#environment-variables)); compose
passes them from `.env` or the shell. Required: `POSTGRES_PASSWORD`, `JWT_SECRET`. `ANTHROPIC_API_KEY` is optional and
read from the environment only; it is never written into an image, a file in the container or a log.

## Railway service setup

Use the repository-root Dockerfile for each Railway application service. Set the declared
build argument `APP_TARGET` to `migrate`, `worker`, or `web`; do not put secrets in build
arguments. Provision private PostgreSQL and Redis services and reference their connection
variables into the app services. Run one migration service to successful exit before
deploying web and the worker. Set the web service's `APP_URL` to its exact public
HTTPS origin and `PORT=3000`. Set Railway's deployment health check to `/api/health`.
Keep the worker private and start with `WORKER_ROLE=all` so both queues have a consumer.
Close signup after creating the initial operator. See the Railway section below for
per-service variables and ZIP and sandbox rollout steps.

For local startup, use `node scripts/setup-env.mjs` then
`docker compose --profile app up -d --build`; the Compose migration job runs before web and
worker. ZIP uploads are disabled by default; set `ZIP_UPLOADS_ENABLED=true` only for local
ZIP-ingestion development. For production, run the one-shot migrate target as a release step before rolling
out either application target. Never run schema resets in deployment.

## Sandbox Docker access

By default no container gets Docker access, the worker runs with `SANDBOX_ENABLED=false`, and **no repository code ever
runs**: code-engine runs end with a diff for review.

To let the worker run approved tests in sandbox containers, add the opt-in override:

```bash
export DOCKER_SOCKET_GID=$(stat -c %g /var/run/docker.sock)   # Linux; Docker Desktop: 0
docker compose -f docker-compose.yml -f docker-compose.sandbox.yml --profile app up -d --build
```

[docker-compose.sandbox.yml](../docker-compose.sandbox.yml) sets `SANDBOX_ENABLED=true`, mounts the Docker socket into
the worker only, and adds the socket's group to the worker's unprivileged user (`group_add`); the worker still does not
run as root. The network-enabled install step stays off unless `SANDBOX_INSTALL_ENABLED=true` is also set, and each run
still needs the user's approval of the exact command (and a separate approval for the install step).

**What this costs.** The Docker socket is an API with full control of the Docker engine. Whoever controls the worker
process can start a privileged container, mount the host's root filesystem and so become root on the Docker host. A
read-only mount does not help (the socket is not a file being written). Mounting it moves the worker into the host's
trust boundary. Mitigations, in order of effect:

1. Run the worker (or the whole stack) on a **dedicated VM or host** that holds nothing else of value.
2. Use **rootless Docker**, so "root on the engine" is an unprivileged host user.
3. Install **gVisor** and set `SANDBOX_RUNTIME=runsc`, so test containers do not share the host kernel directly.
4. Keep the install step off unless needed; its network access is not restricted to the package registries.

**What does not change.** Repository code still runs only in per-command containers with `--network none` (except the
approved install step), a read-only root filesystem, a non-root user, all capabilities dropped, `no-new-privileges`,
process/memory/CPU/time limits, no host directory and no Docker socket ([code-engine.md](code-engine.md#sandbox)). The
worker copies the workspace into a per-run volume with `docker cp`; host paths are never mounted into sandbox containers,
which is why the worker can drive the sandbox from inside its own container without path translation.

**Alternatives considered.** Docker-in-Docker needs `--privileged`, which is worse than the socket. A socket-filtering
proxy cannot help much: the sandbox needs to create containers, volumes and copy files, which is exactly the
dangerous part of the API.

## Database migrations

- In compose, the `migrate` service applies pending migrations on every `up`; it is idempotent.
- Elsewhere: `docker compose run --rm migrate`, or `npm run db:deploy` with `DATABASE_URL` set.
- CI applies every migration to an empty PostgreSQL and checks that the result matches `schema.prisma`
  (`prisma migrate diff --exit-code`), so a schema change without a migration fails the build ([ci.md](ci.md)).

## Operations

| Task | Command |
|---|---|
| Status and health | `docker compose ps` (web shows `healthy`), `curl -s localhost:3000/api/health` |
| Logs | `docker compose logs -f web worker` (structured JSON; no task text, prompts, file contents or keys) |
| Upgrade | `git pull && docker compose --profile app up -d --build` (migrations run first) |
| Back up | `docker compose exec postgres pg_dump -U doctor project_doctor > backup.sql` |
| Stop / remove data | `docker compose --profile app down` / add `--volumes` to delete the database and uploads |

## Railway (staging)

A staging or demo deployment on [Railway](https://railway.com). Compose cannot be deployed there as one service: each
container is its own Railway service, and a Railway volume belongs to one service only.

**Services.** Every application service builds from the repository root with this `Dockerfile`. The existing
Dockerfile declares `ARG APP_TARGET=migrate` and ends with `FROM ${APP_TARGET}`. Set `APP_TARGET=web`, `worker` or
`migrate` as a service build variable for each Railway service. Railway documents passing declared Dockerfile `ARG`
values from build-time variables ([Dockerfiles](https://docs.railway.com/builds/dockerfiles)); leave the Dockerfile path
at the repository-root `Dockerfile`. In each service's settings, select its
[custom config file](https://docs.railway.com/config-as-code) from the table below.
These files configure the builder, restart policy and web readiness check. Set
`APP_TARGET` separately in Railway before building. The Dockerfile defaults to the migration target.

| Service | Config file path |
|---|---|
| web | `/deploy/railway/web.json` |
| worker | `/deploy/railway/worker.json` |
| migrate | `/deploy/railway/migrate.json` |

### Connect an existing staging environment

Use the [Railway CLI](https://docs.railway.com/cli) from the repository root.
On Windows, use `railway.cmd` if PowerShell blocks npm scripts. With the local
temporary install, set `$railway = '.\.tmp\railway-cli\node_modules\.bin\railway.cmd'`
and use `& $railway` in place of `railway`. Never paste tokens into Git or chat.

```sh
railway login
railway whoami
railway list
railway link --project <existing-project-id> --environment staging
railway status
```

Verify the project, environment, approved capacity and costs before provisioning or building.
Stop if any action would incur new charges. Keep automatic deploys off until migration order
is controlled. Use the same reviewed Git revision for all three services, with the repository
root as the build context. The custom config files must exist on that revision. Create or use
**isolated staging** Postgres and Redis instances with persistent volumes. Check Redis
`maxmemory-policy=noeviction` and persistence before starting BullMQ. Never point staging
at a production database, queue or object prefix.

| Service | Source | `APP_TARGET` | Networking | Health check | Restart policy |
|---|---|---|---|---|---|
| `web` | this repository | `web` | Public Railway domain, target port 3000 | `/api/health` | On failure |
| `worker` | this repository | `worker` | Private only (no domain, no port) | Docker image probe is loopback-only. Railway monitoring is unverified. | On failure |
| `migrate` | this repository | `migrate` | Private only | none | Never (run once per release) |
| Postgres | Railway PostgreSQL 17 | — | Private only: **no TCP proxy** | — | — |
| Redis | Railway Redis | — | Private only: **no TCP proxy** | — | — |

Leave the start commands empty (each image has its own) and run one replica of each. Railway applies none of compose's
`read_only`, `cap_drop` or `no-new-privileges` settings; the images still run as the unprivileged `node` user.

**Variables** (names only; values are set in Railway, never committed):

| Service | Variables |
|---|---|
| `web` | `APP_TARGET=web`, `PORT`, `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `APP_URL`, `TRUST_PROXY`, `SIGNUP_ENABLED`, `ZIP_UPLOADS_ENABLED=false`, `SANDBOX_ENABLED=false`, `AI_PROVIDER` and selected provider settings, `LOG_LEVEL` |
| `worker` | `APP_TARGET=worker`, `WORKER_ROLE=all`, `DATABASE_URL`, `REDIS_URL`, `SANDBOX_ENABLED=false`, same AI provider settings as web, `WORKER_CONCURRENCY=1`, `ENGINE_CONCURRENCY=1`, `CLONE_TIMEOUT_SECONDS=120`, `CLONE_DEPTH=500`, `OSV_ENABLED=false`, `LOG_LEVEL=info` |
| `migrate` | `APP_TARGET=migrate`, `DATABASE_URL` |

- With services named Postgres and Redis, set `DATABASE_URL=${{Postgres.DATABASE_URL}}`
  and `REDIS_URL=${{Redis.REDIS_URL}}` via Railway references. Verify the referenced hosts
  are private. Give migrate only the database reference and its target. Set a fresh
  random `JWT_SECRET` (at least 32 random bytes encoded as hex) on web only.
  Keep secrets in service variables, never in `NEXT_PUBLIC_*`, Docker build arguments or JSON.
- For web and worker explicitly set `ZIP_UPLOADS_ENABLED=false`, `ARTIFACT_STORAGE_DRIVER=local`,
  `SANDBOX_ENABLED=false` and `SANDBOX_INSTALL_ENABLED=false`. Use `AI_PROVIDER=gemini`,
  `GEMINI_MODEL=gemini-3.5-flash-lite` (previously tested locally, verify availability),
  `AI_MAX_REQUESTS=3` and a dedicated `GEMINI_API_KEY` only when zero-cost access is confirmed.
  The cap resets on process restart. Keep provider calls off until authorized.
- `PORT=3000` on `web`, matching the domain's target port: the server listens on `PORT`, which Railway may otherwise
  set to its own value. `APP_URL` must be the exact public origin (`https://<name>.up.railway.app`): every POST,
  including sign-in, is checked against it.
- `DATABASE_URL` and `REDIS_URL` reference the private connection strings of the Postgres and Redis services. If the
  environment's private network is IPv6-only, ioredis needs `?family=0` on `REDIS_URL`.
- The initial URL-only deployment can use the default `ARTIFACT_STORAGE_DRIVER=local`. Before enabling ZIP uploads,
  set `ARTIFACT_STORAGE_DRIVER=s3` and the same bucket and prefix on the web and workers. Keep the bucket private,
  enable provider-side encryption and require TLS. Use separate
  web credentials (`PutObject`, `GetObject` for HEAD, `DeleteObject`) and worker credentials (`GetObject`, `DeleteObject`,
  `ListBucket` restricted to the configured prefix). `S3_FORCE_PATH_STYLE=true` is for providers such as MinIO.
- Keep ZIP off on the public staging web until the isolated storage checks below pass.
- Keep `SANDBOX_ENABLED=false` and `SANDBOX_INSTALL_ENABLED=false` during the initial deployment. The Railway worker
  handles planning and patches for review with its Docker socket unmounted.
- To enable the sandbox, first verify the VM against isolated staging queues. Pause new engineering submissions
  during cutover and let active engineering jobs finish. Change the Railway worker to `WORKER_ROLE=analysis`
  before starting the VM consumer against production queues. The VM runs with `WORKER_ROLE=engineering`, the same
  PostgreSQL/Redis and S3 configuration, and `SANDBOX_ENABLED=true`. Once it is healthy, set
  `SANDBOX_ENABLED=true` on web to expose test approval, then resume submissions.
- `AI_PROVIDER=gemini` with a key from a Google Cloud project without billing, and a small `AI_MAX_REQUESTS`. Leave the
  `ANTHROPIC_*` and `XAI_*` variables unset; nothing falls back to another provider.
- `SIGNUP_ENABLED` unset (closed). Open it only to create the staging accounts, then close it again.
- `TRUST_PROXY=false` unless Railway's proxy is confirmed to overwrite `X-Forwarded-For`; until then the per-IP limits
  apply to all clients together.

**Order.** Back up Postgres, confirm Redis is ready, then deploy only `migrate`.
Its image runs `/app/node_modules/.bin/prisma migrate deploy` in `/app/packages/db`.
Require exit 0 and check for unfinished migrations. Deploy `worker`, verify both queue-ready
log entries and run the loopback probe below inside the worker. Then deploy `web`.
Expose only the web domain. Repeat the migration gate before every release. Do not set
an extra start command or put migrations in every replica.

```sh
node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
curl -fsS https://<staging-host>/api/health
```

Expect HTTP 200 with database and Redis both `ok`. Railway's [HTTP health checks](https://docs.railway.com/deployments/healthchecks)
continue after deployment for non-serverless services. Keep the worker always running.
Its probe listens on loopback, so monitor it separately alongside queue age and completions.

Private service references use Railway's private DNS (`SERVICE_NAME.railway.internal`) and remain inside that
environment's private network ([Private Networking](https://docs.railway.com/networking/private-networking)). Reference
the database and Redis connection variables into both `web` and `worker`; do not add public TCP proxies for either
service. Keep `DATABASE_URL` TLS enabled when the provider's connection URL supports it. `APP_URL` is the public HTTPS
web origin, not a private hostname.

Railway's volume is attached to one service ([volume reference](https://docs.railway.com/volumes/reference)); it does
not provide a shared upload directory. The S3 adapter lets `web` and workers share private ZIPs without a shared disk.
Leave ZIP disabled until actual provider credentials are configured and the end-to-end storage smoke test passes.
Public GitHub URL analysis uses worker-local temporary storage. Do not mount the same database or workspace volume into
multiple services.

### Staging acceptance and rollback

1. Keep signup closed except during a restricted bootstrap window. Register two controlled
   accounts, close signup, sign out and back in. Check the cookie for Secure, HttpOnly
   and SameSite=Lax. Expect 401 from anonymous `GET /api/repositories`, 403 from
   foreign-origin writes and 404 from the second account reading the first account's analysis.
2. Submit a small public GitHub URL, wait for COMPLETED and check its health score,
   findings and history. Restart the idle worker and verify its probe and another job.
   Reopen the prior analysis after a fresh login. Verify ZIP submission returns 403.
3. On a public fixture approved for transmission, select a real finding, request a Gemini
   plan, verify its evidence and approve the scope. Check the generated diff and download
   patch and report. With the sandbox disabled there must be no test execution.
4. Record revision, migration state, timestamps, request IDs and outcomes without
   credentials, source code or prompts. Alert on repeated 503 responses, failed jobs,
   rising queue age, Redis eviction, database space, provider errors and budget usage.
5. On failure close signup, ZIP and sandbox gates, pause submissions, drain active jobs
   and retain logs. Redeploy the previous known-good **schema-compatible** worker and
   web revisions with their prior settings. Recheck both probes and a fresh analysis.
   For incompatible schemas stop writes and use a reviewed forward migration or
   [restore to a separate database](DATABASE.md). Never reset a shared database or
   replay pending engineering approvals automatically.

### Private staging storage

For AWS S3 select a private, encrypted bucket with public access blocked and TLS required.
Use `ARTIFACT_STORAGE_DRIVER=s3`, `S3_BUCKET=<staging-bucket>`, `S3_REGION=<bucket-region>`,
`S3_PREFIX=staging/project-doctor`, `S3_FORCE_PATH_STYLE=false`, `S3_REQUEST_TIMEOUT_MS=30000`
and `MAX_UPLOAD_MB=50` consistently. Leave `S3_ENDPOINT` unset for AWS. Set separate
`S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` per service, plus `S3_SESSION_TOKEN`
for temporary credentials. Rotate before expiry. Restrict policies to these actions:

| Principal | Object actions on `arn:aws:s3:::<staging-bucket>/staging/project-doctor/uploads/*` | Bucket action |
|---|---|---|
| web | `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` | none |
| analysis or combined worker | `s3:GetObject`, `s3:DeleteObject` | `s3:ListBucket` on bucket ARN with `StringEquals` for `s3:prefix=staging/project-doctor/uploads/` |
| engineering-only VM | `s3:GetObject` | none |

For [Cloudflare R2](https://developers.cloudflare.com/r2/api/s3/tokens/) use
`S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com` and `S3_REGION=auto`.
Use a dedicated bucket per environment. Standard R2 object read/write tokens grant
broader permissions than these AWS policies. Prefer AWS for strict action separation.

Keep public ZIP intake disabled. In an isolated staging environment, put a small
controlled ZIP through the web identity, verify HEAD, read it as the worker, compare
bytes and reject it with a smaller read limit. Check missing, oversized and stalled
responses, denied cross-prefix access, then delete only the test object. A denied
HEAD can return 403 without ListBucket. Confirm deletion as the listing worker.
With restricted staging access test ZIP analysis, failed-analysis retry within 24 hours,
and owned repository deletion. Check the hourly sweep after its one-hour grace period.
Enable public ZIP intake only after these checks succeed. Disable intake first on
rollback and keep the old bucket and worker credentials available for existing jobs.

### Dedicated sandbox host

`docker-compose.sandbox-worker.yml` prepares the existing worker image on a dedicated hardened
Linux VM. It consumes the existing BullMQ engineering queue, uses worker-scoped S3 credentials, binds health to
loopback only and publishes no ports. Set `DOCKER_SOCKET_GID` for the host socket group. Install and test gVisor before
using the compose default `SANDBOX_RUNTIME=runsc`; otherwise explicitly set `runc` only on a dedicated disposable VM.
The worker container is resource-limited. Only it receives the Docker socket, which remains root-equivalent on the VM.
Do not mount host paths into test containers; the existing driver copies each approved workspace into a private volume.

Before enabling tests on the Railway web, verify the complete sandbox test on staging: approval gate, no-network test
container, resource/time limits, cleanup, cancellation and worker restart recovery. Keep `SANDBOX_INSTALL_ENABLED=false`
unless the separately approved dependency install path is validated. Railway's private DNS is not reachable from an
external VM by default. Establish an approved private route with working DNS first.
Use verifiable server certificates (`sslmode=verify-full` for PostgreSQL and `rediss://`
for Redis) and restrict access to the VM. Do not disable certificate verification.
If private TLS endpoints and authenticated Redis are unavailable, leave the VM offline.

On a dedicated, patched Linux VM with Docker Engine, Compose v2 and gVisor, deny inbound
access except managed administration. Use a clean checkout of the reviewed revision.
Install a mode 0600 file at `/etc/project-doctor/sandbox.env` outside the checkout.
Set `DATABASE_URL`, `REDIS_URL`, `AI_PROVIDER`, provider key, model, request cap and
the engineering S3 settings above. Use only isolated staging resources for rehearsal.
The VM Compose file enables tests immediately on its queue. Drain the combined worker
and switch it to analysis-only first. Keep web approvals disabled until verification.

```sh
set -eu
export DOCKER_SOCKET_PATH=/var/run/docker.sock
test -S "$DOCKER_SOCKET_PATH"
export DOCKER_SOCKET_GID="$(stat -c %g "$DOCKER_SOCKET_PATH")"
export SANDBOX_RUNTIME=runsc
docker info --format '{{json .Runtimes}}' | grep -q '"runsc"'
dc() { docker compose --env-file /etc/project-doctor/sandbox.env -f docker-compose.sandbox-worker.yml "$@"; }
dc config --quiet
dc build sandbox-worker
dc up -d --no-build --wait --wait-timeout 120 sandbox-worker
dc ps
dc exec -T sandbox-worker node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
```

Check actual execution on a restricted staging web with an approved test fixture.
Verify the run uses `runsc`, a digest-pinned image, non-root test user, read-only
root, no host paths or inherited credentials, no network, 1 CPU, 1024 MiB, 256 PIDs
and a 300-second test timeout. Check forced timeout and cleanup. Keep installation
disabled. To roll back, disable approvals, drain jobs, run `dc stop sandbox-worker`
and restore `WORKER_ROLE=all` with sandbox off on Railway. Never run competing
engineering consumers with different execution policies.

**Cost.** Four always-on Railway services (web, analysis worker, Postgres, Redis), one migration run per release, plus
the separately hosted engineering VM when sandbox execution is enabled. Set a project usage limit before any paid deploy.

## Known limitations

- Images are built locally; no registry publishing or image signing yet.
- The worker image carries TypeScript sources and `tsx` rather than a bundle.
- No TLS termination in the stack; bring your own reverse proxy.
- With the sandbox override the worker is root-equivalent on the Docker host (above).
