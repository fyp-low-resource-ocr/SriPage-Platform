import { request } from 'node:http';
import { requestAgenticPage } from './agentic-page';

jest.mock('node:http', () => ({ request: jest.fn() }));

it.each([
  ['ocr', ' Text recognition failed.'],
  ['layout', ' Layout parsing failed.'],
  ['qwen', ' Qwen inference failed.'],
  ['untrusted text', ''],
  [undefined, ''],
])('reports only known Agentic failure stages (%s)', async (stage, suffix) => {
  (request as jest.Mock).mockImplementationOnce(
    (_url, _options, respond: (response: object) => void) => {
      respond({
        statusCode: 502,
        headers: { 'x-agentic-stage': stage },
        on: jest.fn(),
        destroy: jest.fn(),
      });
      return { on: jest.fn(), end: jest.fn() };
    },
  );
  await expect(
    requestAgenticPage(
      new URL('http://agentic/v1/agentic'),
      'key',
      'image/png',
      Buffer.alloc(0),
      1,
      new AbortController().signal,
    ),
  ).rejects.toEqual(
    new Error('Agentic service returned HTTP 502 on page 1.' + suffix),
  );
});
