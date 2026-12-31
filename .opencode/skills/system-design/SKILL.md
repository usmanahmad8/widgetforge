---
name: system-design
description: Repeatable method for designing reliable, secure, maintainable software systems.
---

# System Design Playbook

Use this skill for new services, major features, integrations, data-model changes, or
cross-cutting refactors.

## Design sequence

1. Problem framing: users, pain point, business/product outcome.
2. Requirements: functional, non-functional, constraints, exclusions.
3. Baseline: inspect existing code, architecture, traffic assumptions, and operational limits.
4. Decomposition: modules, responsibilities, interfaces, trust boundaries.
5. Data: entities, ownership, consistency, indexes, retention, migration.
6. Interfaces: APIs, events, schemas, idempotency, versioning, error contracts.
7. Runtime: sync/async boundaries, queues, caching, concurrency, retries, timeouts.
8. Security: identity, authorization, tenant boundaries, threat model, secrets.
9. Resilience: dependency failures, degradation, backpressure, recovery, rollback.
10. Operations: metrics, logs, traces, alerts, runbooks, deployment.
11. Economics: compute, storage, bandwidth, model inference, third-party quotas.
12. Validation: test strategy, load assumptions, acceptance criteria.

## Required design document

Use `docs/architecture/templates/system-design-template.md`. Mark each statement as
confirmed, proposed, assumption, or open question where ambiguity matters. Prefer the
simplest architecture that satisfies the requirements. Do not introduce a microservice,
queue, cache, or database solely because it is fashionable.
