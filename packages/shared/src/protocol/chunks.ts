export interface ChunkRange {
  index: number;
  start: number;
  /** Exclusive. */
  end: number;
}

export function chunkCount(size: number, chunkSize: number): number {
  if (chunkSize <= 0) throw new RangeError('chunkSize must be positive');
  // An empty file is one empty chunk, so the same code path creates it.
  return size === 0 ? 1 : Math.ceil(size / chunkSize);
}

export function chunkRange(index: number, size: number, chunkSize: number): ChunkRange {
  const count = chunkCount(size, chunkSize);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError(`chunk index ${index} out of range 0..${count - 1}`);
  }
  const start = index * chunkSize;
  return { index, start, end: Math.min(size, start + chunkSize) };
}

export function missingChunks(size: number, chunkSize: number, received: Iterable<number>): number[] {
  const have = new Set(received);
  const out: number[] = [];
  for (let i = 0; i < chunkCount(size, chunkSize); i++) if (!have.has(i)) out.push(i);
  return out;
}
