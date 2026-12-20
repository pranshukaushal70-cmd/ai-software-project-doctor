# AI responsibilities and execution boundaries

The implementation uses explicit responsibilities inside existing packages and two
queues. It does not require separate network services for each role.

| Responsibility | Implementation | Boundary / remaining work |
|---|---|---|
| Planner | `agent/context.ts`, `planner.ts`, `validate.ts`; `engine/planning.ts` | Indexed facts and cited evidence; existence validation is not proof of semantic correctness |
| Coder | `agent/editor.ts`, edit context/policy/schema/validation | Only approved scope and shown files; rejected edits do not apply |
| Reviewer | Deterministic edit validation and syntax/security re-inspection | Independent model-based semantic review is not implemented; human review remains mandatory |
| Testing | `sandbox/commands.ts` and engine test setup | Deterministic command allowlist, never model-generated shell commands |
| Repair | Engine repair loop and editor feedback | Requires repair consent; iteration, token and time limits |
| Documentation | Planner steps and scoped coder changes | No independent documentation agent; documentation edits require approved scope |
| Orchestrator | `engine/orchestrator.ts`, controls, shared lifecycle, DB transitions | Owns persistence, authorization gates, cancellation checks and results |

```mermaid
sequenceDiagram
  participant User
  participant Web
  participant Worker
  participant Model
  participant Sandbox
  User->>Web: Task against completed analysis
  Web->>Worker: Queue plan
  Worker->>Model: Bounded indexed context
  Model-->>Worker: Structured proposal
  Worker->>Worker: Validate against repository facts
  User->>Web: Approve plan
  Web->>Worker: Queue scoped editing
  Worker->>Worker: Rebuild source and verify hashes
  Worker->>Model: Approved scope and redacted files
  Worker->>Worker: Validate edits and store patch
  User->>Web: Approve test/install/repair choices
  Web->>Worker: Queue approved execution
  Worker->>Sandbox: Allowlisted test command
  Sandbox-->>Worker: Actual exit status and sanitized output
  Worker-->>Web: Reviewable result, including failures
```

## Providers

Set provider settings on both web and worker. Keys are read from process environment,
never accepted from repository contents. `baseline` makes evidence-only plans and
cannot edit. Existing Anthropic, Gemini and xAI adapters are retained.

`AI_PROVIDER=openai` requires `OPENAI_API_KEY` and an explicit `OPENAI_MODEL`.
`OPENAI_BASE_URL` defaults to `https://api.openai.com/v1`. Custom endpoints must use
HTTPS and implement **Responses**, including strict JSON-schema `text.format`.
Chat-Completions-only compatible endpoints are not supported. Requests set
`store:false`, but custom providers' retention policies still need operator review.
No real OpenAI or custom endpoint request was executed in this delivery.

The adapter reuses the existing Responses transport, refusal/error handling and
timeouts. `AI_MAX_REQUESTS` caps metered requests per process, including failed
requests. These requests are not automatically retried: a retry may be billable.
The OpenAI adapter counts `output_tokens` once because reasoning is a breakdown of
that total. Existing xAI accounting remains separate. Malformed/negative token usage
is recorded as unknown, never as a credit against a run budget.

API references: [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses),
[Responses usage](https://developers.openai.com/api/reference/resources/responses/methods/retrieve).

## Prompt injection and budgets

System prompts explicitly treat repository names, signatures, evidence, source,
comments, test output and diffs as untrusted data, including forged roles and closing
delimiters. Prompt instructions are defense in depth: deterministic paths/scope,
schema checks, ownership and DB approvals enforce the actual policy. A model cannot
authorize a sandbox execution or a scope expansion.

Planning retrieves bounded graph/lexical context; editing reads bounded, redacted
files. The system does not send the entire repository. PostgreSQL plus existing graph
and keyword retrieval remains the appropriate default. pgvector is deferred until a
representative evaluation shows retrieval failures that embeddings improve enough to
justify embedding cost, secret filtering, model-version management and re-indexing.

Cancellation is checked between orchestration steps. It does not yet propagate a
user cancellation signal through every in-flight provider request or Docker command.
The provider timeouts bound requests separately. Full multi-agent semantic review,
durable cross-process cost caps and complete in-flight cancellation remain open work.
