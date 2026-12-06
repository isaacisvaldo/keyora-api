import { Injectable, Module, OnApplicationShutdown } from '@nestjs/common';
import { Jobs } from './infrastructure/jobs';

@Injectable()
export class JobLifecycle implements OnApplicationShutdown {
  private jobs?: Jobs;

  async start(jobs: Jobs) {
    this.jobs = jobs;
    await jobs.start();
  }

  async onApplicationShutdown() {
    await this.jobs?.close();
  }
}

@Module({ providers: [JobLifecycle], exports: [JobLifecycle] })
export class JobsModule {}
