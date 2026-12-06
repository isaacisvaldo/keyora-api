import type { INestApplication } from '@nestjs/common';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

export function inject(
  app: INestApplication,
  method: string,
  path: string,
  input?: unknown,
  headers: Record<string, string> = {},
) {
  return new Promise<{ status: number; body: any; headers: ReturnType<ServerResponse['getHeaders']> }>(
    (resolve, reject) => {
      const socket = new Socket();
      Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
      const req = new IncomingMessage(socket);
      req.method = method;
      req.url = path;
      req.headers = { host: 'localhost', ...headers };
      const body = input === undefined ? '' : JSON.stringify(input);
      if (input !== undefined) {
        req.headers['content-type'] = 'application/json';
        req.headers['content-length'] = String(Buffer.byteLength(body));
      }
      const res = new ServerResponse(req);
      const chunks: Buffer[] = [];
      res.write = ((value: unknown) => {
        chunks.push(Buffer.from(String(value)));
        return true;
      }) as typeof res.write;
      res.end = ((value?: unknown) => {
        if (value) chunks.push(Buffer.from(String(value)));
        res.emit('finish');
        const text = Buffer.concat(chunks).toString();
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          json = text;
        }
        resolve({ status: res.statusCode, body: json, headers: res.getHeaders() });
        return res;
      }) as typeof res.end;
      req.once('error', reject);
      app.getHttpAdapter().getInstance()(req, res, (err?: Error) =>
        reject(err ?? new Error('Route was not handled')),
      );
      if (body) req.push(body);
      req.push(null);
    },
  );
}
