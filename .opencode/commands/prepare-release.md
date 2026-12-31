---
description: Prepare a release checklist and validate release readiness without deploying.
---

Prepare WidgetForge for a release; do not publish or deploy.

Inspect versioning, changelog, migrations, environment variables, dependencies, feature flags,
API/embed compatibility, security posture, observability, backup/restore readiness, and docs.

Run only safe local checks that are configured and report exact results. Identify breaking
changes, rollback steps, operational risks, and required approvals. Do not create a release,
tag, push, migrate production, or deploy without explicit approval.
