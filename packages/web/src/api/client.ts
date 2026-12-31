import { MESSAGES, type FieldError } from '@family-finance/shared';
import { isDemo } from '../demo-mode';

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorCode;
  public readonly fieldErrors: FieldError[];

  constructor(options: {
    status: number;
    code: ApiErrorCode;
    message: string;
    fieldErrors?: FieldError[];
  }) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.fieldErrors = options.fieldErrors ?? [];
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  signal?: AbortSignal;
  body?: unknown;
  headers?: Record<string, string>;
  suppressUnauthorizedHandler?: boolean;
}

type UnauthorizedHandler = (error: ApiError) => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export function mapFieldErrors(fieldErrors: ReadonlyArray<FieldError>): Record<string, string> {
  const mapped: Record<string, string> = {};
  for (const item of fieldErrors) {
    if (!mapped[item.field]) {
      mapped[item.field] = item.message;
    }
  }
  return mapped;
}

export async function apiRequest<TResponse>(
  path: string,
  options: RequestOptions = {},
): Promise<TResponse> {
  if (isDemo) {
    const { demoRequest } = await import('../demo/api');
    return demoRequest(path, options) as TResponse;
  }

  const { method = 'GET', body, headers = {}, suppressUnauthorizedHandler = false } = options;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const isStringBody = typeof body === 'string';

  const requestHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...headers,
  };

  let serializedBody: BodyInit | undefined;
  if (body !== undefined) {
    if (isFormData) {
      serializedBody = body;
    } else if (isStringBody) {
      if (!requestHeaders['Content-Type']) {
        requestHeaders['Content-Type'] = 'text/plain; charset=utf-8';
      }
      serializedBody = body;
    } else {
      requestHeaders['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(body);
    }
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      signal: options.signal,
      credentials: 'include',
      headers: requestHeaders,
      body: serializedBody,
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: MESSAGES.networkSaveFailed,
    });
  }

  let payload: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const record = (payload && typeof payload === 'object' ? payload : {}) as {
      code?: ApiErrorCode;
      message?: string;
      fieldErrors?: FieldError[];
    };

    const fallbackCode: ApiErrorCode =
      response.status === 401
        ? 'UNAUTHORIZED'
        : response.status === 403
          ? 'FORBIDDEN'
          : response.status === 404
            ? 'NOT_FOUND'
            : response.status === 409
              ? 'VERSION_CONFLICT'
              : response.status === 429
                ? 'RATE_LIMITED'
                : response.status >= 500
                  ? 'INTERNAL_ERROR'
                  : 'VALIDATION_ERROR';

    const apiError = new ApiError({
      status: response.status,
      code: record.code ?? fallbackCode,
      message: record.message ?? (response.status >= 500 ? MESSAGES.networkSaveFailed : '操作失败'),
      fieldErrors: Array.isArray(record.fieldErrors) ? record.fieldErrors : [],
    });

    if (response.status === 401 && !suppressUnauthorizedHandler && unauthorizedHandler) {
      unauthorizedHandler(apiError);
    }

    throw apiError;
  }

  return payload as TResponse;
}
