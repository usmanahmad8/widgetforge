import { z } from 'zod';

import { nonEmptyStringSchema, positiveIntegerSchema } from './common.js';

/** Positive stored version number, or null for "never published / unpublished". */
export const liveVersionSchema = z.union([positiveIntegerSchema, z.null()]);

export const MAX_NOTE_LENGTH = 500;
export const MAX_REASON_LENGTH = 500;

export const publishWidgetRequestSchema = z.strictObject({
  draftRevision: positiveIntegerSchema,
  expectedLiveVersion: liveVersionSchema.optional(),
  note: z
    .string()
    .trim()
    .max(MAX_NOTE_LENGTH, { error: `Note must be at most ${MAX_NOTE_LENGTH} characters.` })
    .optional(),
});

export const rollbackWidgetRequestSchema = z.strictObject({
  toVersion: positiveIntegerSchema,
  expectedLiveVersion: liveVersionSchema.optional(),
  reason: z
    .string()
    .trim()
    .max(MAX_REASON_LENGTH, { error: `Reason must be at most ${MAX_REASON_LENGTH} characters.` })
    .optional(),
});

/**
 * Initial publish response envelope (additive extension within v1 is allowed).
 * `changed=true` allocates `version` and moves the live pointer to it.
 * `changed=false` is a contentDigest no-op: `version` is null and `liveVersion` stays set.
 */
export const publishWidgetResponseSchema = z
  .strictObject({
    changed: z.boolean(),
    draftRevision: positiveIntegerSchema,
    liveVersion: liveVersionSchema,
    version: positiveIntegerSchema.nullable(),
  })
  .superRefine((response, ctx) => {
    if (response.changed) {
      if (response.version === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['version'],
          message: 'A changed publish must report the allocated version.',
        });
      } else if (response.liveVersion !== response.version) {
        ctx.addIssue({
          code: 'custom',
          path: ['liveVersion'],
          message: 'A changed publish must point the live version at the allocated version.',
        });
      }
    } else {
      if (response.version !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['version'],
          message: 'A no-op publish must not report a new version.',
        });
      }
      if (response.liveVersion === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['liveVersion'],
          message: 'A no-op publish requires an existing live version.',
        });
      }
    }
  });

export const rollbackWidgetResponseSchema = z.strictObject({
  changed: z.boolean(),
  liveVersion: positiveIntegerSchema,
});

export { nonEmptyStringSchema };

export type PublishWidgetRequest = z.output<typeof publishWidgetRequestSchema>;
export type PublishWidgetRequestInput = z.input<typeof publishWidgetRequestSchema>;
export type RollbackWidgetRequest = z.output<typeof rollbackWidgetRequestSchema>;
export type RollbackWidgetRequestInput = z.input<typeof rollbackWidgetRequestSchema>;
export type PublishWidgetResponse = z.output<typeof publishWidgetResponseSchema>;
export type RollbackWidgetResponse = z.output<typeof rollbackWidgetResponseSchema>;
