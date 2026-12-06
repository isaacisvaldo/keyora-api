import type { Config } from '../../config/environment';

type StructuredLogger = {
  info(fields: object): void;
  error(fields: object): void;
  warn(fields: object): void;
};
type Trace = {
  startSpan(name: string): {
    setAttribute(key: string, value: string | number): void;
    end(): void;
  };
};
type Registry = { metrics(): Promise<string>; contentType: string };
type Counter = { inc(labels: Record<string, string>): void };
type Gauge = { set(labels: Record<string, string>, value: number): void };
type Histogram = { observe(labels: Record<string, string>, value: number): void };
interface Prometheus {
  Registry: new () => Registry;
  Histogram: new (config: object) => Histogram;
  Counter: new (config: object) => Counter;
  Gauge: new (config: object) => Gauge;
  collectDefaultMetrics(config: object): void;
}

export class Telemetry {
  private readonly logger?: StructuredLogger;
  private readonly registry?: Registry;
  private readonly counter?: Counter;
  private readonly latency?: Histogram;
  private readonly jobErrors?: Counter;
  private readonly dependencyUp?: Gauge;
  private readonly tracer?: Trace;

  constructor(config: Pick<Config, 'production'>) {
    try {
      const pino = require('pino') as (options: object) => StructuredLogger;
      this.logger = pino({
        name: 'keyora-api',
        level: process.env.LOG_LEVEL ?? 'info',
        redact: {
          paths: ['authorization', 'cookie', 'body', 'headers', 'password', 'token', '*.body'],
          remove: true,
        },
      });
    } catch {
      if (config.production) throw new Error('Pino is required in production');
    }
    try {
      const prom = require('prom-client') as Prometheus;
      this.registry = new prom.Registry();
      prom.collectDefaultMetrics({ register: this.registry, prefix: 'keyora_' });
      const labels = ['method', 'route', 'status'];
      this.counter = new prom.Counter({
        name: 'keyora_http_requests_total',
        help: 'Total HTTP requests',
        labelNames: labels,
        registers: [this.registry],
      });
      this.latency = new prom.Histogram({
        name: 'keyora_http_request_duration_seconds',
        help: 'HTTP latency',
        labelNames: labels,
        registers: [this.registry],
      });
      this.dependencyUp = new prom.Gauge({
        name: 'keyora_dependency_up',
        help: 'Last readiness check by dependency',
        labelNames: ['dependency'],
        registers: [this.registry],
      });
      this.jobErrors = new prom.Counter({
        name: 'keyora_job_errors_total',
        help: 'Job failures',
        labelNames: ['job'],
        registers: [this.registry],
      });
    } catch {
      if (config.production) throw new Error('Prometheus client is required in production');
    }
    try {
      this.tracer = require('@opentelemetry/api').trace.getTracer('keyora-api');
    } catch {
      /* Tracing is optional when no OTEL exporter is configured. */
    }
  }

  request(method: string) {
    const span = this.tracer?.startSpan('http.request');
    span?.setAttribute('http.request.method', method);
    return (route: string, status: number, requestId: string, duration: number) => {
      this.logger?.info({ method, route, status, requestId, durationMs: Math.round(duration * 1000) });
      const labels = { method, route, status: String(status) };
      this.counter?.inc(labels);
      this.latency?.observe(labels, duration);
      span?.setAttribute('http.route', route);
      span?.setAttribute('http.response.status_code', status);
      span?.end();
    };
  }

  failure(name: string) {
    const safe = ['queue', 'worker', 'dispatch', 'maintenance', 'rotation', 'audit'].includes(name)
      ? name
      : 'worker';
    this.logger?.error({ event: 'queue.failure', job: safe });
    this.jobErrors?.inc({ job: safe });
  }

  dependencyStatus(checks: Record<string, boolean>) {
    for (const dependency of ['database', 'redis', 'queue', 'provider']) {
      if (checks[dependency] !== undefined)
        this.dependencyUp?.set({ dependency }, checks[dependency] ? 1 : 0);
    }
  }

  async metrics() {
    return this.registry
      ? { data: await this.registry.metrics(), type: this.registry.contentType }
      : { data: '# Keyora Prometheus client unavailable\n', type: 'text/plain; version=0.0.4' };
  }
}

export async function startTracing(): Promise<(() => Promise<void>) | undefined> {
  if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT && !process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) return;
  const { NodeSDK } = require('@opentelemetry/sdk-node') as {
    NodeSDK: new (options: object) => { start(): void; shutdown(): Promise<void> };
  };
  const sdk = new NodeSDK({ serviceName: 'keyora-api' });
  sdk.start();
  return () => sdk.shutdown();
}
