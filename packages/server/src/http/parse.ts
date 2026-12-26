import type { ZodIssue, ZodType, ZodTypeDef } from 'zod';
import type { FieldError } from '@family-finance/shared';
import { ValidationError } from './errors';

export function zodIssuesToFieldErrors(issues: ReadonlyArray<ZodIssue>): FieldError[] {
  return issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : '_root',
    message: issue.message,
  }));
}

export function parseOrThrow<Output, Def extends ZodTypeDef = ZodTypeDef, Input = Output>(
  schema: ZodType<Output, Def, Input>,
  input: unknown,
): Output {
  const result = schema.safeParse(input);
  if (!result.success) {
    const fieldErrors = zodIssuesToFieldErrors(result.error.issues);
    throw new ValidationError(fieldErrors[0]?.message, fieldErrors);
  }
  return result.data;
}

export function throwIfFieldErrors(fieldErrors: FieldError[], message?: string): void {
  if (fieldErrors.length > 0) {
    throw new ValidationError(message ?? fieldErrors[0]?.message, fieldErrors);
  }
}
