---
description: Implement a feature using WidgetForge architecture, tests, and security rules.
---

Implement the requested feature as a complete, minimal vertical slice.

- Read `AGENTS.md` and the relevant design/ADR first.
- Inspect working tree and existing code; preserve uncommitted changes.
- If no design exists and the change is cross-cutting, run `/design-system` first.
- State scope, affected packages, assumptions, and acceptance criteria.
- Delegate independent implementation/review tasks without concurrent edits to the same files.
- Implement backend, frontend, validation, authorization, persistence, observability, and docs as required.
- Add tests for success, invalid input, failure, permissions, and tenant isolation.
- Run formatter, lint, typecheck, targeted tests, and relevant builds.
- Request `/review-feature` and security review for security-sensitive work.
- Report changed files, exact checks/results, and known gaps.
- Never deploy, push, run destructive commands, or perform production migrations without approval.
