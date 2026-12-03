/** Small promise pool: at most `max` tasks run at once, FIFO. */
export class Limiter {
  private active = 0;
  private queue: (() => void)[] = [];
  /** can be lowered or raised at any time; takes effect as running tasks finish */
  constructor(public max: number) {}

  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.active < this.max && this.queue.length === 0) {
      this.active++;
    } else {
      // the slot is handed over (active already incremented) when `go` is called
      await new Promise<void>((resolve, reject) => {
        const go = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        const onAbort = () => {
          this.queue = this.queue.filter((q) => q !== go);
          reject(signal!.reason ?? new DOMException('Aborted', 'AbortError'));
        };
        this.queue.push(go);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    try {
      return await fn();
    } finally {
      this.active--;
      this.pump();
    }
  }

  private pump() {
    while (this.active < this.max && this.queue.length) {
      this.active++;
      this.queue.shift()!();
    }
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal!.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}
