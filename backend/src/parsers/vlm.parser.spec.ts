import { execFile } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import type { ConfigService } from '@nestjs/config';
import type { ObjectStorage } from '../storage/object-storage';
import { VlmParser } from './vlm.parser';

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

describe('VLM layout parser', () => {
  const config = {
    get: (key: string) =>
      ({
        VLM_LAYOUT_PARSER_MODEL: 'PP-DocLayoutV2',
        VLM_LAYOUT_PARSER_URL: 'http://layout-parser:8000/v1/layout',
        VLM_LAYOUT_PARSER_PRIVATE_KEY: 'test-key',
      })[key],
  } as ConfigService;
  const storage = {
    openReadStream: jest.fn(() => Promise.resolve(Readable.from(['pdf']))),
  } as unknown as ObjectStorage;
  const parser = new VlmParser(config, storage);
  let directory: string;
  let request: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    jest.clearAllMocks();
    request = jest.spyOn(globalThis, 'fetch');
    (execFile as unknown as jest.Mock).mockImplementation(
      (
        command: string,
        args: string[],
        _options: unknown,
        done: (error: null, output: { stdout: string }) => void,
      ) => {
        if (command === 'pdfinfo') {
          directory = dirname(args[0]);
          done(null, { stdout: 'Pages: 2\n' });
          return;
        }
        writeFileSync(`${args.at(-1)}.png`, args[1]);
        done(null, { stdout: '' });
      },
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends JPEG uploads directly as one page without using Poppler', async () => {
    request.mockResolvedValue(Response.json(page));
    const output = await parser.parse({ ...input, mimeType: 'image/jpeg' });
    expect(execFile).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1]).toMatchObject({
      headers: { 'Content-Type': 'image/jpeg' },
      body: Buffer.from('pdf'),
    });
    expect(output.pages).toBe(1);
  });

  it('sends each page with bearer auth and aggregates rebased page annotations', async () => {
    request.mockImplementation(() => Promise.resolve(Response.json(page)));
    const result = await parser.parse(input);
    expect(request.mock.calls.map(([, options]) => options?.body)).toEqual([
      Buffer.from('1'),
      Buffer.from('2'),
    ]);
    expect(request.mock.calls[0][1]?.headers).toEqual({
      Authorization: 'Bearer test-key',
      'Content-Type': 'image/png',
    });
    expect(result).toMatchObject({
      method: 'vlm',
      pages: 2,
      fields: {
        layout: {
          metadata: {
            pages: 2,
            sourceRender: {
              pagePixels: [
                [100, 200],
                [100, 200],
              ],
            },
          },
          annotations: [
            { id: 'p1-r001', page: 1, text: '' },
            { id: 'p2-r001', page: 2, text: '' },
          ],
        },
      },
    });
    expect(existsSync(directory)).toBe(false);
  });

  it('rejects a stale vendor response and cleans up the downloaded PDF', async () => {
    request.mockResolvedValue(
      Response.json({ prediction: { res: { boxes: [] } } }),
    );
    await expect(parser.parse(input)).rejects.toThrow(
      'invalid schema 1.1 JSON on page 1',
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(existsSync(directory)).toBe(false);
  });

  it.each([undefined, 'surya-ocr2'])(
    'sends each detected page and its layout to OCR and returns the text (model %s)',
    async (ocrModel) => {
      const ocrUrl = 'http://ocr:8002/v1/ocr';
      const ocrParser = new VlmParser(
        {
          get: (key: string) =>
            ({
              VLM_OCR_MODEL: ocrModel,
              VLM_OCR_URL: ocrUrl,
              VLM_OCR_PRIVATE_KEY: 'ocr-key',
            })[key] ?? config.get(key),
        } as ConfigService,
        storage,
      );
      const predictions = ['සිංහල', 'අත්අකුරු'];
      for (const text of predictions) {
        request
          .mockResolvedValueOnce(Response.json(page))
          .mockResolvedValueOnce(
            Response.json({
              ...page,
              annotations: [{ ...page.annotations[0], text }],
            }),
          );
      }

      const result = await ocrParser.parse(input);
      expect(request).toHaveBeenCalledTimes(4);
      for (const index of [0, 1]) {
        const [url, options] = request.mock.calls[index * 2 + 1];
        expect(String(url)).toBe(ocrUrl);
        expect(options?.headers).toEqual({ Authorization: 'Bearer ocr-key' });
        const form = options?.body as FormData;
        expect(JSON.parse(form.get('layout') as string)).toEqual(page);
        expect(await (form.get('document') as Blob).text()).toBe(
          String(index + 1),
        );
      }
      expect(result.fields).toMatchObject({
        layout: {
          annotations: [
            { id: 'p1-r001', page: 1, text: predictions[0] },
            { id: 'p2-r001', page: 2, text: predictions[1] },
          ],
        },
      });
      if (ocrModel) {
        expect(result.fields).toHaveProperty('ocrModel', ocrModel);
      } else {
        expect(result.fields).not.toHaveProperty('ocrModel');
      }
    },
  );
});
