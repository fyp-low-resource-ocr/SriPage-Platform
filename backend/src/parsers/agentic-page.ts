import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { z } from 'zod';
import { layoutResponse } from './layout-response';
import { ParserStepError } from './parser-step.error';

const label = z.enum([
  'Printed text',
  'Handwritten text',
  'Table',
  'Title',
  'Section-header',
  'Logo',
  'Page-header',
  'Page-footer',
  'List-item',
  'Footnote',
  'Signature',
  'Stamp',
]);
const snapshot = layoutResponse.shape.annotations.element
  .pick({ id: true, bbox: true, text: true })
  .extend({ label });
const trace = z.strictObject({
  origin: z.enum(['paddleocr', 'qwen']),
  classificationConfidence: z.number().min(0).max(1).optional(),
  correctionAttempts: z.int().min(0).max(3),
  history: z.array(
    z.strictObject({
      operation: z.enum([
        'add_region',
        'modify_boundary',
        'merge_regions',
        'split_region',
      ]),
      before: z.array(snapshot),
      after: z.array(snapshot),
      accepted: z.boolean(),
    }),
  ),
});
const toolCall = z.strictObject({
  tool: z.enum([
    'parse_layout',
    'crop_region',
    'recognize_text',
    'add_region',
    'modify_boundary',
    'split_region',
    'merge_regions',
  ]),
  inputs: z.array(z.string()),
  outputs: z.array(z.string()),
  durationMs: z.int().nonnegative(),
  characters: z.int().nonnegative().optional(),
  outcome: z.enum(['completed', 'accepted', 'rejected']),
});
const response = z.strictObject({
  layout: layoutResponse,
  agentic: z.strictObject({
    model: z.string().min(1),
    calls: z.array(toolCall).optional(),
    regions: z.record(z.string(), trace),
  }),
});
export type AgenticAudit = Omit<
  z.infer<typeof response>['agentic'],
  'calls'
> & {
  calls?: (z.infer<typeof toolCall> & { page: number })[];
};

export function parseAgenticPage(raw: unknown, page: number) {
  const { layout, agentic } = response.parse(raw);
  const ids = new Map(
    layout.annotations.map(({ id }, i) => [
      id,
      `p${page}-r${String(i + 1).padStart(3, '0')}`,
    ]),
  );
  if (
    ids.size !== layout.annotations.length ||
    ids.size !== Object.keys(agentic.regions).length
  )
    throw new Error('Invalid Agentic IDs');
  const regions: AgenticAudit['regions'] = {};
  const annotations = layout.annotations.map((region, i) => {
    const id = ids.get(region.id)!;
    if (
      !Object.hasOwn(agentic.regions, region.id) ||
      region.readingOrder !== i + 1 ||
      (region.parentId !== undefined &&
        (!ids.has(region.parentId) || region.parentId === region.id))
    )
      throw new Error('Invalid Agentic references');
    label.parse(region.label);
    const audit = agentic.regions[region.id];
    for (const event of audit.history) {
      for (const item of [...event.before, ...event.after]) {
        item.id = ids.get(item.id) ?? `p${page}-history-${item.id}`;
      }
    }
    regions[id] = audit;
    return {
      ...region,
      id,
      page,
      parentId:
        region.parentId === undefined ? undefined : ids.get(region.parentId),
    };
  });
  const regionId = (id: string) => ids.get(id) ?? `p${page}-history-${id}`;
  return {
    calls: agentic.calls?.map((call) => ({
      ...call,
      page,
      inputs: call.inputs.map(regionId),
      outputs: call.outputs.map(regionId),
    })),
    metadata: layout.metadata,
    annotations,
    model: agentic.model,
    regions,
  };
}

const failureStages = new Map([
  ['layout', 'Layout parsing'],
  ['ocr', 'Text recognition'],
  ['qwen', 'Qwen inference'],
  ['result', 'Result validation'],
  ['configuration', 'Service configuration'],
]);

// Long reasoning runs can exceed the built-in fetch headers timeout.
export function requestAgenticPage(
  url: URL,
  key: string,
  mime: string,
  body: Buffer,
  page: number,
  signal: AbortSignal,
) {
  return new Promise<unknown>((resolve, reject) => {
    const request = url.protocol === 'https:' ? https : http;
    const req = request(
      url,
      {
        method: 'POST',
        signal,
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': mime,
          'Content-Length': body.length,
        },
      },
      (res) => {
        res.on('error', reject);
        if (res.statusCode !== 200) {
          const header = res.headers['x-agentic-stage'];
          const stage = typeof header === 'string' && failureStages.get(header);
          reject(
            new ParserStepError(
              `Agentic service returned HTTP ${res.statusCode} on page ${page}.` +
                (stage ? ` ${stage} failed.` : ''),
            ),
          );
          res.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 32 * 1024 * 1024)
            res.destroy(new Error('Oversized Agentic response'));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString()));
          } catch {
            reject(
              new ParserStepError(`Invalid Agentic JSON on page ${page}.`),
            );
          }
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}
