# `@widgetforge/widget-core`

Trusted registry foundation for WidgetForge. Phase 0.1 adds the **FAQ fixture type**
(`faq` schema v1) and the registry build-manifest contract. No renderer runtime or
bundle build exists yet (Phase 2+); this package holds the fixture config schema,
metadata, limits, sample artifacts, and validation tests only.

## FAQ fixture (`faq`)

| Field                                             | Value                                                                                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `typeId`                                          | `faq`                                                                                                                 |
| `typeVersion`                                     | `1.0.0` (SemVer 2.0.0)                                                                                                |
| `latestSchemaVersion` / `supportedSchemaVersions` | `1` / `[1]`                                                                                                           |
| `runtimeMode`                                     | `shadow-dom` (trusted default; output-only, never config-selectable)                                                  |
| Display metadata                                  | name `FAQ`, description "Frequently asked questions with expandable answers.", icon `help-circle`, category `content` |

`FAQ_LIMITS`: title ≤ 120 chars, question ≤ 200 chars, answer ≤ 2000 chars, max 20
questions. `faqConfigV1Schema` is strict at every level (unknown fields rejected),
applies deterministic normalization (`trim` text, lowercase accent color, defaults), and
reports the documented messages in `FAQ_VALIDATION_MESSAGES`:

- `FAQ_DEFAULTS`: `{ title: "Frequently asked questions", items: [], appearance: { theme:
"light", accentColor: "#2563eb" } }`
- `normalizeFaqConfig(input)` parses/applies defaults/trims/lowercases; invalid input
  throws `ZodError` with safe field messages.
- Config appearance themes: `light` / `dark`; accent color is `#rrggbb`.

## Registry build manifest (`registry-build-manifest.json` format)

`registryBuildManifestSchema` defines `{ buildManifestVersion: 1, entries: { "<typeId>@<typeVersion>":
entry } }`, where each entry contains `typeId`, `typeVersion`, `runtimeMode`,
`supportedSchemaVersions`, `bundleUrl` (absolute HTTPS URL), and `integrity` (SRI
sha256/384/512). The record key must equal `registryBuildKey(typeId, typeVersion)`
(`faq@1.0.0`). In production the build pipeline computes content-hashed URLs and SRI from
the real bundle; the fixture here uses a placeholder `faq.bundle.js` whose **real SHA-384
SRI** is pinned in `fixtures/registry-build-manifest.json` and verified by tests.
`runtimeFromBuildEntry(entry)` converts a pinned entry to the manifest's output-only
`runtime` block `{ mode, bundle, integrity }`.

## Fixtures

- `fixtures/faq.bundle.js` — placeholder bundle bytes used only to derive/verify the
  fixture SRI; not a real renderer.
- `fixtures/faq-config-v1.sample.json` — valid schema-v1 sample config.
- `fixtures/faq-manifest.sample.json` — valid immutable Manifest v1 sample matching the
  fixture type/build entry. It validates with `manifestV1Schema`; its runtime block comes
  from the pinned build entry; its `config` validates against `faqConfigV1Schema`.
- `fixtures/registry-build-manifest.json` — sample registry build manifest.
- `fixtures/faq-migration-template.json` — **template** for the next FAQ schema migration
  (`fromSchemaVersion: 1 → toSchemaVersion: 2`; input/expected placeholders). There is
  intentionally no v2 schema/migration in Phase 0.1; future schema versions add
  `vN → vN+1` pure migrations and fixtures.

## Scripts

| Script      | Purpose                                        |
| ----------- | ---------------------------------------------- |
| `build`     | Compile `src/` to `dist/`                      |
| `typecheck` | `tsc -p tsconfig.json --noEmit`                |
| `test`      | Vitest fixture/schema/migration-template tests |
| `lint`      | ESLint for source, tests, config               |

Depends on `@widgetforge/shared-types` for contract schemas and hashing helpers. Run
inside WSL Ubuntu via `pnpm --filter @widgetforge/widget-core <script>`.
