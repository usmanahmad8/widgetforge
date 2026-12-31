---
description: Run a structured correctness, security, and regression review of the current changes.
---

Review the current diff and relevant surrounding code against `AGENTS.md` and the feature acceptance criteria.

Use the code-reviewer and security-engineer subagents when available. Keep the review read-only.

Check:
- Functional correctness and edge cases.
- Workspace authorization and IDOR.
- Input validation, output encoding, XSS, CSRF, SSRF, secrets.
- API/database compatibility and migration safety.
- Async jobs, idempotency, retries, and failure paths.
- Widget runtime isolation and embed compatibility.
- Accessibility, responsive behavior, and performance.
- Tests that are missing, weak, flaky, or improperly skipped.

Return findings first, ordered by severity, with file/line, scenario, impact, and fix. Then list residual risks and checks not performed.
