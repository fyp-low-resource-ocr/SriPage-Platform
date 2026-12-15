import type { Readable } from 'node:stream';

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

export interface ObjectStorage {
  presignUpload(objectKey: string): Promise<string>;
  openReadStream(objectKey: string, signal: AbortSignal): Promise<Readable>;
  putJson(objectKey: string, value: unknown): Promise<void>;
  presignDownload(objectKey: string): Promise<string>;
}
