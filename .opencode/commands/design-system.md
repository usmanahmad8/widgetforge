---
description: Create a production-ready system design before implementation.
---

Act as the WidgetForge system design lead.

1. Read `AGENTS.md`, repository docs, and relevant code.
2. Clarify the problem from the supplied request; only ask questions that block a safe design.
3. Define goals, non-goals, actors, functional requirements, and measurable NFRs.
4. Map existing architecture and identify affected apps/packages.
5. Design components, trust boundaries, data flow, domain model, APIs/events, authorization, failure handling, observability, deployment, and migrations.
6. Include Mermaid diagrams where they clarify the design.
7. Compare alternatives and state trade-offs, assumptions, risks, and open questions.
8. Create or update `docs/architecture/<feature>-design.md`. Create an ADR in `docs/architecture/decisions/` for durable decisions.
9. Define phased implementation tasks and testable acceptance criteria.
10. Do not implement code unless the user explicitly requests implementation.

Delegate independent security or data-model reviews when useful. Do not claim a design has been validated by implementation tests.
