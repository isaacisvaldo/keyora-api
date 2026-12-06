import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Response } from 'express';
import express from 'express';
import helmet from 'helmet';
import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Audit } from '../../../modules/audit/application/use-cases/audit';
import { Config } from '../../../config/environment';
import { DomainError, invalid } from '../../domain/model';
import { Telemetry } from '../../infrastructure/observability';
import { HttpRequest } from './decorators';
import { documentResponses } from './openapi-responses';
import { SecurityGuard } from './security.guard';

@Catch()
class Errors implements ExceptionFilter {
  constructor(private readonly audit: Audit) {}

  catch(error: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<HttpRequest>();
    const res = ctx.getResponse<Response>();
    if (res.headersSent) return;
    const supplied = (error as { status?: unknown } | null)?.status;
    const status =
      error instanceof DomainError
        ? error.status
        : error instanceof HttpException
          ? error.getStatus()
          : supplied === 413
            ? 413
            : supplied === 400
              ? 400
              : 503;
    const code =
      error instanceof DomainError
        ? error.code
        : ((
            {
              400: 'INVALID_REQUEST',
              401: 'UNAUTHENTICATED',
              403: 'ACCESS_DENIED',
              404: 'ROUTE_NOT_FOUND',
              413: 'PAYLOAD_TOO_LARGE',
              429: 'RATE_LIMITED',
            } as Record<number, string>
          )[status] ?? 'SERVICE_UNAVAILABLE');
    res.status(status).json({ statusCode: status, code, requestId: req.keyora?.requestId });
    if (req.keyora && (error instanceof DomainError || !(error instanceof HttpException))) {
      void this.audit.failure(req.keyora, error).catch(() => undefined);
    }
  }
}

function normalizeIp(value?: string) {
  const ip = value?.startsWith('::ffff:') && isIP(value.slice(7)) === 4 ? value.slice(7) : value;
  return ip && isIP(ip) ? ip : undefined;
}

export function configureHttp(
  api: INestApplication,
  config: Config,
  telemetry: Telemetry,
  guard: SecurityGuard,
) {
  api.setGlobalPrefix('api/v1');
  const server = api.getHttpAdapter().getInstance();
  if (config.proxies.length) server.set('trust proxy', config.proxies);
  server.disable('x-powered-by');
  api.use((req: HttpRequest, res: Response, next: NextFunction) => {
    const started = performance.now();
    const complete = telemetry.request(req.method);
    req.keyora = {
      requestId: randomUUID(),
      ip: normalizeIp(req.ip ?? req.socket.remoteAddress),
      userAgent: req.get('user-agent'),
    };
    res.set('X-Request-Id', req.keyora.requestId);
    res.set('Cache-Control', 'no-store');
    if (req.path === '/api/v1/runtime/secrets' || req.path.endsWith('/reveal')) {
      res.setTimeout(20000, () => {
        if (!res.headersSent)
          res.status(504).json({ statusCode: 504, code: 'REQUEST_TIMEOUT', requestId: req.keyora.requestId });
        else if (!res.writableEnded) res.destroy();
      });
    }
    let finished = false;
    const log = () => {
      if (finished) return;
      finished = true;
      const route = typeof req.route?.path === 'string' ? req.route.path : 'unmatched';
      complete(route, res.statusCode, req.keyora.requestId, (performance.now() - started) / 1000);
    };
    res.once('finish', log);
    res.once('close', log);
    if (
      config.production &&
      !req.secure &&
      !['/api/v1/health/live', '/api/v1/health/ready', '/api/v1/metrics'].includes(req.path)
    ) {
      res.status(403).json({ statusCode: 403, code: 'HTTPS_REQUIRED', requestId: req.keyora.requestId });
      return;
    }
    next();
  });
  api.use(
    helmet({
      strictTransportSecurity: config.production ? undefined : false,
      contentSecurityPolicy: config.swagger
        ? {
            directives: {
              'script-src': ["'self'", "'unsafe-inline'"],
              'style-src': ["'self'", "'unsafe-inline'"],
              'img-src': ["'self'", 'data:'],
            },
          }
        : undefined,
    }),
  );
  if (config.origins.length)
    api.enableCors({
      origin: config.origins,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'X-Organization-Id'],
      exposedHeaders: ['X-Request-Id'],
      credentials: false,
    });
  api.use(express.json({ limit: '512kb', strict: true, inflate: false }));
  api.use(guard.initialize);
  api.useGlobalGuards(guard);
  api.useGlobalFilters(new Errors(api.get(Audit)));
  api.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      exceptionFactory: () => invalid('VALIDATION_FAILED'),
    }),
  );
  const http = api.getHttpServer();
  http.requestTimeout = 25000;
  http.headersTimeout = 10000;
  http.keepAliveTimeout = 5000;
}

export function apiDocument(api: INestApplication): OpenAPIObject {
  const builder = new DocumentBuilder()
    .setTitle('Keyora API')
    .setVersion('1.0')
    .setDescription(
      'Gestão multi-tenant de segredos, chaves e identidades. As respostas incluem X-Request-Id.',
    )
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(api, builder, {
    operationIdFactory: (controller, method) => controller.replace(/Controller$/, '') + '_' + method,
  });
  documentResponses(document);
  return document;
}
