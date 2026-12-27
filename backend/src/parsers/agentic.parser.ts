import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage';
import {
  parseAgenticPage,
  requestAgenticPage,
  type AgenticAudit,
} from './agentic-page';
import type { DocumentLayout } from './layout-response';
import { ParserStepError } from './parser-step.error';
import { renderPdfPage } from './render-pdf-page';
import type {
  ParserInput,
  ParserOutput,
  ParserRuntime,
  PdfParser,
} from './parser.types';

const exec = promisify(execFile);

@Injectable()
export class AgenticParser implements PdfParser {
  readonly method = 'agentic';
  readonly supportedRuntimes: ParserRuntime[] = ['cpu'];

  constructor(
    private readonly config: ConfigService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async parse(input: ParserInput): Promise<ParserOutput> {
    const address = this.config.get<string>('AGENTIC_URL')?.trim();
    const key = this.config.get<string>('AGENTIC_PRIVATE_KEY')?.trim();
    const url = address ? URL.parse(address) : null;
    const timeout = Number(this.config.get('AGENTIC_TIMEOUT_MS') ?? 3600000);
    if (
      !key ||
      !url ||
      !['http:', 'https:'].includes(url.protocol) ||
      !Number.isSafeInteger(timeout) ||
      timeout < 1 ||
      timeout > 2147483647
    ) {
      throw new ParserStepError(
        'The Agentic service configuration is missing or invalid.',
      );
    }
    const agentic: AgenticAudit = { model: '', regions: {} };
    url.searchParams.set('document_id', input.jobId);
    url.searchParams.set('name', input.filename);
    url.searchParams.set('source', input.filename);
    const mimeType = input.mimeType.toLowerCase();
    const isPdf = mimeType === 'application/pdf';
    if (!isPdf && mimeType !== 'image/jpeg' && mimeType !== 'image/png') {
      throw new ParserStepError(
        'Layout parsing accepts PDF, JPEG, and PNG files.',
      );
    }

    const signal = AbortSignal.timeout(timeout);
    let failedOperation = 'The worker could not prepare temporary storage.';
    let directory: string | undefined;
    try {
      directory = await mkdtemp(join(tmpdir(), 'sripage-agentic-'));
      const source = join(directory, isPdf ? 'input.pdf' : 'input-image');
      const image = join(directory, 'page');
      failedOperation = 'The uploaded file could not be read from storage.';
      await pipeline(
        await this.storage.openReadStream(input.inputObjectKey, signal),
        createWriteStream(source),
        { signal },
      );
      let pages = 1;
      if (isPdf) {
        failedOperation =
          'The PDF could not be opened. Check that it is a readable, unencrypted PDF.';
        const { stdout } = await exec('pdfinfo', [source], {
          signal,
          env: { ...process.env, LC_ALL: 'C' },
        });
        pages = Number(/^Pages:\s+(\d+)$/m.exec(stdout)?.[1]);
        if (!Number.isSafeInteger(pages) || pages < 1) {
          throw new Error('Could not determine PDF page count');
        }
      } else if ((await stat(source)).size > 20 * 1024 * 1024) {
        throw new ParserStepError(
          'The layout service accepts images up to 20 MiB.',
        );
      }
      let layout: DocumentLayout | undefined;
      for (let page = 1; page <= pages; page++) {
        if (isPdf) {
          failedOperation = `The worker could not render PDF page ${page}.`;
          await renderPdfPage(source, image, page, signal);
        }
        const body = await readFile(isPdf ? `${image}.png` : source, {
          signal,
        });
        failedOperation = `Agentic service unavailable on page ${page}.`;
        const raw = await requestAgenticPage(
          url,
          key,
          isPdf ? 'image/png' : mimeType,
          body,
          page,
          signal,
        );
        failedOperation = `Invalid Agentic layout or history on page ${page}.`;
        const { metadata, annotations, model, regions, calls } =
          parseAgenticPage(raw, page);
        if (agentic.model && agentic.model !== model)
          throw new ParserStepError(failedOperation);
        agentic.model = model;
        Object.assign(agentic.regions, regions);
        if (calls) (agentic.calls ??= []).push(...calls);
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
        layout.annotations.push(...annotations);
      }
      if (!layout) throw new Error('No PDF pages were parsed');
      return {
        method: this.method,
        pages,
        fields: { layout, ocrModel: 'surya-ocr2', agentic },
      };
    } catch (error) {
      if (error instanceof ParserStepError) throw error;
      const message =
        signal.aborted ||
        (error instanceof Error && error.name === 'TimeoutError')
          ? 'Agentic processing timed out.'
          : failedOperation;
      throw new ParserStepError(message, { cause: error });
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
}
