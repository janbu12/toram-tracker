import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { GetObjectCommandOutput, PutObjectCommandInput } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ServerConfig } from '../config.js';
import { HttpError } from '../errors.js';

type R2Logger = {
  error: (context: Record<string, unknown>, message: string) => void;
};

export type R2ObjectBody = PutObjectCommandInput['Body'];

export interface R2ObjectInfo {
  key: string;
  size: number;
  etag: string | null;
  lastModified: Date | null;
}

export function createUserObjectKey(userId: string, category: string, fileName: string): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) {
    throw new HttpError(400, 'INVALID_OBJECT_OWNER', 'ID pengguna untuk object key tidak valid.');
  }
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(category)) {
    throw new HttpError(400, 'INVALID_OBJECT_CATEGORY', 'Kategori file tidak valid.');
  }
  const baseName = path.basename(fileName.replaceAll('\\', '/'));
  const safeName = baseName
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(-80);
  if (!safeName) throw new HttpError(400, 'INVALID_FILE_NAME', 'Nama file tidak valid.');
  return `${userId}/${category}/${randomUUID()}-${safeName}`;
}

export interface R2Storage {
  uploadObject(key: string, body: R2ObjectBody, contentType: string): Promise<void>;
  getObject(key: string, range?: string): Promise<GetObjectCommandOutput>;
  deleteObject(key: string): Promise<void>;
  listObjects(prefix: string): Promise<R2ObjectInfo[]>;
  headObject(key: string): Promise<{ size: number; contentType: string | null }>;
  getPresignedUrl(
    key: string,
    expiresIn: number,
    method?: 'GET' | 'PUT',
    options?: { contentType?: string; contentLength?: number },
  ): Promise<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function errorInfo(error: unknown): { code: string; statusCode?: number } {
  if (!isRecord(error)) return { code: 'UnknownError' };
  const metadata = isRecord(error.$metadata) ? error.$metadata : undefined;
  const statusCode = metadata?.httpStatusCode;
  return {
    code: typeof error.name === 'string' ? error.name : 'UnknownError',
    ...(typeof statusCode === 'number' ? { statusCode } : {}),
  };
}

function toR2HttpError(error: unknown, operation: string, logger: R2Logger): HttpError {
  const { code, statusCode } = errorInfo(error);
  logger.error({ operation, r2ErrorCode: code, ...(statusCode ? { statusCode } : {}) }, 'Cloudflare R2 operation failed');

  if (code === 'NoSuchBucket') {
    return new HttpError(503, 'R2_BUCKET_NOT_FOUND', 'Bucket Cloudflare R2 tidak ditemukan.');
  }
  if (code === 'NoSuchKey' || code === 'NotFound' || statusCode === 404) {
    return new HttpError(404, 'R2_OBJECT_NOT_FOUND', 'File tidak ditemukan.');
  }
  if (
    code === 'AccessDenied' ||
    code === 'InvalidAccessKeyId' ||
    code === 'SignatureDoesNotMatch' ||
    statusCode === 403
  ) {
    return new HttpError(502, 'R2_ACCESS_DENIED', 'Cloudflare R2 menolak akses. Periksa kredensial dan izin bucket.');
  }
  return new HttpError(502, 'R2_OPERATION_FAILED', 'Operasi penyimpanan file gagal.');
}

function requireR2Configuration(config: ServerConfig): {
  accessKeyId: string;
  secretAccessKey: string;
} {
  if (!config.r2AccessKeyId || !config.r2SecretAccessKey) {
    throw new HttpError(503, 'R2_NOT_CONFIGURED', 'Kredensial Cloudflare R2 belum dikonfigurasi di environment server.');
  }
  if (!config.r2Bucket || !config.r2Endpoint) {
    throw new HttpError(503, 'R2_NOT_CONFIGURED', 'Konfigurasi bucket Cloudflare R2 belum lengkap.');
  }
  return { accessKeyId: config.r2AccessKeyId, secretAccessKey: config.r2SecretAccessKey };
}

export function createR2Storage(config: ServerConfig, logger: R2Logger, client?: S3Client): R2Storage {
  const credentials = requireR2Configuration(config);
  const s3 =
    client ??
    new S3Client({
      endpoint: config.r2Endpoint,
      region: 'auto',
      forcePathStyle: false,
      credentials,
    });

  async function run<T>(operation: string, action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      throw toR2HttpError(error, operation, logger);
    }
  }

  return {
    async uploadObject(key, body, contentType) {
      await run('upload', () =>
        new Upload({
          client: s3,
          params: { Bucket: config.r2Bucket, Key: key, Body: body, ContentType: contentType },
          queueSize: 2,
          partSize: 8 * 1024 * 1024,
          leavePartsOnError: false,
        }).done(),
      );
    },

    getObject(key, range) {
      return run('get', () => s3.send(new GetObjectCommand({ Bucket: config.r2Bucket, Key: key, Range: range })));
    },

    async deleteObject(key) {
      await run('delete', () => s3.send(new DeleteObjectCommand({ Bucket: config.r2Bucket, Key: key })));
    },

    async listObjects(prefix) {
      return run('list', async () => {
        const objects: R2ObjectInfo[] = [];
        let continuationToken: string | undefined;
        do {
          const result = await s3.send(
            new ListObjectsV2Command({
              Bucket: config.r2Bucket,
              Prefix: prefix,
              ContinuationToken: continuationToken,
            }),
          );
          for (const object of result.Contents ?? []) {
            if (!object.Key) continue;
            objects.push({
              key: object.Key,
              size: object.Size ?? 0,
              etag: object.ETag ?? null,
              lastModified: object.LastModified ?? null,
            });
          }
          continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
        } while (continuationToken);
        return objects;
      });
    },

    async headObject(key) {
      const result = await run('head', () => s3.send(new HeadObjectCommand({ Bucket: config.r2Bucket, Key: key })));
      return { size: result.ContentLength ?? 0, contentType: result.ContentType ?? null };
    },

    getPresignedUrl(key, expiresIn, method = 'GET', options = {}) {
      if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 604800) {
        throw new HttpError(400, 'INVALID_PRESIGNED_URL_EXPIRY', 'Masa berlaku URL harus antara 1 dan 604800 detik.');
      }
      if (method === 'PUT' && (!options.contentType || !Number.isInteger(options.contentLength) || options.contentLength! < 1)) {
        throw new HttpError(400, 'INVALID_UPLOAD_METADATA', 'Tipe dan ukuran file wajib diisi untuk URL upload.');
      }
      const command =
        method === 'PUT'
          ? new PutObjectCommand({
              Bucket: config.r2Bucket,
              Key: key,
              ContentType: options.contentType,
              ContentLength: options.contentLength,
            })
          : new GetObjectCommand({ Bucket: config.r2Bucket, Key: key });
      return run('presign', () =>
        getSignedUrl(s3, command, {
          expiresIn,
          ...(method === 'PUT' ? { signableHeaders: new Set(['content-type', 'content-length']) } : {}),
        }),
      );
    },
  };
}

let singleton: R2Storage | null = null;

/** Reuse one S3 client/service for this server process. */
export function getR2Storage(config: ServerConfig, logger: R2Logger): R2Storage {
  singleton ??= createR2Storage(config, logger);
  return singleton;
}
