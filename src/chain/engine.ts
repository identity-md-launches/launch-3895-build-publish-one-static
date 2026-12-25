import { isPieceId, PIECE_COUNT } from '../domain/pieces.ts';
import {
  callInterface,
  callPiece,
  decodeAddress,
  decodeBool,
  DecodeError,
  decodeListing,
  decodeOwner,
  decodeString,
  decodeUint,
  ERC721_INTERFACE,
  ERC721_METADATA_INTERFACE,
  NONEXISTENT_TOKEN,
  SELECTORS,
  uintWord,
  type Listing,
} from './abi.ts';
import type { Address } from './address.ts';
import { decodeTokenUri, svgToDataUrl, type TokenMetadata } from './art.ts';
import { SEPOLIA_CHAIN_ID, type Deployment } from './config.ts';
import { Limiter } from './limiter.ts';
import { abortableSleep, RpcClient, RpcFault, type RpcOptions } from './rpc.ts';

export const COLLECTION_NAME = 'What World — The Perfect Sphere of the Trinity';
export const COLLECTION_SYMBOL = 'WWD2';
export const MINT_PRICE = 120000000000000000n;

const TOKEN_URI_GAS = '0x1c9c380'; // 30,000,000
const SVG_GAS = '0x1000000'; // 16,777,216
const MAX_AUTO_RESTARTS = 2;
const RESTART_BUDGET_RESET_MS = 5 * 60_000;

export type MintStatus = 'minted' | 'unminted' | 'unknown';

/** A value always travels with the block it was read at. */
export interface Dated<T> {
  value: T;
  block: bigint;
}

export type Read<T> =
  | { status: 'loading'; last?: Dated<T> }
  | { status: 'ok'; value: T; block: bigint }
  | { status: 'error'; message: string; last?: Dated<T> };

export interface Snapshot {
  address: Address;
  block: bigint;
  supply: number;
}

export type FaultCode =
  | 'unreachable'
  | 'wrong-chain'
  | 'no-code'
  | 'wrong-identity'
  | 'identity-unknown'
  | 'supply-unknown'
  | 'behind'
  | 'inconsistent'
  | 'block-unavailable';

export interface Fault {
  code: FaultCode;
  title: string;
  message: string;
  /** The block to retry at. Without one, only a refresh at a new block makes sense. */
  block?: bigint;
}

export interface ArtView {
  phase: 'loading' | 'ready' | 'failed';
  src?: string;
  message?: string;
  metadata: Read<TokenMetadata> | null;
}

export type DetailField = 'owner' | 'broker' | 'listing';

export interface Detail {
  id: number;
  owner: Read<Address>;
  broker: Read<Address>;
  listing: Read<Listing>;
}

export interface EngineState {
  deployment: Deployment | null;
  phase: 'idle' | 'checking' | 'ready' | 'error';
  /** What the current check is doing, in words. */
  step: string;
  fault: Fault | null;
  /** The last supply confirmed by a complete check. Stale whenever phase is not "ready". */
  snapshot: Snapshot | null;
  art: ReadonlyMap<number, ArtView>;
  detail: Detail | null;
}

const EMPTY: EngineState = {
  deployment: null,
  phase: 'idle',
  step: '',
  fault: null,
  snapshot: null,
  art: new Map(),
  detail: null,
};

export function mintStatus(snapshot: Snapshot | null, id: number): MintStatus {
  if (!snapshot || !isPieceId(id)) return 'unknown';
  return id <= snapshot.supply ? 'minted' : 'unminted';
}

/** Identifies one refresh. Every reply is checked against it before it may change the state. */
interface Token {
  generation: number;
  address: Address;
  block: bigint | null;
}

class Stop extends Error {
  constructor(
    readonly fault: Fault,
    /** Whether earlier confirmed data may stay on screen, labelled stale. */
    readonly keepSnapshot: boolean,
  ) {
    super(fault.title);
  }
}

class Inconsistent extends Error {}

