import { invalidArgumentError } from '../errors';
import { LIMITS } from '../limits';

export function assertObject(
  value: unknown,
  argName = 'input'
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalidArgumentError(argName, 'Expected a JSON object.');
  }
  return value as Record<string, unknown>;
}

export function requireString(
  obj: Record<string, unknown>,
  key: string,
  options?: { minLength?: number; maxLength?: number; allowEmpty?: boolean }
): string {
  const val = obj[key];
  if (typeof val !== 'string') {
    throw invalidArgumentError(key, 'Expected a string.');
  }
  const minLen = options?.allowEmpty ? 0 : options?.minLength ?? 1;
  if (val.length < minLen) {
    throw invalidArgumentError(
      key,
      `String length must be at least ${minLen}.`
    );
  }
  if (options?.maxLength !== undefined && val.length > options.maxLength) {
    throw invalidArgumentError(
      key,
      `String length ${val.length} exceeds maximum ${options.maxLength}.`
    );
  }
  return val;
}

export function optionalString(
  obj: Record<string, unknown>,
  key: string,
  options?: { maxLength?: number; allowEmpty?: boolean }
): string | undefined {
  const val = obj[key];
  if (val === undefined) {
    return undefined;
  }
  if (typeof val !== 'string') {
    throw invalidArgumentError(key, 'Expected a string when provided.');
  }
  if (!options?.allowEmpty && val.length === 0) {
    throw invalidArgumentError(key, 'String must not be empty when provided.');
  }
  if (options?.maxLength !== undefined && val.length > options.maxLength) {
    throw invalidArgumentError(
      key,
      `String length ${val.length} exceeds maximum ${options.maxLength}.`
    );
  }
  return val;
}

export function optionalInteger(
  obj: Record<string, unknown>,
  key: string,
  options?: { min?: number; max?: number }
): number | undefined {
  const val = obj[key];
  if (val === undefined) {
    return undefined;
  }
  if (typeof val !== 'number' || !Number.isInteger(val)) {
    throw invalidArgumentError(key, 'Expected a finite integer.');
  }
  if (options?.min !== undefined && val < options.min) {
    throw invalidArgumentError(
      key,
      `Integer ${val} must be >= ${options.min}.`
    );
  }
  if (options?.max !== undefined && val > options.max) {
    throw invalidArgumentError(
      key,
      `Integer ${val} must be <= ${options.max}.`
    );
  }
  return val;
}

export function requireInteger(
  obj: Record<string, unknown>,
  key: string,
  options?: { min?: number; max?: number }
): number {
  const val = optionalInteger(obj, key, options);
  if (val === undefined) {
    throw invalidArgumentError(key, 'Integer value is required.');
  }
  return val;
}

export function optionalEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[]
): T | undefined {
  const val = obj[key];
  if (val === undefined) {
    return undefined;
  }
  if (typeof val !== 'string' || !allowed.includes(val as T)) {
    throw invalidArgumentError(
      key,
      `Expected one of: ${allowed.join(', ')}.`
    );
  }
  return val as T;
}

export function requireEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[]
): T {
  const val = optionalEnum(obj, key, allowed);
  if (val === undefined) {
    throw invalidArgumentError(
      key,
      `Required enum must be one of: ${allowed.join(', ')}.`
    );
  }
  return val;
}

export function optionalBoolean(
  obj: Record<string, unknown>,
  key: string
): boolean | undefined {
  const val = obj[key];
  if (val === undefined) {
    return undefined;
  }
  if (typeof val !== 'boolean') {
    throw invalidArgumentError(key, 'Expected a boolean.');
  }
  return val;
}

export function validateStringArray(
  obj: Record<string, unknown>,
  key: string,
  options?: { minItems?: number; maxItems?: number }
): string[] {
  const val = obj[key];
  if (!Array.isArray(val)) {
    throw invalidArgumentError(key, 'Expected an array of strings.');
  }
  const minItems = options?.minItems ?? 0;
  const maxItems = options?.maxItems ?? LIMITS.MAX_CELLS_RETURNED;
  if (val.length < minItems || val.length > maxItems) {
    throw invalidArgumentError(
      key,
      `Array length ${val.length} must be between ${minItems} and ${maxItems}.`
    );
  }
  for (let i = 0; i < val.length; i++) {
    if (typeof val[i] !== 'string' || (val[i] as string).length === 0) {
      throw invalidArgumentError(
        `${key}[${i}]`,
        'Expected a non-empty string.'
      );
    }
  }
  return val as string[];
}

export function validateNotebookPath(path: string, key = 'path'): string {
  if (path.length === 0 || path.length > LIMITS.MAX_PATH_CHARS) {
    throw invalidArgumentError(
      key,
      `Path length must be between 1 and ${LIMITS.MAX_PATH_CHARS}.`
    );
  }
  return path;
}
