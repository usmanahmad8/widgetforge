import { z } from 'zod';

import { REQUEST_ID_PATTERN } from './identifiers.js';

export const API_ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'CSRF_INVALID',
  'NOT_FOUND',
  'WIDGET_NOT_AVAILABLE',
  'VERSION_NOT_FOUND',
  'IDEMPOTENCY_CONFLICT',
  'NOT_DELETED',
  'DRAFT_REVISION_MISMATCH',
  'LIVE_VERSION_MISMATCH',
  'WIDGET_CHANGED',
  'PAYLOAD_TOO_LARGE',
  'WIDGET_CONFIG_INVALID',
  'DRAFT_MIGRATION_FAILED',
  'WIDGET_TYPE_UNAVAILABLE',
  'ASSET_NOT_PUBLISHABLE',
  'VERSION_NOT_SUPPORTED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
] as const;

export const LOADER_ERROR_CODES = [
  'POINTER_UNAVAILABLE',
  'POINTER_INVALID',
  'DOMAIN_NOT_ALLOWED',
  'MANIFEST_FETCH_FAILED',
  'MANIFEST_HASH_MISMATCH',
  'UNSUPPORTED_MANIFEST_VERSION',
  'BUNDLE_FAILED',
  'RENDER_FAILED',
] as const;

export const ERROR_CODES = [...API_ERROR_CODES, ...LOADER_ERROR_CODES] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];
export type LoaderErrorCode = (typeof LOADER_ERROR_CODES)[number];
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorDefinition {
  readonly message: string;
  readonly httpStatus?: number;
}

/** Stable error catalog: safe default messages and HTTP statuses for API codes. */
export const ERROR_CATALOG = {
  VALIDATION_FAILED: { httpStatus: 400, message: 'The request is invalid.' },
  UNAUTHENTICATED: { httpStatus: 401, message: 'Authentication is required.' },
  FORBIDDEN: { httpStatus: 403, message: 'You do not have permission to perform this action.' },
  CSRF_INVALID: { httpStatus: 403, message: 'The request could not be verified.' },
  NOT_FOUND: { httpStatus: 404, message: 'The requested resource was not found.' },
  WIDGET_NOT_AVAILABLE: { httpStatus: 404, message: 'This widget is not available.' },
  VERSION_NOT_FOUND: { httpStatus: 404, message: 'The requested widget version was not found.' },
  IDEMPOTENCY_CONFLICT: {
    httpStatus: 409,
    message: 'The idempotency key was already used with a different request.',
  },
  NOT_DELETED: { httpStatus: 409, message: 'The widget is not deleted.' },
  DRAFT_REVISION_MISMATCH: {
    httpStatus: 412,
    message: 'The draft changed since it was loaded. Reload and try again.',
  },
  LIVE_VERSION_MISMATCH: {
    httpStatus: 412,
    message: 'The live version changed. Reload and try again.',
  },
  WIDGET_CHANGED: {
    httpStatus: 412,
    message: 'The widget changed since it was loaded. Reload and try again.',
  },
  PAYLOAD_TOO_LARGE: { httpStatus: 413, message: 'The request payload is too large.' },
  WIDGET_CONFIG_INVALID: {
    httpStatus: 422,
    message: 'Widget configuration is invalid.',
  },
  DRAFT_MIGRATION_FAILED: {
    httpStatus: 422,
    message: 'The draft could not be migrated to the current schema.',
  },
  WIDGET_TYPE_UNAVAILABLE: {
    httpStatus: 422,
    message: 'This widget type is not available.',
  },
  ASSET_NOT_PUBLISHABLE: {
    httpStatus: 422,
    message: 'A referenced asset is not ready to publish.',
  },
  VERSION_NOT_SUPPORTED: {
    httpStatus: 422,
    message: 'The requested version is not supported by the current runtime.',
  },
  RATE_LIMITED: { httpStatus: 429, message: 'Too many requests. Try again later.' },
  INTERNAL_ERROR: { httpStatus: 500, message: 'An unexpected error occurred.' },
  SERVICE_UNAVAILABLE: {
    httpStatus: 503,
    message: 'The service is temporarily unavailable. Try again later.',
  },
  POINTER_UNAVAILABLE: { message: 'The widget is unavailable.' },
  POINTER_INVALID: { message: 'The widget pointer is invalid.' },
  DOMAIN_NOT_ALLOWED: { message: 'This domain is not allowed to embed the widget.' },
  MANIFEST_FETCH_FAILED: { message: 'The widget manifest could not be loaded.' },
  MANIFEST_HASH_MISMATCH: { message: 'The widget manifest failed integrity verification.' },
  UNSUPPORTED_MANIFEST_VERSION: { message: 'This widget manifest version is not supported.' },
  BUNDLE_FAILED: { message: 'The widget bundle could not be loaded safely.' },
  RENDER_FAILED: { message: 'The widget could not be rendered.' },
} as const satisfies Record<ErrorCode, ErrorDefinition>;

export const errorCodeSchema = z.enum(ERROR_CODES, {
  error: 'Must be a stable WidgetForge error code.',
});

export const validationIssueSchema = z.strictObject({
  path: z.string().min(1, { error: 'Validation issue path is required.' }),
  code: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]*$/, { error: 'Validation issue code must be stable uppercase text.' }),
  message: z.string().min(1, { error: 'Validation issue message is required.' }),
});

export const widgetConfigInvalidDetailsSchema = z.strictObject({
  errors: z.array(validationIssueSchema).min(1, { error: 'At least one field error is required.' }),
});

export const errorEnvelopeSchema = z.strictObject({
  error: z.strictObject({
    code: errorCodeSchema,
    message: z.string().min(1, { error: 'A safe human-readable message is required.' }),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z
      .string()
      .regex(REQUEST_ID_PATTERN, { error: 'requestId must match req_<alphanumeric>.' }),
  }),
});

export type ErrorEnvelope = z.output<typeof errorEnvelopeSchema>;
export type ValidationIssue = z.output<typeof validationIssueSchema>;

export interface CreateErrorEnvelopeInput {
  readonly code: ErrorCode;
  readonly requestId: string;
  readonly message?: string;
  readonly details?: Record<string, unknown>;
}

/**
 * Builds the one consistent error envelope. Never pass secrets, stack traces, SQL, or
 * internal hostnames in `message` or `details`.
 */
export function createErrorEnvelope(input: CreateErrorEnvelopeInput): ErrorEnvelope {
  const definition: ErrorDefinition = ERROR_CATALOG[input.code];
  const error: Record<string, unknown> = {
    code: input.code,
    message: input.message ?? definition.message,
    requestId: input.requestId,
  };
  if (input.details !== undefined) {
    error.details = input.details;
  }
  return errorEnvelopeSchema.parse({ error });
}

export function defaultHttpStatusForError(code: ApiErrorCode): number {
  const definition: ErrorDefinition = ERROR_CATALOG[code];
  return definition.httpStatus ?? 500;
}