const blockHex = (block: bigint) => `0x${block.toString(16)}`;
const reason = (error: unknown) =>
  error instanceof RpcFault || error instanceof DecodeError ? error.message : 'The reply could not be used.';
const lastOf = <T>(read: Read<T> | null | undefined): Dated<T> | undefined =>
  !read ? undefined : read.status === 'ok' ? { value: read.value, block: read.block } : read.last;

function parseQuantity(value: string, what: string): bigint {
  if (!/^0x(0|[1-9a-fA-F][0-9a-fA-F]{0,15})$/.test(value)) {
    throw new RpcFault('malformed', `The RPC sent a malformed ${what}.`);
  }
  return BigInt(value);
}

export interface EngineOptions extends RpcOptions {
  artTimeoutMs?: number;
  restartDelayMs?: number;
  now?: () => number;
}

/**
 * All chain reading. The interface subscribes to `getState()` and never sees a request.
 *
 * One refresh = one generation = one block B. Starting another aborts everything in flight, and
 * `apply` drops any reply whose generation, address or block is no longer the current one.
 */
export class Engine {
  private state: EngineState = EMPTY;
  private listeners = new Set<() => void>();
  private client: RpcClient | null = null;
  private generation = 0;
  private block: bigint | null = null;
  private refreshAbort = new AbortController();
  private detailAbort = new AbortController();
  private artAborts = new Map<number, AbortController>();
  private wanted = new Map<number, { cards: number; detail: number }>();
  private artCache = new Map<string, string>();
  /** Pieces already tried in this generation: a failure waits for Retry, not for a re-render. */
  private attempted = new Set<number>();
  private artLimiter = new Limiter(2);
  private readLimiter = new Limiter(3);
  private restarts = 0;
  private lastRestart = 0;
  private lowerSupply: { block: bigint; supply: number } | null = null;

  constructor(private readonly options: EngineOptions = {}) {}

  getState = (): EngineState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Null means "not configured": everything stops and nothing is requested. */
  configure(deployment: Deployment | null): void {
    this.cancelAll();
    this.client = deployment ? new RpcClient(deployment.rpcUrl, this.options) : null;
    this.lowerSupply = null;
    this.restarts = 0;
    const id = this.state.detail?.id;
    this.set({ ...EMPTY, deployment, detail: id ? emptyDetail(id) : null });
    if (deployment) void this.run(null);
  }

  /** Read everything again at a new block. */
  refresh(): void {
    if (!this.client) return;
    this.restarts = 0;
    void this.run(null);
  }

  /** Repeat a failed check at the block it was already pinned to. */
  retry(): void {
    if (!this.client) return;
    void this.run(this.state.fault?.block ?? null);
  }

  dispose(): void {
    this.cancelAll();
    this.listeners.clear();
  }

  // ---- State -------------------------------------------------------------------------------

