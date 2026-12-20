# Database and data lifecycle

PostgreSQL is the durable source of truth. Prisma 7 owns the schema and migrations
in `packages/db/prisma`. Redis contains queue state and rate-limit counters, not
the canonical analysis, approvals or results.

```mermaid
erDiagram
  User ||--o{ Session : authenticates
  User ||--o{ Repository : owns
  Repository ||--o{ Analysis : records
  Repository ||--o{ FindingTriage : remembers
  Analysis ||--o{ File : indexes
  Analysis ||--o{ Finding : detects
  Analysis ||--o{ Dependency : measures
  Analysis ||--o{ CodeSymbol : indexes
  Analysis ||--o{ FileDependency : resolves
  Analysis ||--o{ EngineeringTask : grounds
  EngineeringTask ||--o{ EngineeringPlan : plans
  EngineeringPlan ||--o{ EngineeringRun : executes
  EngineeringRun ||--o{ EngineeringChange : proposes
  EngineeringRun ||--o{ SandboxExecution : tests
  EngineeringRun ||--o{ EngineeringRunEvent : audits
  Analysis ||--o{ Report : snapshots
```

## Compatibility and migrations

Use `npm run db:deploy` for existing migrations; `npm run db:migrate` creates a
development migration. Generate the client with `npm run db:generate` after schema
changes and review its diff. Do not regenerate over someone else's uncommitted
generated-client changes. The December production hardening changes introduce no
schema migration and preserve Prisma 7.10.0.

CI applies migrations to an empty PostgreSQL database and checks schema drift.
Local migration execution on 2026-12-18 failed with P1001 because PostgreSQL was
not reachable. That attempt does not establish migration compatibility on a live DB.

## Consistency

- An analysis becomes consumable only at `COMPLETED`. Stages write incremental
  results, so table contents alone do not establish successful analysis.
- Analyzer version, commit SHA, file hashes and scoring weights record provenance.
- Exact-commit requests reuse `Analysis.commitSha`; the worker fetches and verifies
  that exact SHA before completion. A queued SHA is a requested target, not proof
  that it was fetched.
- Engineering run transitions use transactional compare-and-set plus an audit
  event. Test/install/repair approval gates are enforced during transitions.
- Reports are immutable through the application API and deduplicated by subject
  and content fingerprint. They can still be removed by ownership cascade.
- Repository URL lookup avoids ordinary duplicate submissions per owner and branch;
  it has no database unique constraint, so simultaneous submissions can race.
- Analysis creation and Redis enqueue remain separate operations. A transactional
  outbox remains a production reliability gap. The worker now republishes durable
  pending analyses/plans/approved run starts after a grace period, using identical
  queue IDs; this repairs the ordinary process-crash window but does not provide a
  general lease or replay protocol for in-flight execution after Redis data loss.

## Retention and deletion

`DELETE /api/repositories/:id` checks ownership and refuses active analyses,
pending/running plans and active/waiting engineering runs. The guarded delete runs
at serializable isolation; serialization conflicts must be retried by the caller.
Foreign-key cascades remove analysis results, tasks, plans, runs, patches, events,
reports and triage. Upload removal follows durable DB deletion; failed file cleanup
is retried by the worker's orphan sweep. A live PostgreSQL concurrency/cascade test
is still required before production sign-off.

Completed ZIP archives remain for source reconstruction. Failed ZIP archives remain
quarantined for a 24-hour retry window, based on upload modification time; the hourly
sweep then expires them. Uploads younger than one hour are protected while repository
creation is in flight. A queued/running retry protects its archive from expiry.
Already-expired uploads require a fresh upload. Temporary analysis/run workspaces
are disposed after work; cleanup after an abrupt host/process kill needs separate
operational reconciliation.

## Backups and recovery

Back up PostgreSQL with `pg_dump --format=custom` and restore into an isolated empty
database using `pg_restore`. Use operator-managed credentials, restricted filesystem
permissions, encrypted backup storage and a retention policy. Never paste connection
strings into reports or tickets. In local storage mode, back up the upload volume consistently with DB
metadata: database-only recovery cannot reconstruct ZIP projects or their patches.

Regularly restore a backup to an isolated environment, apply pending migrations,
verify row counts/ownership, fetch a completed report and rebuild a retained ZIP
analysis. Record the actual restore time and data loss window. Redis AOF is enabled
by Compose, but it does not replace PostgreSQL or an outbox. Do not replay engineering
execution jobs without their persisted approvals. No restore drill was executed in
this environment.
