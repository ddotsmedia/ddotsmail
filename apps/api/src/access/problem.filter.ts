import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
};

/** RFC 9457 problem details. `message` is kept as an alias of `detail` for older clients. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly log = new Logger('Problem');

  catch(exception: unknown, host: ArgumentsHost) {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    let detail = TITLES[status] ?? 'Error';
    let errors: unknown;
    let code: string | undefined;
    let extra: Record<string, unknown> | undefined;
    if (exception instanceof HttpException) {
      const r = exception.getResponse();
      if (typeof r === 'string') detail = r;
      else if (r && typeof r === 'object') {
        const o = r as { message?: unknown; issues?: unknown; error?: unknown };
        if (typeof o.message === 'string') detail = o.message;
        if (Array.isArray(o.issues)) {
          errors = o.issues;
          detail = 'Request validation failed';
        }
        if (typeof o.error === 'string' && o.error.includes('_')) code = o.error;
        const x = (r as { extensions?: unknown }).extensions;
        if (x && typeof x === 'object') extra = x as Record<string, unknown>;
      }
    } else {
      this.log.error(
        exception instanceof Error ? (exception.stack ?? exception.message) : String(exception),
      );
      detail = 'Internal server error';
    }
    void reply
      .status(status)
      .header('content-type', 'application/problem+json; charset=utf-8')
      .send({
        type: 'about:blank',
        title: TITLES[status] ?? 'Error',
        status,
        detail,
        message: detail,
        ...(code ? { code } : {}),
        ...(extra ?? {}),
        ...(errors ? { errors } : {}),
      });
  }
}
