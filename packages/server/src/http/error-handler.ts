import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppError, type ApiErrorBody } from './errors';
import { zodIssuesToFieldErrors } from './parse';

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler(
    (error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) => {
      if (error instanceof AppError) {
        return reply.status(error.statusCode).send(error.toResponseBody());
      }

      if (error instanceof ZodError) {
        const fieldErrors = zodIssuesToFieldErrors(error.issues);
        const body: ApiErrorBody = {
          code: 'VALIDATION_ERROR',
          message: fieldErrors[0]?.message ?? '请求参数校验失败',
          fieldErrors,
        };
        return reply.status(400).send(body);
      }

      const fastifyError = error as FastifyError;
      if (fastifyError.statusCode === 429) {
        const body: ApiErrorBody = {
          code: 'RATE_LIMITED',
          message: '请求过于频繁，请稍后再试',
        };
        return reply.status(429).send(body);
      }

      if (
        fastifyError.code === 'FST_REQ_FILE_TOO_LARGE' ||
        fastifyError.statusCode === 413
      ) {
        const body: ApiErrorBody = {
          code: 'VALIDATION_ERROR',
          message: '上传文件不能超过 5MB',
        };
        return reply.status(413).send(body);
      }

      if (fastifyError.statusCode === 400) {
        const body: ApiErrorBody = {
          code: 'VALIDATION_ERROR',
          message: '请求参数格式不正确',
        };
        return reply.status(400).send(body);
      }

      request.log.error(
        { err: { name: error.name, message: error.message } },
        'Unhandled server error',
      );

      const body: ApiErrorBody = {
        code: 'INTERNAL_ERROR',
        message: '服务暂时不可用，请稍后重试',
      };
      return reply.status(500).send(body);
    },
  );
}
