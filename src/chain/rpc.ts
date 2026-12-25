export type FaultKind =
  | 'timeout'
  | 'network'
  | 'http'
  | 'rate-limit'
  | 'rpc'
  | 'gas'
  | 'revert'
  | 'block-unavailable'
  | 'malformed'
  | 'too-large';

export class RpcFault extends Error {
  override name = 'RpcFault';
  constructor(
    readonly kind: FaultKind,
    message: string,
    readonly extra: { data?: string; retryAfterMs?: number } = {},
  ) {
    super(message);
  }
}

export interface RpcOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  timeoutMs?: number;
  attempts?: number;
  backoffMs?: number;
  maxResponseBytes?: number;
}

export interface RequestOptions {
  signal: AbortSignal;
  timeoutMs?: number;
  attempts?: number;
}

const MAX_BACKOFF_MS = 10_000;
const RETRYABLE: ReadonlySet<FaultKind> = new Set(['timeout', 'network', 'http', 'rate-limit', 'rpc', 'block-unavailable']);

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Provider text is untrusted: shortened, stripped of control characters, only ever shown as text. */
const quote = (value: unknown) =>
  String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 160);

function revertData(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return /0x[0-9a-fA-F]{8,}/.exec(value)?.[0].toLowerCase();
  if (depth > 2 || typeof value !== 'object' || value === null) return undefined;
  const { data, result, originalError } = value as Record<string, unknown>;
  return revertData(data ?? result ?? originalError, depth + 1);
}

function classify(error: Record<string, unknown>): RpcFault {
  const message = quote(error.message);
  const said = message ? ` It said: ${message}` : '';
  const data = revertData(error.data);
  if (
    /header not found|missing trie node|unknown block|block[^.]{0,80}(not found|not available|unavailable|out of range)|state[^.]{0,80}(not available|unavailable|pruned)|historical state|could not find block|pruned|future block/i.test(message)
  ) {
    return new RpcFault('block-unavailable', `The RPC cannot serve this block.${said}`);
  }
  if (error.code === 3 || /revert/i.test(message)) {
    return new RpcFault('revert', `The contract refused the call.${said}`, { data });
  }
  if (error.code === -32005 || /rate limit|too many requests|limit exceeded/i.test(message)) {
    return new RpcFault('rate-limit', `The RPC is limiting requests.${said}`);
  }
  if (/out ?of ?gas|gas (limit|cap|required|allowance|too)|exceeds[^.]{0,40}gas/i.test(message)) {
    return new RpcFault('gas', `The RPC does not allow enough gas for this call.${said}`);
  }
  return new RpcFault('rpc', `The RPC reported an error.${said}`, { data });
}

function retryAfter(response: Response): number | undefined {
  const seconds = Number(response.headers.get('retry-after') ?? NaN);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, MAX_BACKOFF_MS) : undefined;
}

async function readText(response: Response, limit: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel().catch(() => undefined);
      throw new RpcFault('too-large', 'The RPC reply is larger than this viewer accepts.');
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Read-only JSON-RPC over fetch with a timeout, a size bound and bounded retries. */
export class RpcClient {
  private nextId = 1;
  private readonly options: Required<RpcOptions>;

  constructor(
    private readonly url: string,
    options: RpcOptions = {},
  ) {
    this.options = {
      fetch: options.fetch ?? ((input, init) => fetch(input, init)),
      sleep: options.sleep ?? abortableSleep,
      timeoutMs: options.timeoutMs ?? 20_000,
      attempts: options.attempts ?? 3,
      backoffMs: options.backoffMs ?? 600,
      maxResponseBytes: options.maxResponseBytes ?? 4_000_000,
    };
  }

  /** Every attempt sends the same params, so a retry can never drift to another block. */
  async request(
    method: 'eth_chainId' | 'eth_blockNumber' | 'eth_getCode' | 'eth_call',
    params: unknown[],
    { signal, timeoutMs = this.options.timeoutMs, attempts = this.options.attempts }: RequestOptions,
  ): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.once(method, params, signal, timeoutMs);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof RpcFault) || !RETRYABLE.has(error.kind) || attempt >= attempts) throw error;
        const backoff = Math.min(this.options.backoffMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);
        await this.options.sleep(Math.max(backoff, error.extra.retryAfterMs ?? 0), signal);
      }
    }
  }

  private async once(method: string, params: unknown[], signal: AbortSignal, timeoutMs: number): Promise<string> {
    const id = this.nextId++;
    const attempt = new AbortController();
    const forward = () => attempt.abort(signal.reason);
    signal.throwIfAborted();
    signal.addEventListener('abort', forward, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      attempt.abort();
    }, timeoutMs);
    let response: Response;
    let text: string;
    try {
      response = await this.options.fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: attempt.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      text = await readText(response, this.options.maxResponseBytes);
    } catch (error) {
      signal.throwIfAborted();
      if (timedOut) throw new RpcFault('timeout', 'The RPC took too long to reply.');
      if (error instanceof RpcFault) throw error;
      throw new RpcFault('network', 'The RPC could not be reached from this browser.');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', forward);
    }

    if (response.status === 429) {
      throw new RpcFault('rate-limit', 'The RPC is limiting requests (HTTP 429).', { retryAfterMs: retryAfter(response) });
    }
    let body: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
    } catch {
      /* handled below: an HTTP error may carry no JSON at all */
    }
    if (body && typeof body.error === 'object' && body.error !== null) {
      throw classify(body.error as Record<string, unknown>);
    }
    if (!response.ok) {
      const kind = response.status === 413 ? 'too-large' : 'http';
      throw new RpcFault(kind, `The RPC returned HTTP ${response.status}.`);
    }
    if (!body || body.jsonrpc !== '2.0' || body.id !== id || typeof body.result !== 'string') {
      throw new RpcFault('malformed', 'The RPC sent a malformed reply.');
    }
    return body.result;
  }
}
