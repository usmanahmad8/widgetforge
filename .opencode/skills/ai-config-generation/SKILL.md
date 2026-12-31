---
name: ai-config-generation
description: Safe local-model workflow for generating validated WidgetForge widget configurations.
---

# AI Configuration Generation Playbook

1. Authorize the user and workspace before generation.
2. Resolve widget type from the trusted registry; do not let the model invent executable types.
3. Provide only the minimum context and schema needed.
4. Call only the configured local model adapter. No silent remote fallback.
5. Bound prompt size, output tokens/bytes, concurrency, and runtime.
6. Parse strict JSON; reject markdown wrappers, extra keys, invalid enums, and unsupported fields.
7. Validate with the exact widget type/version schema.
8. Normalize text and enforce length, URL, asset ownership, and content limits.
9. Persist as draft only after user preview/approval.
10. Record safe metadata and errors; never log prompts containing secrets or private user data.
11. Test malformed output, refusal, timeout, prompt injection, invalid URLs, and schema drift.
