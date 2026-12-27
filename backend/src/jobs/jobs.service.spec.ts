/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));
jest.mock('./job.entity', () => ({}));
jest.mock('../parsers/parser.service', () => ({}));
jest.mock('../queue/queue.module', () => ({
  PARSE_QUEUE_TOKEN: 'PARSE_QUEUE',
}));
jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));
jest.mock('../parsers/render-pdf-page');
import { renderPdfPage } from '../parsers/render-pdf-page';
import { JobsService } from './jobs.service';

describe('JobsService anonymous ownership', () => {
  const owner = 'a'.repeat(64);
  const otherOwner = 'b'.repeat(64);
  let repo: any;
  let queue: any;
  let storage: any;
  let parsers: any;
  let sessions: any;
  let service: JobsService;

  beforeEach(() => {
    repo = {
      create: jest.fn((value) => value),
      save: jest.fn(async (job) => ({ ...job, id: 'job-1' })),
      find: jest.fn(async () => []),
      findOneBy: jest.fn(async () => ({ id: 'job-1' })),
      update: jest.fn(),
    };
    queue = { add: jest.fn() };
    storage = {
      openReadStream: jest.fn(async () => Readable.from([Buffer.from('pdf')])),
      presignUpload: jest.fn(async (key) => `upload:${key}`),
      presignDownload: jest.fn(async (key) => `download:${key}`),
    };
    parsers = { get: jest.fn(() => ({ supportedRuntimes: ['cpu'] })) };
    sessions = { objectKeyBelongsToOwner: jest.fn(() => true) };
    service = new JobsService(repo, queue, storage, parsers, sessions);
  });

  it('lists only jobs belonging to the current browser', async () => {
    await service.list(owner);
    expect(repo.find).toHaveBeenCalledWith({
      where: { ownerTokenHash: owner },
      order: { createdAt: 'DESC' },
    });
  });

  it('rejects an upload key belonging to another browser', async () => {
    sessions.objectKeyBelongsToOwner.mockReturnValue(false);
    await expect(
      service.create(
        {
          filename: 'invoice.pdf',
          mimeType: 'application/pdf',
          size: 10,
          inputObjectKey: `inputs/${otherOwner}/file.pdf`,
          method: 'non-vlm',
        },
        owner,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('stores the current owner on a new job', async () => {
    await service.create(
      {
        filename: 'invoice.pdf',
        mimeType: 'application/pdf',
        size: 10,
        inputObjectKey: `inputs/${owner}/file.pdf`,
        method: 'non-vlm',
      },
      owner,
    );
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ ownerTokenHash: owner }),
    );
  });

  it('does not return a job owned by another browser', async () => {
    repo.findOneBy.mockResolvedValue(undefined);
    await expect(
      service.getDetails('job-1', otherOwner),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOneBy).toHaveBeenCalledWith({
      id: 'job-1',
      ownerTokenHash: otherOwner,
    });
    expect(repo.find).not.toHaveBeenCalled();
  });

  it.each(['vlm', 'agentic'])(
    'renders the requested %s PDF page from the current browser’s upload',
    async (method) => {
      const inputObjectKey = `inputs/${owner}/two-pages.pdf`;
      repo.findOneBy.mockResolvedValue({
        inputObjectKey,
        mimeType: 'application/pdf',
        method,
        pipeline: { parsedOutput: { pages: 2 } },
      });
      let directory = '';
      jest
        .mocked(renderPdfPage)
        .mockImplementationOnce(async (source, output, page) => {
          directory = dirname(source);
          expect(await readFile(source, 'utf8')).toBe('pdf');
          expect(page).toBe(2);
          await writeFile(`${output}.png`, 'page two');
        });

      const preview = await service.getPagePreview('job-1', owner, 2);

      expect(repo.findOneBy).toHaveBeenCalledWith({
        id: 'job-1',
        ownerTokenHash: owner,
      });
      expect(storage.openReadStream).toHaveBeenCalledWith(
        inputObjectKey,
        expect.any(AbortSignal),
      );
      expect(preview.getHeaders().type).toBe('image/png');
      expect(await preview.getStream().toArray()).toEqual([
        Buffer.from('page two'),
      ]);
      expect(existsSync(directory)).toBe(false);
    },
  );

  it('rejects previews for missing jobs and out-of-range pages before reading storage', async () => {
    repo.findOneBy
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ method: 'vlm', result: { pages: 1 } });

    await expect(
      service.getPagePreview('job-1', otherOwner, 1),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.getPagePreview('job-1', owner, 2),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.openReadStream).not.toHaveBeenCalled();
  });

  it('refreshes the queue position when reading a queued task directly', async () => {
    const job = { id: 'job-1', status: 'queued', queuePosition: 2 };
    repo.findOneBy
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce({ ...job, queuePosition: 1 });
    repo.find.mockResolvedValueOnce([job]);

    const detail = await service.getDetails(job.id, owner);

    expect(detail.queuePosition).toBe(1);
    expect(repo.update).toHaveBeenCalledWith(
      { id: job.id, status: 'queued' },
      { queuePosition: 1 },
    );
    expect(repo.findOneBy).toHaveBeenLastCalledWith({
      id: job.id,
      ownerTokenHash: owner,
    });
  });
});
