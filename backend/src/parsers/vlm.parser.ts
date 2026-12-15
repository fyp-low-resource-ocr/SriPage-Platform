import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage';
import { layoutResponse, type DocumentLayout } from './layout-response';
import { ParserStepError } from './parser-step.error';
import type {
  ParserInput,
  ParserOutput,
  ParserRuntime,
  PdfParser,
} from './parser.types';

const exec = promisify(execFile);

@Injectable()
export class VlmParser implements PdfParser {
  readonly method = 'vlm';
  readonly supportedRuntimes: ParserRuntime[] = ['cpu'];

  constructor(
    private readonly config: ConfigService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async parse(input: ParserInput): Promise<ParserOutput> {
    const model = this.config.get<string>('VLM_LAYOUT_PARSER_MODEL');
    const address = this.config.get<string>('VLM_LAYOUT_PARSER_URL');
    const key = this.config.get<string>('VLM_LAYOUT_PARSER_PRIVATE_KEY');
    const url = address ? URL.parse(address) : null;
    if (
      model !== 'PP-DocLayoutV2' ||
      !key?.trim() ||
      !url ||
      !['http:', 'https:'].includes(url.protocol)
    ) {
      throw new ParserStepError(
        'The layout service configuration is missing or invalid.',
      );
    }
    url.searchParams.set('document_id', input.jobId);
    url.searchParams.set('name', input.filename);
    url.searchParams.set('source', input.filename);

    const signal = AbortSignal.timeout(15 * 60 * 1000);
    let failedOperation = 'The worker could not prepare temporary storage.';
    let directory: string | undefined;
    try {
      directory = await mkdtemp(join(tmpdir(), 'sripage-layout-'));
      const pdf = join(directory, 'input.pdf');
      const image = join(directory, 'page');
      failedOperation = 'The uploaded PDF could not be read from storage.';
      await pipeline(
        await this.storage.openReadStream(input.inputObjectKey, signal),
        createWriteStream(pdf),
        { signal },
      );
      failedOperation =
        'The PDF could not be opened. Check that it is a readable, unencrypted PDF.';
      const { stdout } = await exec('pdfinfo', [pdf], {
        signal,
        env: { ...process.env, LC_ALL: 'C' },
      });
      const pages = Number(/^Pages:\s+(\d+)$/m.exec(stdout)?.[1]);
      if (!Number.isSafeInteger(pages) || pages < 1) {
        throw new Error('Could not determine PDF page count');
      }
      let layout: DocumentLayout | undefined;
      for (let page = 1; page <= pages; page++) {
        failedOperation = `The worker could not render PDF page ${page}.`;
        const number = String(page);
        await exec(
          'pdftoppm',
          [
            '-f',
            number,
            '-l',
            number,
            '-scale-to',
            '2400',
            '-singlefile',
            '-png',
            pdf,
            image,
          ],
          { signal },
        );
        const body = await readFile(`${image}.png`, { signal });
        failedOperation = `The layout service could not be reached for page ${page}.`;
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'image/png',
          },
          body,
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new ParserStepError(
            `Layout service returned HTTP ${response.status} on page ${page}`,
          );
        }
        failedOperation = `Layout service returned invalid schema 1.1 JSON on page ${page}`;
        const parsed = layoutResponse.safeParse(await response.json());
        if (!parsed.success) {
          throw new ParserStepError(failedOperation);
        }
        const { metadata, annotations } = parsed.data;
        layout ??= {
          metadata: {
            ...metadata,
            pages,
            sourceRender: { ...metadata.sourceRender, pagePixels: [] },
          },
          annotations: [],
        };
        layout.metadata.sourceRender.pagePixels.push(
          metadata.sourceRender.page1Pixels,
        );
        const ids = new Map(
          annotations.map(({ id }, index) => [
            id,
            `p${page}-r${String(index + 1).padStart(3, '0')}`,
          ]),
        );
        layout.annotations.push(
          ...annotations.map(({ parentId, ...region }, index) => ({
            ...region,
            id: `p${page}-r${String(index + 1).padStart(3, '0')}`,
            page,
            readingOrder: index + 1,
            parentId: parentId === undefined ? undefined : ids.get(parentId),
          })),
        );
      }
      if (!layout) throw new Error('No PDF pages were parsed');
      return { method: this.method, pages, fields: { layout } };
    } catch (error) {
      if (error instanceof ParserStepError) throw error;
      const message =
        signal.aborted ||
        (error instanceof Error && error.name === 'TimeoutError')
          ? 'Layout processing timed out.'
          : failedOperation;
      throw new ParserStepError(message, { cause: error });
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
}
