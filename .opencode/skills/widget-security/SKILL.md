---
name: widget-security
description: Security checklist for embeddable widgets, browser isolation, iframe messaging, and public widget configuration.
---

# Widget Security Playbook

- Public widget config contains presentation data only; never credentials or private records.
- Never interpret config, AI output, or template content as executable JavaScript.
- Sanitize HTML with a maintained allowlist sanitizer; prefer structured text/content blocks.
- Shadow DOM isolates CSS, not JavaScript or network access; do not treat it as a security sandbox.
- Use a separate origin and minimal sandbox flags for untrusted iframe content.
- Validate `postMessage` sender origin, message type, schema, size, and expected widget instance.
- Never use wildcard target origin for sensitive messages.
- Apply CSP and restrict network destinations where feasible.
- Verify allowed embedding domains when the product's threat model requires it.
- Keep public render endpoints read-only and rate-limited; do not expose admin APIs.
- Test hostile content, multiple instances, teardown, origin spoofing, and malformed messages.
