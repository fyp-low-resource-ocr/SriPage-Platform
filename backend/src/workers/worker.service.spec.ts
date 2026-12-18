import type { Job as QueueJob } from 'bullmq';
import { WorkerService } from './worker.service';
import { ParserStepError } from '../parsers/parser-step.error';

jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));
jest.mock('bullmq', () => ({}));
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));
jest.mock('../jobs/job.entity', () => ({}));
jest.mock('../jobs/jobs.service', () => ({}));
jest.mock('../parsers/parser.service', () => ({}));
jest.mock('../queue/queue.module', () => ({ PARSE_QUEUE: 'parse' }));

describe('WorkerService pipeline', () => {
  const job = {
    id: 'job-1',
    method: 'vlm',
    runtime: 'cpu',
    filename: 'test.pdf',
    inputObjectKey: 'inputs/test.pdf',
    mimeType: 'application/pdf',
  };
  const output = { method: job.method, pages: 1, fields: { total: 12 } };
  const repo = { update: jest.fn() };
  const jobs = {
    get: jest.fn(),
    update: jest.fn(),
    refreshPositions: jest.fn(),
  };
  const parsers = { parse: jest.fn() };
  const storage = { putJson: jest.fn() };
  const worker = new WorkerService(
    ...([{}, repo, jobs, parsers, storage] as unknown as ConstructorParameters<
      typeof WorkerService
    >),
  );

  const processJob = () =>
    worker['process']({ data: { jobId: job.id } } as QueueJob<{
      jobId: string;
    }>);

  beforeEach(() => {
    jest.resetAllMocks();
    repo.update.mockResolvedValue({ affected: 1 });
    jobs.get.mockResolvedValue(job);
    parsers.parse.mockResolvedValue(output);
  });

  it('records stage transitions and makes the same JSON available as the result', async () => {
    await processJob();

    expect(repo.update).toHaveBeenCalledWith(
      { id: job.id, status: 'queued' },
      {
        status: 'processing',
        queuePosition: null,
        pipeline: { parseStartedAt: expect.any(String) as string },
      },
    );
    expect(jobs.update).toHaveBeenNthCalledWith(1, job.id, {
      pipeline: {
        parseStartedAt: expect.any(String) as string,
        saveStartedAt: expect.any(String) as string,
        parsedOutput: output,
      },
    });
    expect(jobs.update.mock.invocationCallOrder[0]).toBeLessThan(
      storage.putJson.mock.invocationCallOrder[0],
    );
    expect(storage.putJson).toHaveBeenCalledWith('results/job-1.json', output);
    expect(jobs.update).toHaveBeenNthCalledWith(2, job.id, {
      status: 'completed',
      result: output,
      resultObjectKey: 'results/job-1.json',
      queuePosition: null,
      pipeline: {
        parseStartedAt: expect.any(String) as string,
        saveStartedAt: expect.any(String) as string,
        finishedAt: expect.any(String) as string,
      },
    });
  });

  it('records a parse failure without starting result storage', async () => {
    parsers.parse.mockRejectedValue(new Error('Parser failed'));

    await expect(processJob()).rejects.toThrow('Parser failed');
    expect(storage.putJson).not.toHaveBeenCalled();
    expect(jobs.update).toHaveBeenCalledWith(job.id, {
      status: 'failed',
      error: 'The document could not be parsed.',
      queuePosition: null,
      pipeline: {
        parseStartedAt: expect.any(String) as string,
        finishedAt: expect.any(String) as string,
        failedStage: 'parse',
      },
    });
  });

  it('publishes the safe failure message without exposing its cause', async () => {
    const message = 'Layout service returned HTTP 401 on page 2';
    parsers.parse.mockRejectedValue(
      new ParserStepError(message, {
        cause: new Error('private debug information'),
      }),
    );
    await expect(processJob()).rejects.toThrow(message);
    expect(jobs.update.mock.lastCall).toMatchObject([
      job.id,
      { status: 'failed', error: message, pipeline: { failedStage: 'parse' } },
    ]);
  });

  it('retains the parsed JSON if storage fails', async () => {
    storage.putJson.mockRejectedValue(new Error('Storage failed'));

    await expect(processJob()).rejects.toThrow('Storage failed');
    expect(jobs.update).toHaveBeenLastCalledWith(job.id, {
      status: 'failed',
      error: 'The parsed JSON could not be saved.',
      queuePosition: null,
      pipeline: {
        parseStartedAt: expect.any(String) as string,
        saveStartedAt: expect.any(String) as string,
        finishedAt: expect.any(String) as string,
        failedStage: 'save',
        parsedOutput: output,
      },
    });
  });

  it('does not start processing when another operation wins the claim', async () => {
    repo.update.mockResolvedValue({ affected: 0 });

    await processJob();

    expect(parsers.parse).not.toHaveBeenCalled();
    expect(jobs.update).not.toHaveBeenCalled();
  });
});