  private set(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private isCurrent(token: Token): boolean {
    return (
      token.generation === this.generation &&
      token.address === this.state.deployment?.address &&
      token.block === this.block
    );
  }

  private apply(token: Token, patch: (state: EngineState) => Partial<EngineState>): boolean {
    if (!this.isCurrent(token)) return false;
    this.set(patch(this.state));
    return true;
  }

  private cancelAll() {
    this.generation++;
    this.block = null;
    const stopped = new DOMException('Superseded', 'AbortError');
    this.refreshAbort.abort(stopped);
    this.detailAbort.abort(stopped);
    for (const abort of this.artAborts.values()) abort.abort(stopped);
    this.artAborts.clear();
    this.attempted.clear();
    this.refreshAbort = new AbortController();
    this.detailAbort = new AbortController();
    this.settle();
  }

  /** Aborted reads fall back to the last value they had, which still carries its own block. */
  private settle() {
    const art = new Map<number, ArtView>();
    for (const [id, view] of this.state.art) {
      if (view.phase === 'loading') continue;
      art.set(id, view.metadata ? { ...view, metadata: settled(view.metadata) } : view);
    }
    const { detail } = this.state;
    this.state = {
      ...this.state,
      art,
      detail: detail && {
        id: detail.id,
        owner: settled(detail.owner),
        broker: settled(detail.broker),
        listing: settled(detail.listing),
      },
    };
  }

  // ---- The check: chain, block, code, identity, supply ---------------------------------------

  private async run(pinned: bigint | null, delayMs = 0, note = ''): Promise<void> {
    this.cancelAll();
    const client = this.client!;
    const { address } = this.state.deployment!;
    const { signal } = this.refreshAbort;
    const token: Token = { generation: this.generation, address, block: null };
    const step = (text: string) => this.apply(token, () => ({ step: note ? `${note} ${text}` : text }));
    this.set({ phase: 'checking', fault: null, step: note || 'Checking the network' });

    try {
      if (delayMs) await (this.options.sleep ?? abortableSleep)(delayMs, signal);
      step('Checking the network');
      const chainId = parseQuantity(await client.request('eth_chainId', [], { signal }), 'chain ID');
      if (chainId !== BigInt(SEPOLIA_CHAIN_ID)) {
        throw new Stop(
          {
            code: 'wrong-chain',
            title: 'This RPC is not Sepolia (11155111)',
            message: `It reports chain ${chainId}. Set rpcUrl in config.json to a Sepolia endpoint.`,
          },
          false,
        );
      }

      step('Choosing a block');
      const block = pinned ?? parseQuantity(await client.request('eth_blockNumber', [], { signal }), 'block number');
      if (!this.isCurrent(token)) return;
      this.block = token.block = block;
      const previous = this.state.snapshot;
      if (previous && block < previous.block) {
        throw new Stop(
          {
            code: 'behind',
            title: 'The RPC is behind',
            message: `It offered block ${block}, older than block ${previous.block} already shown. Refresh in a moment.`,
          },
          true,
        );
      }

      step(`Checking the contract at block ${block}`);
      await this.checkIdentity(client, address, block, signal);

      step(`Reading the supply at block ${block}`);
      const supply = await this.readSupply(client, address, block, signal);
      if (previous && supply < previous.supply) {
        // Pieces cannot be burned, so a lower supply is a lagging node or a reorganisation.
        // It is accepted only when a later block repeats it.
        const seen = this.lowerSupply;
        if (!seen || block <= seen.block || supply < seen.supply) {
          this.lowerSupply = seen && block <= seen.block ? seen : { block, supply };
          throw new Stop(
            {
              code: 'behind',
              title: 'The minted count went down',
              message: `Block ${block} reports ${supply}, fewer than the ${previous.supply} read earlier. Refresh to confirm at a newer block.`,
            },
            true,
          );
        }
      }
      this.lowerSupply = null;
      this.commit(token, { address, block, supply });
    } catch (error) {
      if (signal.aborted || !this.isCurrent(token)) return;
      if (error instanceof RpcFault && error.kind === 'block-unavailable') {
        return this.restart(token, 'block-unavailable', error.message);
      }
      const stop =
        error instanceof Stop
          ? error
          : new Stop({ code: 'unreachable', title: 'Could not read Sepolia state', message: reason(error) }, true);
      if (!stop.keepSnapshot) this.artCache.clear();
      this.apply(token, (state) => ({
        phase: 'error',
        step: '',
        fault: stop.fault,
        ...(stop.keepSnapshot
          ? {}
          : { snapshot: null, art: new Map(), detail: state.detail && emptyDetail(state.detail.id) }),
      }));
    }
  }

  private async checkIdentity(client: RpcClient, address: Address, block: bigint, signal: AbortSignal) {
    const at = blockHex(block);
    const unknown = (error: unknown): never => {
      signal.throwIfAborted();
      if (error instanceof RpcFault && error.kind === 'block-unavailable') throw error;
      throw new Stop(
        { code: 'identity-unknown', title: 'Contract identity unknown', message: reason(error), block },
        true,
      );
    };

    const code = await client.request('eth_getCode', [address, at], { signal }).catch(unknown);
    if (code === '0x') {
      throw new Stop(
        {
          code: 'no-code',
          title: 'No contract at the configured address on Sepolia',
          message: `The address has no code at block ${block}. Check contractAddress in config.json.`,
        },
        false,
      );
    }
    if (!/^0x([0-9a-fA-F]{2})+$/.test(code.slice(0, 4096)) || code.length % 2 !== 0) {
      unknown(new DecodeError('The contract code reply is malformed.'));
    }

    const read = <T>(data: string, decode: (hex: string) => T) =>
      this.readLimiter.run(async () => decode(await client.request('eth_call', [{ to: address, data }, at], { signal })), signal);
    const results = await Promise.all([
      read(SELECTORS['name()'], decodeString),
      read(SELECTORS['symbol()'], decodeString),
      read(SELECTORS['MAX_SUPPLY()'], decodeUint),
      read(SELECTORS['PRICE()'], decodeUint),
      read(callInterface(ERC721_INTERFACE), decodeBool),
      read(callInterface(ERC721_METADATA_INTERFACE), decodeBool),
    ]).catch(unknown);

    const [name, symbol, maxSupply, price, erc721, erc721Metadata] = results;
    const wrong = [
      name !== COLLECTION_NAME && 'name',
      symbol !== COLLECTION_SYMBOL && 'symbol',
      maxSupply !== BigInt(PIECE_COUNT) && 'maximum supply',
      price !== MINT_PRICE && 'price',
      !erc721 && 'ERC-721 support',
      !erc721Metadata && 'ERC-721 metadata support',
    ].filter(Boolean);
    if (wrong.length > 0) {
      throw new Stop(
        {
          code: 'wrong-identity',
          title: 'This address is not the WWD2 edition',
          message: `These do not match: ${wrong.join(', ')}. Check contractAddress in config.json.`,
        },
        false,
      );
    }
  }

  private async readSupply(client: RpcClient, address: Address, block: bigint, signal: AbortSignal): Promise<number> {
    try {
      const params = [{ to: address, data: SELECTORS['totalSupply()'] }, blockHex(block)];
      const supply = decodeUint(await client.request('eth_call', params, { signal }));
      if (supply > BigInt(PIECE_COUNT)) throw new DecodeError(`The reply is above ${PIECE_COUNT}.`);
      return Number(supply);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof RpcFault && error.kind === 'block-unavailable') throw error;
      throw new Stop({ code: 'supply-unknown', title: 'Mint status unknown', message: reason(error), block }, true);
    }
  }

