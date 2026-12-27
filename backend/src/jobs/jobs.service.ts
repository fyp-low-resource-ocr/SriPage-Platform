import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { QueryDeepPartialEntity, Repository } from 'typeorm';
import { ParserService } from '../parsers/parser.service';
import { renderPdfPage } from '../parsers/render-pdf-page';
import { PARSE_QUEUE_TOKEN } from '../queue/queue.module';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage';
import { CreateJobDto, PresignUploadDto } from './jobs.dto';
import { Job } from './job.entity';
import { AnonymousSessionService } from './anonymous-session.service';

@Injectable()
export class JobsService {
  constructor(
    @InjectRepository(Job) private readonly repo: Repository<Job>,
    @Inject(PARSE_QUEUE_TOKEN) private readonly queue: Queue,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly parsers: ParserService,
    private readonly sessions: AnonymousSessionService,
  ) {}
  async presign(dto: PresignUploadDto, ownerHash: string) {
    const safeName = dto.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `inputs/${ownerHash}/${randomUUID()}-${safeName}`;
    return {
      objectKey,
      uploadUrl: await this.storage.presignUpload(objectKey),
    };
  }
  async create(dto: CreateJobDto, ownerHash: string) {
    if (!this.sessions.objectKeyBelongsToOwner(dto.inputObjectKey, ownerHash))
      throw new BadRequestException('Upload does not belong to this browser');
    const parser = this.parsers.get(dto.method);
    const runtime = parser.supportedRuntimes[0] ?? 'cpu';
    const job = await this.repo.save(
      this.repo.create({
        ...dto,
        ownerTokenHash: ownerHash,
        runtime,
        status: 'queued',
        queuePosition: null,
        result: null,
        error: null,
        resultObjectKey: null,
      }),
    );
    await this.queue.add(
      'parse-pdf',
      { jobId: job.id },
      { jobId: job.id, removeOnComplete: 100, removeOnFail: 100 },
    );
    await this.refreshPositions();
    return this.get(job.id, ownerHash);
  }
  async list(ownerHash: string) {
    await this.refreshPositions();
    return this.repo.find({
      where: { ownerTokenHash: ownerHash },
      order: { createdAt: 'DESC' },
    });
  }
  async get(id: string, ownerHash?: string) {
    const job = ownerHash
      ? await this.repo.findOneBy({ id, ownerTokenHash: ownerHash })
      : await this.repo.findOneBy({ id });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }
  async getResultUrl(id: string, ownerHash: string) {
    const job = await this.get(id, ownerHash);
    if (!job.resultObjectKey)
      throw new NotFoundException('Result is not ready');
    return { url: await this.storage.presignDownload(job.resultObjectKey) };
  }
  async getPagePreview(id: string, ownerHash: string, page: number) {
    const job = await this.get(id, ownerHash);
    const result = job.pipeline?.parsedOutput ?? job.result;
    const pages = (result as { pages?: number } | null)?.pages;
    if (
      !['vlm', 'agentic'].includes(job.method) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      typeof pages !== 'number' ||
      page > pages
    ) {
      throw new NotFoundException('Page preview is unavailable');
    }

    const type = job.mimeType.toLowerCase();
    const signal = AbortSignal.timeout(60_000);
    if (type === 'image/png' || type === 'image/jpeg') {
      return new StreamableFile(
        await this.storage.openReadStream(job.inputObjectKey, signal),
        { type },
      );
    }
    if (type !== 'application/pdf') {
      throw new NotFoundException('Page preview is unavailable');
    }

    const directory = await mkdtemp(join(tmpdir(), 'sripage-preview-'));
    try {
      const source = join(directory, 'input.pdf');
      const output = join(directory, 'page');
      await pipeline(
        await this.storage.openReadStream(job.inputObjectKey, signal),
        createWriteStream(source),
        { signal },
      );
      await renderPdfPage(source, output, page, signal);
      const png = await readFile(`${output}.png`, { signal });
      return new StreamableFile(png, { type: 'image/png' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  async getDetails(id: string, ownerHash: string) {
    const job = await this.get(id, ownerHash);
    if (job.status !== 'queued') return job;

    await this.refreshPositions();
    return this.get(id, ownerHash);
  }
  async cancel(id: string, ownerHash: string) {
    const job = await this.get(id, ownerHash);
    if (job.status !== 'queued') {
      throw new ConflictException(
        job.status === 'processing'
          ? 'A job cannot be cancelled while it is processing'
          : 'Only queued jobs can be cancelled',
      );
    }

    // The conditional update makes cancellation and worker pickup mutually
    // exclusive when both happen at nearly the same time.
    const result = await this.repo.update(
      { id, ownerTokenHash: ownerHash, status: 'queued' },
      {
        status: 'cancelled',
        queuePosition: null,
        pipeline: { finishedAt: new Date().toISOString() },
      },
    );
    if (!result.affected) {
      throw new ConflictException('The job is no longer queued');
    }

    const queueJob = await this.queue.getJob(id);
    if (queueJob) {
      try {
        await queueJob.remove();
      } catch {
        // A worker may have claimed the Redis job in the small window after
        // the database transition. The worker's guarded claim below will
        // observe `cancelled` and exit without parsing it.
      }
    }
    await this.refreshPositions();
    return this.get(id, ownerHash);
  }
  async update(id: string, values: Partial<Job>) {
    await this.repo.update(id, values as QueryDeepPartialEntity<Job>);
  }
  async refreshPositions() {
    const queued = await this.repo.find({
      where: { status: 'queued' },
      order: { createdAt: 'ASC' },
    });
    await Promise.all(
      queued.map((job, index) =>
        this.repo.update(
          { id: job.id, status: 'queued' },
          { queuePosition: index + 1 },
        ),
      ),
    );
  }
}
