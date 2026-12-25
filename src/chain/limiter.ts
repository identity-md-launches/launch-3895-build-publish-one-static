/** A small priority semaphore. Waiting callers leave the queue when their signal aborts. */
export class Limiter {
  private active = 0;
  private queue: { priority: number; start: () => void }[] = [];

  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>, signal: AbortSignal, priority = 0): Promise<T> {
    await this.acquire(signal, priority);
    try {
      signal.throwIfAborted();
      return await task();
    } finally {
      this.active--;
      this.queue.shift()?.start();
    }
  }

  private acquire(signal: AbortSignal, priority: number): Promise<void> {
    signal.throwIfAborted();
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.queue = this.queue.filter((other) => other !== entry);
        reject(signal.reason);
      };
      const entry = {
        priority,
        start: () => {
          signal.removeEventListener('abort', onAbort);
          this.active++;
          resolve();
        },
      };
      signal.addEventListener('abort', onAbort, { once: true });
      const index = this.queue.findIndex((other) => other.priority < priority);
      if (index === -1) this.queue.push(entry);
      else this.queue.splice(index, 0, entry);
    });
  }
}
