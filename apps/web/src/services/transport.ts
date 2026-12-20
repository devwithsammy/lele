import { CHUNK_HASH_HEADER, type CreateTransferInput } from '@lele/shared';
import { TransferHttpError, type ChunkSource, type UploadTransport } from '@lele/shared/client';
import { ApiError, api, authToken } from './api';

function toTransferError(err: unknown): never {
  if (err instanceof ApiError) {
    throw new TransferHttpError(err.status, err.code === 'aborted' ? 'aborted' : err.status === 0 ? 'network' : (err.code as never), err.message);
  }
  throw err;
}

/** Reads a Blob with FileReader: a different code path in WebKit than Blob.arrayBuffer(), used on retries. */
function readWithFileReader(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.onabort = () => reject(new Error('FileReader aborted'));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * A browser File handed out in slices. `body()` gives the raw Blob slice, which XHR streams from disk without
 * the page ever holding or hashing the bytes; `read()` is the in-memory path for hashed uploads.
 */
export function fileSource(file: File): ChunkSource {
  return {
    size: file.size,
    body: (start, end) => file.slice(start, end),
    async read(start, end, attempt = 0) {
      const slice = file.slice(start, end);
      try {
        const buf = attempt % 2 === 0 ? await slice.arrayBuffer() : await readWithFileReader(slice);
        return new Uint8Array(buf);
      } catch {
        throw new TransferHttpError(0, 'bad_request', 'The file can no longer be read. Select it again to resume.');
      }
    },
  };
}

/** No upload progress and no response for this long means the request is stuck: abort it so it is retried. */
const CHUNK_IDLE_MS = 90_000;
/** Once the browser has sent every byte, the PC only has to flush and reply: wait this long at most. */
const REPLY_WAIT_MS = 30_000;
/** After an error status, how long to wait for its JSON body before giving up on reading the message. */
const ERROR_BODY_WAIT_MS = 5_000;

/** Diagnostics for the first chunks and every retry, so the PC's log shows where a request stops. */
function trace(index: number, attempt: number, event: string, detail: Record<string, string | number | boolean | null> = {}) {
  if (index < 6 || attempt > 0) void api.diag(event, { index, attempt, ...detail });
}

interface PutArgs {
  id: string;
  index: number;
  attempt: number;
  payload: Blob | Uint8Array;
  size: number;
  sha256: string | null;
  onProgress: (loaded: number) => void;
  signal: AbortSignal;
}

function errorFromBody(status: number, text: string): TransferHttpError {
  let code = 'internal';
  let message = `HTTP ${status}`;
  try {
    const body = JSON.parse(text) as { error?: { code: string; message: string } };
    code = body.error?.code ?? code;
    message = body.error?.message ?? message;
  } catch {
    /* not JSON */
  }
  return new TransferHttpError(status, code as never, message);
}

function headersFor(sha256: string | null): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/octet-stream' };
  const token = authToken();
  if (token) h.authorization = `Bearer ${token}`;
  if (sha256) h[CHUNK_HASH_HEADER] = sha256;
  return h;
}

/**
 * Chunk uploads use XMLHttpRequest because fetch() has no upload progress events. Progress within a chunk
 * keeps the speed readout honest on slow Wi-Fi, where one 8 MB chunk can take several seconds.
 */
