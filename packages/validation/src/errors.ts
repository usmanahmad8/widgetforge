export interface EnvIssue {
  /** Environment variable name (or `ENV` for an object-level issue). */
  readonly variable: string;
  /** Safe explanation. Never contains the submitted value. */
  readonly message: string;
}

/**
 * Thrown when an environment source does not satisfy a schema.
 *
 * The message and `issues` list contain only variable names and safe reasons;
 * input values are never included so credentials cannot leak into logs.
 */
export class EnvValidationError extends Error {
  readonly code = 'ENV_VALIDATION_FAILED';
  readonly issues: readonly EnvIssue[];

  constructor(issues: readonly EnvIssue[]) {
    const sorted = [...issues].sort(
      (left, right) =>
        left.variable.localeCompare(right.variable) || left.message.localeCompare(right.message),
    );
    const details = sorted.map((issue) => `- ${issue.variable}: ${issue.message}`).join('\n');
    super(`Invalid environment configuration:\n${details}`);
    this.name = 'EnvValidationError';
    this.issues = sorted;
  }
}
