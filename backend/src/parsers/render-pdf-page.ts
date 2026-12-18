import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export async function renderPdfPage(
  source: string,
  outputPrefix: string,
  page: number,
  signal: AbortSignal,
) {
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
      source,
      outputPrefix,
    ],
    { signal },
  );
}
