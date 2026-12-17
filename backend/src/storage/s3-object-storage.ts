import { Readable } from 'node:stream';
import {
  BucketAlreadyOwnedByYou,
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type BucketLocationConstraint,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ObjectStorage } from './object-storage';

const SIGNED_URL_TTL_SECONDS = 900;

@Injectable()
export class S3ObjectStorage implements ObjectStorage, OnModuleInit {
  private readonly client: S3Client;
  private readonly presignClient: S3Client;
  private readonly publicPath: string;
  private readonly bucket: string;
  private readonly region: string;

  constructor(private readonly config: ConfigService) {
    const endpoint = config.get('STORAGE_ENDPOINT', 'http://localhost:9000');
    this.bucket = config.get('STORAGE_BUCKET', 'sripage');
    this.region = config.get('STORAGE_REGION', 'us-east-1');
    const options = {
      region: this.region,
      forcePathStyle: config.get('STORAGE_FORCE_PATH_STYLE', 'true') === 'true',
      // A presigned PUT is generated before the browser supplies the payload.
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      credentials: {
        accessKeyId: config.getOrThrow<string>('STORAGE_ACCESS_KEY'),
        secretAccessKey: config.getOrThrow<string>('STORAGE_SECRET_KEY'),
      },
    };
    this.client = new S3Client({ ...options, endpoint });
    const publicEndpoint = config.get('STORAGE_PUBLIC_ENDPOINT', endpoint);
    this.publicPath =
      publicEndpoint.startsWith('/') && !publicEndpoint.startsWith('//')
        ? publicEndpoint.replace(/\/+$/, '')
        : '';
    this.presignClient = new S3Client({
      ...options,
      endpoint: this.publicPath ? endpoint : publicEndpoint,
    });
  }

  async onModuleInit() {
    if (this.config.get('STORAGE_CREATE_BUCKET', 'true') !== 'true') return;

    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return;
    } catch (error) {
      if (
        !(error instanceof S3ServiceException) ||
        error.$metadata.httpStatusCode !== 404
      ) {
        throw error;
      }
    }

    try {
      await this.client.send(
        new CreateBucketCommand({
          Bucket: this.bucket,
          CreateBucketConfiguration:
            this.region === 'us-east-1'
              ? undefined
              : { LocationConstraint: this.region as BucketLocationConstraint },
        }),
      );
    } catch (error) {
      if (!(error instanceof BucketAlreadyOwnedByYou)) throw error;
    }
  }

  async presignUpload(objectKey: string) {
    const url = await getSignedUrl(
      this.presignClient,
      new PutObjectCommand({ Bucket: this.bucket, Key: objectKey }),
      { expiresIn: SIGNED_URL_TTL_SECONDS },
    );
    return this.toPublicUrl(url);
  }

  async openReadStream(objectKey: string, signal: AbortSignal) {
    const { Body } = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }),
      { abortSignal: signal },
    );
    if (!(Body instanceof Readable))
      throw new Error('Object has no readable body');
    return Body;
  }

  async putJson(objectKey: string, value: unknown) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        Body: Buffer.from(JSON.stringify(value, null, 2)),
        ContentType: 'application/json',
      }),
    );
  }

  async presignDownload(objectKey: string) {
    const url = await getSignedUrl(
      this.presignClient,
      new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }),
      { expiresIn: SIGNED_URL_TTL_SECONDS },
    );
    return this.toPublicUrl(url);
  }

  private toPublicUrl(url: string) {
    if (!this.publicPath) return url;
    const { pathname, search } = new URL(url);
    return `${this.publicPath}${pathname}${search}`;
  }
}
