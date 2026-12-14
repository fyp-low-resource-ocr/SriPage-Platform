export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

export interface ObjectStorage {
  presignUpload(objectKey: string): Promise<string>;
  putJson(objectKey: string, value: unknown): Promise<void>;
  presignDownload(objectKey: string): Promise<string>;
}
