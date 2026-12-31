---
description: Threat-model a feature, service, integration, or widget runtime.
---

Create a threat model for the requested scope.

- Read `AGENTS.md` and inspect the actual implementation/design.
- Identify assets, actors, trust boundaries, entry points, data flows, and tenant boundaries.
- Enumerate threats using STRIDE or an equivalent structured method.
- Pay special attention to auth, IDOR, XSS, CSRF, SSRF, uploads, OAuth, webhooks, iframe isolation, postMessage, secrets, prompt injection, and data leakage as relevant.
- For each threat record likelihood, impact, preconditions, mitigations, detection, and residual risk.
- Distinguish confirmed issues from hypothetical threats.
- Save to `docs/security/threat-models/<scope>.md`.
- Do not claim penetration testing occurred unless it actually did.
