import { z } from 'zod';

const pixels = z.tuple([z.int().positive(), z.int().positive()]);
const coordinate = z.int().min(0).max(1000);
export const layoutResponse = z.strictObject({
  metadata: z.strictObject({
    schemaVersion: z.literal('1.1'),
    id: z.string(),
    name: z.string(),
    source: z.string(),
    pages: z.literal(1),
    coordinateSystem: z.strictObject({
      type: z.literal('normalized'),
      range: z.tuple([z.literal(0), z.literal(1000)]),
      origin: z.literal('top-left'),
      bboxFormat: z.literal('[x1, y1, x2, y2]'),
    }),
    sourceRender: z.strictObject({
      page1Pixels: pixels,
      page1PixelsAt300Dpi: pixels.optional(),
    }),
    importantNote: z.string(),
  }),
  annotations: z.array(
    z.strictObject({
      id: z.string(),
      page: z.literal(1),
      readingOrder: z.int().positive(),
      label: z.string(),
      text: z.string(),
      bbox: z
        .tuple([coordinate, coordinate, coordinate, coordinate])
        .refine(([left, top, right, bottom]) => left < right && top < bottom),
      questionId: z.string().optional(),
      language: z.string().optional(),
      fieldKey: z.string().optional(),
      placeholder: z.boolean().optional(),
      groupId: z.string().optional(),
      parentId: z.string().optional(),
      rowIndex: z.int().optional(),
      columnKey: z.string().optional(),
      choices: z.array(z.string()).optional(),
      notes: z.string().optional(),
      ocrConfidence: z.number().min(0).max(1).optional(),
      reviewRequired: z.boolean().optional(),
    }),
  ),
});

type PageLayout = z.infer<typeof layoutResponse>;
export interface DocumentLayout {
  metadata: Omit<PageLayout['metadata'], 'pages' | 'sourceRender'> & {
    pages: number;
    sourceRender: PageLayout['metadata']['sourceRender'] & {
      pagePixels: [number, number][];
    };
  };
  annotations: (Omit<PageLayout['annotations'][number], 'page'> & {
    page: number;
  })[];
}