  private commit(token: Token, snapshot: Snapshot) {
    const applied = this.apply(token, (state) => ({
      phase: 'ready',
      step: '',
      fault: null,
      snapshot,
      art: new Map([...state.art].filter(([id]) => this.wanted.has(id))),
    }));
    if (!applied) return;
    for (const id of this.wanted.keys()) this.ensureArt(id);
    if (this.state.detail) this.loadDetail(this.state.detail.id);
  }

  /** Nothing pinned to B can be trusted or served any more: start over at a new block. */
  private restart(token: Token, cause: 'block-unavailable' | 'inconsistent', message: string) {
    if (!this.isCurrent(token)) return;
    const now = (this.options.now ?? Date.now)();
    if (now - this.lastRestart > RESTART_BUDGET_RESET_MS) this.restarts = 0;
    if (cause === 'inconsistent') {
      this.set({ snapshot: null, art: new Map(), detail: this.state.detail && emptyDetail(this.state.detail.id) });
    }
    if (this.restarts < MAX_AUTO_RESTARTS) {
      this.restarts++;
      this.lastRestart = now;
      const note =
        cause === 'inconsistent' ? 'The reads disagreed, starting again.' : 'The block is no longer served, starting again.';
      void this.run(null, (this.options.restartDelayMs ?? 1500) * this.restarts, note);
      return;
    }
    this.cancelAll();
    this.set({
      phase: 'error',
      step: '',
      fault:
        cause === 'inconsistent'
          ? {
              code: 'inconsistent',
              title: 'The reads disagree',
              message: 'The contract denies a piece that its own supply says is minted. Refresh to read everything again.',
            }
          : { code: 'block-unavailable', title: 'Could not read Sepolia state', message },
    });
  }

