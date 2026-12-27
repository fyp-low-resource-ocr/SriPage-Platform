import { execFile } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import type { ConfigService } from '@nestjs/config';
import type { ObjectStorage } from '../storage/object-storage';
import { AgenticParser } from './agentic.parser';
import { requestAgenticPage } from './agentic-page';
jest.mock('./agentic-page', () => ({
  ...jest.requireActual<typeof import('./agentic-page')>('./agentic-page'),
  requestAgenticPage: jest.fn(),
}));

jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));
jest.mock('node:child_process', () => ({ execFile: jest.fn() }));

const input = {
  jobId: 'test-job',
  filename: 'sample.pdf',
  mimeType: 'application/pdf',
  inputObjectKey: 'inputs/test.pdf',
};
const page = {
  metadata: {
    schemaVersion: '1.1',
    id: input.jobId,
    name: input.filename,
    source: input.filename,
    pages: 1,
    importantNote: '',
    coordinateSystem: {
      type: 'normalized',
      range: [0, 1000],
      origin: 'top-left',
      bboxFormat: '[x1, y1, x2, y2]',
    },
    sourceRender: { page1Pixels: [100, 200] },
  },
  annotations: [
    {
      id: 'p1-r001',
      page: 1,
      readingOrder: 1,
      label: 'Handwritten text',
      text: '',
      bbox: [0, 10, 900, 1000],
    },
  ],
};

const snapshot = {
  id: 'p1-r001',
  label: 'Printed text',
  text: 'සිංහල',
  bbox: [0, 10, 900, 1000],
};
const trace = {
  origin: 'qwen',
  correctionAttempts: 1,
  history: [
    {
      operation: 'modify_boundary',
      accepted: true,
      before: [{ ...snapshot, id: 'old' }],
      after: [snapshot],
    },
  ],
};
const result = {
  layout: {
    ...page,
    annotations: [
      { ...page.annotations[0], ...snapshot, reviewRequired: false },
    ],
  },
  agentic: { model: 'qwen', regions: { 'p1-r001': trace } },
};

describe('Agentic parser', () => {
  const config = {
    get: (key: string) =>
      ({
        AGENTIC_URL: 'http://agentic/v1/agentic',
        AGENTIC_PRIVATE_KEY: 'secret',
      })[key],
  } as ConfigService;
  const storage = {
    openReadStream: () => Promise.resolve(Readable.from(['file'])),
  } as unknown as ObjectStorage;
  const parser = new AgenticParser(config, storage);
  const request = jest.mocked(requestAgenticPage);
  beforeEach(() => {
    jest.clearAllMocks();
    request.mockResolvedValue(result);
  });
  it('keeps histories page-local and cleans temporary files', async () => {
    const call = {
      tool: 'recognize_text',
      inputs: ['old'],
      outputs: ['p1-r001'],
      durationMs: 42,
      outcome: 'completed',
    };
    request.mockResolvedValue({
      ...result,
      agentic: { ...result.agentic, calls: [call] },
    });
    let dir = '';
    (execFile as unknown as jest.Mock).mockImplementation(
      (
        command: string,
        args: string[],
        _options: unknown,
        done: (error: null, output: { stdout: string }) => void,
      ) => {
        if (command === 'pdfinfo') dir = dirname(args[0]);
        else writeFileSync(args.at(-1) + '.png', args[1]);
        done(null, { stdout: 'Pages: 2\n' });
      },
    );
    const output = await parser.parse(input);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0].searchParams.get('document_id')).toEqual(
      input.jobId,
    );
    expect(output).toMatchObject({
      method: 'agentic',
      pages: 2,
      fields: {
        layout: {
          annotations: [
            { id: 'p1-r001', page: 1 },
            { id: 'p2-r001', page: 2, text: 'සිංහල' },
          ],
        },
        agentic: {
          calls: [
            { page: 1, inputs: ['p1-history-old'] },
            { page: 2, outputs: ['p2-r001'] },
          ],
          regions: {
            'p2-r001': {
              history: [
                {
                  before: [{ id: 'p2-history-old' }],
                  after: [{ id: 'p2-r001' }],
                },
              ],
            },
          },
        },
      },
    });
    expect(existsSync(dir)).toBe(false);
  });
  it('rejects unknown labels and missing traces', async () => {
    for (const invalid of [
      {
        ...result,
        layout: {
          ...page,
          annotations: [{ ...page.annotations[0], label: 'invalid' }],
        },
      },
      { ...result, agentic: { model: 'qwen', regions: {} } },
    ]) {
      request.mockResolvedValueOnce(invalid);
      await expect(
        parser.parse({ ...input, mimeType: 'image/png' }),
      ).rejects.toThrow('Invalid Agentic');
    }
  });
  it('reports service errors independently', async () => {
    request.mockRejectedValueOnce(new Error('offline'));
    await expect(
      parser.parse({ ...input, mimeType: 'image/jpeg' }),
    ).rejects.toThrow('Agentic service unavailable');
  });
});
