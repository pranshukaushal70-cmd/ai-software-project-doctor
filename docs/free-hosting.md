# Public demo with a ₹0 hosting budget

Checked 2026-12-21. Target a small, invitation-only demo with a public HTTPS URL.
No provider guarantees future free capacity or pricing. Stop at any checkout,
upgrade, new payment obligation or nonzero estimate. A usage alert alone cannot cap charges.

## Choose a route

| Service | Recurring allowance or condition | Decision |
|---|---|---|
| [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | Home region A1 Flex, 1,500 OCPU-hours and 9,000 GB-hours monthly, equivalent to 2 OCPUs and 12 GB. Across the tenancy, 200 GB boot and block storage, five volume backups and 10 TB outbound monthly. | Preferred. One VM hosts Caddy, web, both worker queues, PostgreSQL, Redis and local volumes. No paid load balancer, managed database or bucket. |
| [Render Free](https://render.com/docs/free) | 750 web instance hours per workspace per month. Sleeps after 15 minutes idle, ephemeral disk, bandwidth and build quotas. | Web only in a workspace **without a payment method**. Overages can be billed with a card. Expect cold starts and suspension at limits. |
| [Neon Free](https://neon.com/pricing) | 100 CU-hours, 1 GB storage and 5 GB egress per project monthly. | PostgreSQL for occasional demos. Even 0.25 CU continuously for 31 days is 186 CU-hours. |
| [Upstash Redis Free](https://upstash.com/pricing/redis) | Budget for 250 MB, 500,000 commands and 10 GB bandwidth monthly. | Use the TCP TLS endpoint. Even [idle BullMQ workers issue commands](https://upstash.com/docs/redis/integrations/bullmq). |
| [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | Standard includes 10 GB-month, 1M Class A and 10M Class B operations per month. | Excluded. [Subscription checkout](https://developers.cloudflare.com/r2/get-started/) and metered overages are incompatible with a hard zero ceiling. The S3 adapter remains available. |
| [GitHub Student Developer Pack](https://education.github.com/pack) | [Verified enrollment](https://docs.github.com/en/education/about-github-education/github-education-for-students/apply-to-github-education-as-a-student) and age requirements apply. Azure credit for eligible students aged 18+ is limited. | Optional learning benefit. Do not base availability on credits or a renewable student status. |

The [Oracle signup rules](https://www.oracle.com/cloud/free/faq/) allow one account per
person and require identity verification, normally with an eligible card. A temporary
bank authorization can reserve funds. If even a hold is unacceptable, skip signup.
The US$300 trial expires after at most 30 days. Use only Always Free resources,
never upgrade to Pay As You Go, and check your own Console for available capacity,
prior allocations and eligibility. Idle instances can be reclaimed after seven days
under Oracle's utilization criteria. Keep off-host backups. If A1 capacity is unavailable,
try another availability domain in the same home region or use the fallback.

## Single Ubuntu ARM64 host

1. Check the remaining tenancy quotas. Create one **Always Free eligible**
   Ubuntu 24.04 ARM64 instance, `VM.Standard.A1.Flex`, 2 OCPUs, 12 GB, 80 GB
   balanced boot volume, only if all are free in the Console. In a 31-day month
   this uses 1,488 OCPU-hours and 8,928 GB-hours. Do not run another A1 on
   that allowance. Use an SSH public key, a public subnet with Internet Gateway
   and a free public address. No NAT gateway or paid DNS zone is needed.
2. In **all** applicable OCI security lists and network security groups, restrict
   TCP 22 to your own IP /32, allow TCP 80 for ACME and initially allow TCP 443
   only from your IP. Remove other broad ingress. Check IPv6 separately if used.
   Do not open 3000, 3001, 5432, 6379 or Docker ports. Keep the host firewall
   enabled. [Docker publishes ports outside many UFW rules](https://docs.docker.com/engine/install/ubuntu/),
   so enforce the perimeter in OCI too. Point an existing DNS A record or a
   [free DuckDNS subdomain](https://www.duckdns.org/) at the address. Omit AAAA
   unless IPv6 works. Keep DNS provider tokens outside the repository.
3. SSH in as `ubuntu`. Install Docker Engine and the Compose plugin from
   [Docker's Ubuntu repository](https://docs.docker.com/engine/install/ubuntu/).
   Use Compose 2.24.4+ for [merge tags](https://docs.docker.com/reference/compose-file/merge/).
   Do not add the app user to the Docker group.

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo docker compose version
uname -m  # aarch64
git clone --branch deploy/free-tier https://github.com/pranshukaushal70-cmd/ai-software-project-doctor.git
cd ai-software-project-doctor
git rev-parse HEAD  # compare with the reviewed revision before running
```

4. For a **new** deployment only, create a private environment file outside the
   checkout. This refuses to overwrite an existing file. Use a literal DNS name
   without a scheme or port. Never reuse development secrets.

```bash
read -rp 'Public DNS name: ' host
sudo install -d -m 700 /etc/project-doctor
sudo bash -euc '
  umask 077
  set -C
  {
    printf "PUBLIC_HOST=%s\n" "$1"
    printf "POSTGRES_PASSWORD=%s\n" "$(openssl rand -hex 32)"
    printf "JWT_SECRET=%s\n" "$(openssl rand -hex 32)"
    printf "FREE_SIGNUP_ENABLED=false\nFREE_AI_PROVIDER=baseline\n"
  } > /etc/project-doctor/oci.env
' -- "$host"
```

5. Use this function from the checkout on every SSH session. Keep the file private
   and avoid printing resolved Compose configuration. Do not add other overlays.
   The base stack and OCI overlay use different project names and volumes.

```bash
dc() { sudo docker compose --env-file /etc/project-doctor/oci.env -f docker-compose.yml -f docker-compose.oci.yml --profile app "$@"; }
dc config --quiet
dc build migrate && dc build worker && dc build web
dc up -d --no-build --wait --wait-timeout 180
dc ps -a
dc exec -T postgres psql -U doctor -d project_doctor -Atc 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'
dc exec -T redis redis-cli ping
dc exec -T worker node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
curl -fsS "https://$host/api/health"
```

Compose starts PostgreSQL and Redis, then runs the existing one-shot Prisma
`migrate deploy` before either application. Require exit 0, all migrations
(currently nine), PONG, healthy containers and HTTP 200. Caddy obtains and renews
[HTTPS certificates](https://caddyserver.com/docs/automatic-https) and forwards to
the private web port. Caddy must be the only ingress because web trusts its
[forwarding headers](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
The database and Redis share an internal-only network with the app. Only the
application services see the workspace. Only Caddy publishes ports.

6. While 443 is restricted to you, set `FREE_SIGNUP_ENABLED=true` with
   `sudoedit /etc/project-doctor/oci.env`, then run
   `dc up -d --no-deps --no-build --wait web`. Register controlled accounts over
   HTTPS. Set it back to false, repeat that command, and confirm new registration
   is closed. Then open 443 publicly if desired. Never expose a registration
   window on an unrestricted public demo.
7. Verify login, logout, anonymous 401, cross-account 404, demo and a small public
   repository. Check history after login. Keep ZIP and sandbox disabled. The
   named workspace permits a later controlled ZIP test on this single host.
   No process has Docker access. Keep dependency installation disabled.

## Fallback when A1 is unavailable

Use this as a scheduled demo. Local hardware, existing internet and power must
already be available without incremental cost. If any provider asks for billing
or the quotas are insufficient, stop and keep the existing local installation.

1. Create a separate free Neon PostgreSQL project and free Upstash Redis database.
   Use TLS with certificate verification. Keep eviction disabled. Obtain
   [Neon's pooled and direct URLs](https://neon.com/docs/guides/prisma) and
   the Upstash `rediss://` connection string. REST tokens and HTTP URLs do not work.
   Store these in a private local file outside the repository, one per line:
   `NEON_DIRECT_URL`, `NEON_POOLED_URL`, `UPSTASH_TLS_URL`. Never print them in logs.
2. From the checkout, run the standalone worker configuration. Substitute the
   real private file path. The migration uses direct PostgreSQL, while web
   and worker share the pooled URL. The standalone worker has its own volume.

```bash
demo() { docker compose --env-file "$HOME/.pd-demo.env" -f docker-compose.demo-worker.yml "$@"; }
demo --profile migration config --quiet
demo --profile migration build migrate worker
demo --profile migration run --rm migrate
# Only after migration exits successfully
demo up -d --no-build --wait worker
demo ps
```

3. In a Render workspace without a payment method, use the reviewed branch and
   Blueprint path `deploy/render/render.yaml`. Review the preview for one Free
   web service only. Set `DATABASE_URL` to the pooled URI, `REDIS_URL` to the TLS URI
   and `APP_URL` to the exact assigned HTTPS origin. If Render changes the name,
   correct the origin before use. `APP_TARGET=web` selects the root Dockerfile's
   web image. [Render passes variables to Docker builds](https://render.com/docs/docker),
   so never declare secret build arguments. Use the built-in HTTPS hostname.
4. Bootstrap accounts privately before sharing the URL. Leave Render signup off.
   One option is a temporary local web container using the same pooled URL and
   Redis, its own random session secret and a loopback-only binding. Never run
   local E2E reset scripts against cloud data. Verify `/api/health`, login,
   a complete analysis and saved findings. Expect cold starts, and check Redis
   usage and Neon storage and CU-hours after a short demo. Keep web ZIP
   uploads disabled because Render and your worker have no shared disk.
5. Drain active jobs and run `demo stop worker` after use. Suspend the web
   service between demos. The worker probes both stores and reconciles jobs
   every minute, which can prevent [Neon scale-to-zero](https://neon.com/docs/introduction/plans).
   Avoid keep-alive pings. When the worker is offline jobs wait. Do not promise
   unattended processing or unlimited storage.

## AI, maintenance and rollback

Both routes start with the existing baseline evidence planner. No model call or
AI patch generation is possible in that mode. For real patches only use a
[Gemini Free Tier](https://ai.google.dev/gemini-api/docs/billing) project with
**no billing attached**, a model currently eligible for free requests and code
you can share. Set `FREE_AI_PROVIDER=gemini`, `FREE_GEMINI_API_KEY` and
`FREE_GEMINI_MODEL` privately on the host. On Render set the corresponding
`AI_PROVIDER`, `GEMINI_API_KEY` and `GEMINI_MODEL` variables. Recreate the
affected web and worker services. Verify a scoped plan, approval, diff and
download. The three-request limit is per process and resets on restart. It is
not a billing limit. Never connect paid keys or a public Docker socket.

Monitor `dc ps -a`, `dc stats --no-stream`, `df -h`, queue depth, health and
provider dashboards. Before upgrading, record the revision and save an encrypted
off-host [database backup](DATABASE.md), protected environment file and any
required workspace data. Confirm a restore in an isolated database. Protect
the Caddy data volume because it contains private keys. Drain work before
upgrading. If a release fails, stop intake and redeploy the last compatible
revision using the same project name, private configuration and volumes.
For schema incompatibility, restore separately or apply a reviewed forward
migration. Never reset the database or remove persistent volumes.
