# WidgetForge OpenCode Engineering System

This folder set configures OpenCode with a primary architecture lead, specialist subagents,
repeatable commands, reusable skills, and shared engineering rules.

## Install into the repository

Copy the contents of this bundle into the root of your `widgetforge` repository, preserving
the `.opencode` directory. Expected layout:

```text
widgetforge/
├── AGENTS.md
├── opencode.jsonc
├── .opencode/
│   ├── agents/
│   ├── commands/
│   └── skills/
└── docs/architecture/
```

Do not replace existing files blindly. Merge changes and preserve your own uncommitted work.

## DeepSeek model setup

This bundle intentionally does not hardcode a model ID. OpenCode provider IDs and model IDs
depend on how you configured DeepSeek (built-in provider, compatible API endpoint, or local
gateway). Select your configured DeepSeek model in OpenCode for the session. Agents without
a `model` field inherit the session model.

If you want a different model for a specialist later, add its exact `provider/model` ID to
that agent's YAML frontmatter after verifying the ID in your OpenCode model selector.

## Start

From the repository root:

```bash
opencode
```

Select `widgetforge-architect` as the primary agent (it is the configured default). It can
delegate to the specialist agents.

Useful commands inside OpenCode:

```text
/design-system Design the widget publishing and version rollback system
/implement-feature Implement the approved design
/review-feature Review the current changes
/threat-model Threat model the public embed runtime
/prepare-release Check release readiness
```

## Important operating behavior

- `AGENTS.md` is the project-wide engineering constitution.
- `.opencode/agents/*.md` are specialist agent profiles.
- `.opencode/commands/*.md` are reusable slash-command workflows.
- `.opencode/skills/*/SKILL.md` are reusable domain playbooks.
- The architect inherits the selected DeepSeek model unless you configure a specialist model.
- Read-only reviewer denies edit and shell actions. Other agents are guided by project rules;
  always review permissions before granting broad tool access.
- Never authorize production deployment, destructive database commands, secret rotation, or
  publishing without explicit human approval.

## Verify

Run `/agents` and confirm the architect and specialists are visible. If a command or skill
does not appear, check the OpenCode version and its current documentation.

Official references:
- https://opencode.ai/docs/agents/
- https://opencode.ai/docs/config/
- https://opencode.ai/docs/skills/
- https://opencode.ai/docs/commands/
