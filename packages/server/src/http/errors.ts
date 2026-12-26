import { MESSAGES, type FieldError } from '@family-finance/shared';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  fieldErrors?: FieldError[];
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly fieldErrors: FieldError[] | undefined;

  constructor(options: {
    statusCode: number;
    code: ErrorCode;
    message: string;
    fieldErrors?: FieldError[];
  }) {
    super(options.message);
    this.name = new.target.name;
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.fieldErrors =
      options.fieldErrors && options.fieldErrors.length > 0 ? options.fieldErrors : undefined;
  }

  toResponseBody(): ApiErrorBody {
    const body: ApiErrorBody = {
      code: this.code,
      message: this.message,
    };
    if (this.fieldErrors && this.fieldErrors.length > 0) {
      body.fieldErrors = this.fieldErrors;
    }
    return body;
  }
}

export class ValidationError extends AppError {
  constructor(message?: string, fieldErrors?: FieldError[]) {
    const fallbackMessage = fieldErrors?.[0]?.message ?? '请求参数校验失败';
    super({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: message && message.length > 0 ? message : fallbackMessage,
      fieldErrors,
    });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = '请先登录') {
    super({
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message,
    });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = '无权执行此操作') {
    super({
      statusCode: 403,
      code: 'FORBIDDEN',
      message,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message = '记录不存在') {
    super({
      statusCode: 404,
      code: 'NOT_FOUND',
      message,
    });
  }
}

export class ConflictError extends AppError {
  constructor(message: string = MESSAGES.versionConflict, fieldErrors?: FieldError[]) {
    super({
      statusCode: 409,
      code: 'VERSION_CONFLICT',
      message,
      fieldErrors,
    });
  }
}

export class RateLimitError extends AppError {
  constructor(message: string = MESSAGES.loginRateLimited) {
    super({
      statusCode: 429,
      code: 'RATE_LIMITED',
      message,
    });
  }
}
