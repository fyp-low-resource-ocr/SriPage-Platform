import { hostname } from 'node:os';
import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Job as QueueJob, Worker } from 'bullmq';
import { Repository } from 'typeorm';
import { JobsService } from '../jobs/jobs.service';
import { Job, type JobPipeline } from '../jobs/job.entity';
import { PARSE_QUEUE } from '../queue/queue.module';
import { ParserService } from '../parsers/parser.service';
import { ParserStepError } from '../parsers/parser-step.error';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage';

@Injectable()
export class WorkerService implements OnModuleInit, OnModuleDestroy {
  private worker?: Worker;
  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Job) private readonly repo: Repository<Job>,
    private readonly jobs: JobsService,
    private readonly parsers: ParserService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}
  onModuleInit() {
    if (this.config.get('WORKER_ENABLED', 'false') !== 'true') return;
    this.worker = new Worker(
      PARSE_QUEUE,
      async (queueJob) => this.process(queueJob),
      {
        name: hostname(),
        connection: { url: this.config.getOrThrow('REDIS_URL') },
        concurrency: Number(this.config.get('WORKER_CONCURRENCY', 1)),
      },
    );
  }
  private async process(queueJob: QueueJob<{ jobId: string }>) {
    const job = await this.jobs.get(queueJob.data.jobId);
    const started = { parseStartedAt: new Date().toISOString() };
    const claimed = await this.repo.update(
      { id: job.id, status: 'queued' },
      {
        status: 'processing',
        queuePosition: null,
        pipeline: started,
      },
    );
    if (!claimed.affected) return;
    let pipeline: JobPipeline = started;
    try {
      const output = await this.parsers.parse(job.method, job.runtime, {
        jobId: job.id,
        filename: job.filename,
        inputObjectKey: job.inputObjectKey,
        mimeType: job.mimeType,
      });
      const saving: JobPipeline = {
        ...pipeline,
        saveStartedAt: new Date().toISOString(),
        parsedOutput: output,
      };
      await this.jobs.update(job.id, { pipeline: saving });
      pipeline = saving;
      const resultObjectKey = `results/${job.id}.json`;
      await this.storage.putJson(resultObjectKey, output);
      await this.jobs.update(job.id, {
        status: 'completed',
        result: output,
        resultObjectKey,
        queuePosition: null,
        pipeline: {
          parseStartedAt: pipeline.parseStartedAt,
          saveStartedAt: pipeline.saveStartedAt,
          finishedAt: new Date().toISOString(),
        },
      });
    } catch (error) {
      await this.jobs.update(job.id, {
        status: 'failed',
        error: pipeline.saveStartedAt
          ? 'The parsed JSON could not be saved.'
          : error instanceof ParserStepError
            ? error.message
            : 'The document could not be parsed.',
        queuePosition: null,
        pipeline: {
          ...pipeline,
          failedStage: pipeline.saveStartedAt ? 'save' : 'parse',
          finishedAt: new Date().toISOString(),
        },
      });
      throw error;
    } finally {
      await this.jobs.refreshPositions();
    }
  }
  async onModuleDestroy() {
    await this.worker?.close();
  }
}