  /** Sorts a failed pinned read: restart everything, or leave the failure to the caller. */
  private escalate(token: Token, id: number, error: unknown): boolean {
    if (error instanceof Inconsistent || isNonexistent(error, id)) {
      this.restart(token, 'inconsistent', '');
      return true;
    }
    if (error instanceof RpcFault && error.kind === 'block-unavailable') {
      this.restart(token, 'block-unavailable', error.message);
      return true;
    }
    return false;
  }

  // ---- Art: at most two expensive calls at once, only for pieces someone is looking at --------

  /** Returns a release function. When nothing wants a piece any more its request is aborted. */
  requestArt(id: number, use: 'cards' | 'detail' = 'cards'): () => void {
    if (!isPieceId(id)) return () => undefined;
    const entry = this.wanted.get(id) ?? { cards: 0, detail: 0 };
    entry[use]++;
    this.wanted.set(id, entry);
    this.ensureArt(id);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry[use]--;
      if (entry.cards + entry.detail > 0) return;
      this.wanted.delete(id);
      const abort = this.artAborts.get(id);
      if (!abort) return;
      abort.abort(new DOMException('No longer visible', 'AbortError'));
      this.artAborts.delete(id);
      this.attempted.delete(id);
      const art = new Map(this.state.art);
      art.delete(id);
      this.set({ art });
    };
  }

  retryArt(id: number): void {
    if (this.artAborts.has(id)) return;
    this.attempted.delete(id);
    this.ensureArt(id);
  }

  private cacheKey = (address: Address, id: number) => `${SEPOLIA_CHAIN_ID}:${address}:${id}`;

  private ensureArt(id: number) {
    const { snapshot, phase } = this.state;
    if (phase !== 'ready' || !snapshot || this.artAborts.has(id) || this.attempted.has(id)) return;
    const minted = mintStatus(snapshot, id) === 'minted';
    const view = this.state.art.get(id);
    const src = this.artCache.get(this.cacheKey(snapshot.address, id));
    const known = view?.metadata?.status === 'ok' ? view.metadata : null;
    // Artwork never changes. Metadata is read again at each new block only where it is displayed.
    const enough = src && (!minted || (known && (known.block === snapshot.block || !this.wanted.get(id)?.detail)));
    if (enough) {
      this.setArt(id, { phase: 'ready', src, metadata: minted ? known : null });
      return;
    }
    this.attempted.add(id);
    void this.loadArt(id, minted, src);
  }

  private setArt(id: number, view: ArtView) {
    this.set({ art: new Map(this.state.art).set(id, view) });
  }

  private async loadArt(id: number, minted: boolean, cached: string | undefined) {
    const client = this.client!;
    const { address, block } = this.state.snapshot!;
    const token: Token = { generation: this.generation, address, block };
    const abort = new AbortController();
    this.artAborts.set(id, abort);
    const { signal } = abort;
    const last = lastOf(this.state.art.get(id)?.metadata);
    const priority = this.wanted.get(id)?.detail ? 1 : 0;
    const call = (data: string, gas: string) =>
      client.request('eth_call', [{ to: address, data, gas }, blockHex(block)], {
        signal,
        timeoutMs: this.options.artTimeoutMs ?? 45_000,
        attempts: Math.min(this.options.attempts ?? 2, 2),
      });
    const show = (view: ArtView) => {
      if (!signal.aborted && this.isCurrent(token)) this.setArt(id, view);
    };

    show({
      phase: cached ? 'ready' : 'loading',
      ...(cached ? { src: cached } : {}),
      metadata: minted ? { status: 'loading', last } : null,
    });
    try {
      await this.artLimiter.run(async () => {
        let metadata: Read<TokenMetadata> | null = null;
        let src = cached;
        if (minted) {
          try {
            const decoded = decodeTokenUri(decodeString(await call(callPiece('tokenURI(uint256)', id), TOKEN_URI_GAS)), id);
            src = decoded.src;
            metadata = { status: 'ok', value: decoded.metadata, block };
          } catch (error) {
            signal.throwIfAborted();
            if (isNonexistent(error, id)) throw new Inconsistent();
            if (error instanceof RpcFault && error.kind === 'block-unavailable') throw error;
            metadata = { status: 'error', message: reason(error), last };
          }
        }
        if (!src) {
          show({ phase: 'loading', metadata });
          try {
            src = svgToDataUrl(decodeString(await call(callPiece('svg(uint256)', id), SVG_GAS)));
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof RpcFault && error.kind === 'block-unavailable') throw error;
            show({ phase: 'failed', message: reason(error), metadata });
            return;
          }
        }
        if (this.isCurrent(token)) this.artCache.set(this.cacheKey(address, id), src);
        show({ phase: 'ready', src, metadata });
      }, signal, priority);
    } catch (error) {
      if (signal.aborted) return;
      if (!this.escalate(token, id, error)) show({ phase: 'failed', message: reason(error), metadata: null });
    } finally {
      if (this.artAborts.get(id) === abort) this.artAborts.delete(id);
    }
  }

  // ---- Detail: owner, original broker and listing, each on its own ----------------------------

  openDetail(id: number): void {
    if (!isPieceId(id) || this.state.detail?.id === id) return;
    this.detailAbort.abort(new DOMException('Superseded', 'AbortError'));
    this.detailAbort = new AbortController();
    this.set({ detail: emptyDetail(id) });
    if (this.state.phase === 'ready') this.loadDetail(id);
  }

  closeDetail(): void {
    this.detailAbort.abort(new DOMException('Superseded', 'AbortError'));
    this.detailAbort = new AbortController();
    if (this.state.detail) this.set({ detail: null });
  }

  retryDetail(field: DetailField): void {
    const { detail, phase } = this.state;
    if (detail && phase === 'ready' && detail[field].status === 'error') this.loadField(detail.id, field);
  }

  private loadDetail(id: number) {
    if (mintStatus(this.state.snapshot, id) !== 'minted') {
      // Unminted pieces answer these getters with zeros. They are never asked.
      this.set({ detail: emptyDetail(id) });
      return;
    }
    for (const field of ['owner', 'broker', 'listing'] as const) this.loadField(id, field);
  }

  private loadField(id: number, field: DetailField) {
    if (field === 'owner') void this.readField(id, field, callPiece('ownerOf(uint256)', id), decodeOwner);
    else if (field === 'broker') void this.readField(id, field, callPiece('originalBroker(uint256)', id), decodeAddress);
    else void this.readField(id, field, callPiece('listings(uint256)', id), decodeListing);
  }

  private async readField<T>(id: number, field: DetailField, data: string, decode: (hex: string) => T) {
    const client = this.client!;
    const { address, block } = this.state.snapshot!;
    const token: Token = { generation: this.generation, address, block };
    const { signal } = this.detailAbort;
    const last = lastOf(this.state.detail?.[field] as Read<T> | undefined);
    const show = (read: Read<T>) => {
      if (signal.aborted) return;
      this.apply(token, ({ detail }) => (detail?.id === id ? { detail: { ...detail, [field]: read } } : {}));
    };
    show({ status: 'loading', last });
    try {
      const hex = await this.readLimiter.run(
        () => client.request('eth_call', [{ to: address, data }, blockHex(block)], { signal }),
        signal,
        1,
      );
      show({ status: 'ok', value: decode(hex), block });
    } catch (error) {
      if (signal.aborted) return;
      if (!this.escalate(token, id, error)) show({ status: 'error', message: reason(error), last });
    }
  }
}

function isNonexistent(error: unknown, id: number): boolean {
  return error instanceof RpcFault && error.extra.data === NONEXISTENT_TOKEN + uintWord(id);
}

const settled = <T>(read: Read<T>): Read<T> =>
  read.status === 'loading' && read.last ? { status: 'ok', ...read.last } : read;

const emptyDetail = (id: number): Detail => ({
  id,
  owner: { status: 'loading' },
  broker: { status: 'loading' },
  listing: { status: 'loading' },
});