function putWithXhr(args: PutArgs): Promise<void> {
  const { id, index, attempt, payload, size, sha256, onProgress, signal } = args;
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new TransferHttpError(0, 'aborted', 'aborted'));
    const t0 = Date.now();
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/transfers/${id}/chunks/${index}`);
    xhr.timeout = 180_000;
    for (const [k, v] of Object.entries(headersFor(sha256))) xhr.setRequestHeader(k, v);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stalled: string | null = null;
    let settled = false;
    const arm = (ms: number, why: string) => {
      if (settled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = why;
        trace(index, attempt, 'xhr.stalled', { why, ms: Date.now() - t0, readyState: xhr.readyState });
        xhr.abort();
      }, ms);
    };
    xhr.upload.onprogress = (e) => {
      arm(CHUNK_IDLE_MS, 'no upload progress');
      onProgress(e.loaded);
    };
    xhr.upload.onload = () => {
      trace(index, attempt, 'xhr.sent', { ms: Date.now() - t0 });
      arm(REPLY_WAIT_MS, 'no reply after sending');
    };
    xhr.onreadystatechange = () => {
      if (xhr.readyState !== 2 || settled) return;
      trace(index, attempt, 'xhr.headers', { status: xhr.status, ms: Date.now() - t0 });
      if (xhr.status >= 200 && xhr.status < 300) {
        // The PC sends its status only after the chunk is on disk and hashed, so a 2xx status line is the
        // acknowledgement. iOS Safari can leave the reply body "loading" until the connection closes, so
        // don't wait for it: settle now and drop the request (the PC has already finished with it).
        settled = true;
        done();
        onProgress(size);
        resolve();
        xhr.abort();
      } else {
        // Error statuses carry a JSON message; give it a moment, then fail with the status alone.
        arm(ERROR_BODY_WAIT_MS, 'error reply body');
      }
    };
    const onAbort = () => xhr.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const done = () => {
      if (timer) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    xhr.onload = () => {
      if (settled) return;
      settled = true;
      done();
      trace(index, attempt, 'xhr.loaded', { status: xhr.status, ms: Date.now() - t0 });
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(size);
        return resolve();
      }
      reject(errorFromBody(xhr.status, xhr.responseText));
    };
    xhr.onerror = () => {
      if (settled) return;
      settled = true;
      done();
      trace(index, attempt, 'xhr.error', { ms: Date.now() - t0, readyState: xhr.readyState });
      reject(new TransferHttpError(0, 'network', `Chunk ${index + 1}: the connection to the PC dropped, or the file could not be read.`));
    };
    xhr.ontimeout = () => {
      if (settled) return;
      settled = true;
      done();
      reject(new TransferHttpError(0, 'network', 'The PC stopped responding.'));
    };
    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      done();
      if (stalled === 'error reply body') reject(errorFromBody(xhr.status, ''));
      else if (stalled) reject(new TransferHttpError(0, 'network', `Chunk ${index + 1} stalled (${stalled}).`));
      else reject(new TransferHttpError(0, 'aborted', 'aborted'));
    };
    arm(CHUNK_IDLE_MS, 'no upload progress');
    xhr.send(payload as Blob | Uint8Array<ArrayBuffer>);
  });
}

/** fetch() fallback used on retries: no progress events, but a separate code path in Safari. */
async function putWithFetch(args: PutArgs): Promise<void> {
  const { id, index, attempt, payload, size, sha256, onProgress, signal } = args;
  const t0 = Date.now();
  const ac = new AbortController();
  const onAbort = () => ac.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => ac.abort(), 150_000);
  try {
    const res = await fetch(`/api/transfers/${id}/chunks/${index}`, {
      method: 'PUT',
      headers: headersFor(sha256),
      body: payload as Blob | Uint8Array<ArrayBuffer>,
      signal: ac.signal,
      cache: 'no-store',
    });
    trace(index, attempt, 'fetch.headers', { status: res.status, ms: Date.now() - t0 });
    if (res.ok) {
      // As with XHR: the status is the acknowledgement; don't wait on a body Safari may never finish.
      void res.body?.cancel().catch(() => {});
      ac.abort();
      onProgress(size);
      return;
    }
    const text = await Promise.race([
      res.text().catch(() => ''),
      new Promise<string>((r) => setTimeout(() => r(''), ERROR_BODY_WAIT_MS)),
    ]);
    ac.abort();
    throw errorFromBody(res.status, text);
  } catch (err) {
    if (err instanceof TransferHttpError) throw err;
    if (signal.aborted) throw new TransferHttpError(0, 'aborted', 'aborted');
    trace(index, attempt, 'fetch.error', { ms: Date.now() - t0, message: err instanceof Error ? err.message : String(err) });
    throw new TransferHttpError(0, 'network', `Chunk ${index + 1}: the connection to the PC dropped.`);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

export const browserTransport: UploadTransport = {
  declare: (input: CreateTransferInput, signal) => api.declare(input, signal).catch(toTransferError),
  status: (id, signal) => api.transfer(id, signal).catch(toTransferError),
  complete: (id, signal) => api.complete(id, signal).catch(toTransferError),
  sendChunk: ({ id, index, data, sha256, onProgress, signal }) =>
    putWithXhr({ id, index, attempt: 0, payload: data, size: data.byteLength, sha256, onProgress, signal }),
  // First try XHR (progress events); retries alternate with fetch() in case XHR is what gets stuck.
  sendChunkBody: ({ id, index, body, size, attempt, onProgress, signal }) =>
    (attempt % 2 === 0 ? putWithXhr : putWithFetch)({ id, index, attempt, payload: body as Blob, size, sha256: null, onProgress, signal }),
};
