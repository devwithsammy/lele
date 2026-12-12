import { CHUNK_HASH_HEADER, type CreateTransferInput } from '@lele/shared';
import { TransferHttpError, type ChunkSource, type UploadTransport } from '@lele/shared/client';
import { ApiError, api, authToken } from './api';

function toTransferError(err: unknown): never {
  if (err instanceof ApiError) {
    throw new TransferHttpError(err.status, err.code === 'aborted' ? 'aborted' : err.status === 0 ? 'network' : (err.code as never), err.message);
  }
  throw err;
}

/** A browser File read in slices; only the requested slice is ever in memory. */
export function fileSource(file: File): ChunkSource {
  return {
    size: file.size,
    async read(start, end) {
      try {
        return new Uint8Array(await file.slice(start, end).arrayBuffer());
      } catch {
        throw new TransferHttpError(0, 'bad_request', 'The file can no longer be read. Select it again to resume.');
      }
    },
  };
}

/**
 * Chunk uploads use XMLHttpRequest because fetch() has no upload progress events. Progress within a chunk
 * keeps the speed readout honest on slow Wi-Fi, where one 8 MB chunk can take several seconds.
 */
export const browserTransport: UploadTransport = {
  declare: (input: CreateTransferInput, signal) => api.declare(input, signal).catch(toTransferError),
  status: (id, signal) => api.transfer(id, signal).catch(toTransferError),
  complete: (id, signal) => api.complete(id, signal).catch(toTransferError),
  sendChunk({ id, index, data, sha256, onProgress, signal }) {
    return new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(new TransferHttpError(0, 'aborted', 'aborted'));
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `/api/transfers/${id}/chunks/${index}`);
      xhr.timeout = 180_000;
      const token = authToken();
      if (token) xhr.setRequestHeader('authorization', `Bearer ${token}`);
      xhr.setRequestHeader('content-type', 'application/octet-stream');
      xhr.setRequestHeader(CHUNK_HASH_HEADER, sha256);
      xhr.upload.onprogress = (e) => onProgress(e.loaded);
      const onAbort = () => xhr.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      const done = () => signal.removeEventListener('abort', onAbort);
      xhr.onload = () => {
        done();
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(data.byteLength);
          return resolve();
        }
        let code = 'internal';
        let message = `HTTP ${xhr.status}`;
        try {
          const body = JSON.parse(xhr.responseText) as { error?: { code: string; message: string } };
          code = body.error?.code ?? code;
          message = body.error?.message ?? message;
        } catch {
          /* not JSON */
        }
        reject(new TransferHttpError(xhr.status, code as never, message));
      };
      xhr.onerror = () => {
        done();
        reject(new TransferHttpError(0, 'network', 'The connection to the PC dropped.'));
      };
      xhr.ontimeout = () => {
        done();
        reject(new TransferHttpError(0, 'network', 'The PC stopped responding.'));
      };
      xhr.onabort = () => {
        done();
        reject(new TransferHttpError(0, 'aborted', 'aborted'));
      };
      xhr.send(data as Uint8Array<ArrayBuffer>);
    });
  },
};
