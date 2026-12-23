import type { SupabaseClient } from "@supabase/supabase-js";
import { PDF_MIME_TYPE, STORAGE_BUCKET } from "../config/constants.ts";

export interface FileStorage {
  /** A one-time URL the browser can PUT a single file to. */
  createUploadUrl(path: string): Promise<string>;
  /** Size in bytes, or null when the file does not exist. */
  getSize(path: string): Promise<number | null>;
  readStart(path: string, bytes: number): Promise<Uint8Array>;
  /** The file's bytes, or null when the file does not exist. */
  download(path: string): Promise<Uint8Array | null>;
  /** Deleting a file that is already gone is not an error. */
  remove(paths: string[]): Promise<void>;
}

const REMOVE_BATCH = 100;

export class SupabaseStorage implements FileStorage {
  constructor(private readonly client: SupabaseClient) {}

  private get bucket() {
    return this.client.storage.from(STORAGE_BUCKET);
  }

  async createUploadUrl(path: string) {
    const { data, error } = await this.bucket.createSignedUploadUrl(path);
    if (error) throw new Error("Could not create an upload URL", { cause: error });
    return data.signedUrl;
  }

  async getSize(path: string) {
    const { data, error } = await this.bucket.info(path);
    if (error) {
      if (isMissing(error)) return null;
      throw new Error("Could not read the file's details", { cause: error });
    }
    return data.size ?? null;
  }

  async readStart(path: string, bytes: number) {
    const { data, error } = await this.bucket.createSignedUrl(path, 60);
    if (error) throw new Error("Could not open the uploaded file", { cause: error });
    const response = await fetch(data.signedUrl, {
      headers: { range: `bytes=0-${bytes - 1}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Could not read the uploaded file (HTTP ${response.status})`);
    return new Uint8Array(await response.arrayBuffer()).subarray(0, bytes);
  }

  async download(path: string) {
    const { data, error } = await this.bucket.download(path);
    if (error) {
      if (isMissing(error)) return null;
      throw new Error("Could not download the file from storage", { cause: error });
    }
    return new Uint8Array(await data.arrayBuffer());
  }

  async remove(paths: string[]) {
    for (let i = 0; i < paths.length; i += REMOVE_BATCH) {
      const { error } = await this.bucket.remove(paths.slice(i, i + REMOVE_BATCH));
      if (error) throw new Error("Could not delete files from storage", { cause: error });
    }
  }

  /** Creates the private bucket, or corrects its settings if it already exists. */
  async ensureBucket(maxFileBytes: number) {
    const options = { public: false, fileSizeLimit: maxFileBytes, allowedMimeTypes: [PDF_MIME_TYPE] };
    const existing = await this.client.storage.getBucket(STORAGE_BUCKET);
    const { error } = existing.data
      ? await this.client.storage.updateBucket(STORAGE_BUCKET, options)
      : await this.client.storage.createBucket(STORAGE_BUCKET, options);
    if (error) throw new Error(`Could not set up the storage bucket: ${error.message}`, { cause: error });
  }
}

/** Storage reports a missing file as 404, or as 400 with "not found" in the text. */
function isMissing(error: { message: string }) {
  const { status, statusCode } = error as { status?: number; statusCode?: string | number };
  return status === 404 || String(statusCode) === "404" || /not.?found/i.test(error.message);
}
