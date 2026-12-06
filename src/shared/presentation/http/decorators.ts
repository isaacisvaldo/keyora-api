import { createParamDecorator, ExecutionContext, ParseUUIDPipe, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { invalid, RequestContext } from '../../domain/model';

export interface HttpRequest extends Request {
  keyora: RequestContext;
}

export const Public = () => SetMetadata('keyora:public', true);
export const Context = createParamDecorator(
  (_data: unknown, host: ExecutionContext): RequestContext =>
    host.switchToHttp().getRequest<HttpRequest>().keyora,
);
export const Tenant = createParamDecorator((_data: unknown, host: ExecutionContext): string => {
  const id = host.switchToHttp().getRequest<HttpRequest>().headers['x-organization-id'];
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw invalid('INVALID_ORGANIZATION_HEADER');
  }
  return id.toLowerCase();
});
export const uuid = new ParseUUIDPipe();
