/**
 * TEST ONLY. Invented JSON-RPC replies for the offline tests. Nothing under src/ or public/
 * imports this file, and test/unit/export.test.ts checks that none of it reaches dist/.
 */
import { SELECTORS } from '../../src/chain/abi.ts';
import { COLLECTION_NAME, MINT_PRICE } from '../../src/chain/engine.ts';

export const MOCK_CONTRACT = '0x1111111111111111111111111111111111111111';
export const MOCK_OWNER = '0x2222222222222222222222222222222222222222';
export const MOCK_SELLER = '0x3333333333333333333333333333333333333333';
export const MOCK_BROKER = '0x4444444444444444444444444444444444444444';
export const MOCK_RPC_URL = 'https://rpc.mock.test/';

const word = (value: bigint | number) => BigInt(value).toString(16).padStart(64, '0');
const addressWord = (address: string) => address.slice(2).toLowerCase().padStart(64, '0');

export const encodeUint = (value: bigint | number) => `0x${word(value)}`;
export const encodeAddress = (address: string) => `0x${addressWord(address)}`;
export const encodeListing = (seller: string, price: bigint) => `0x${addressWord(seller)}${word(price)}`;
export function encodeBytes(bytes: Uint8Array): string {
  const hex = Buffer.from(bytes).toString('hex');
  return `0x${word(32)}${word(bytes.length)}${hex.padEnd(Math.ceil(hex.length / 64) * 64, '0')}`;
}
export const encodeString = (text: string) => encodeBytes(new TextEncoder().encode(text));

/** A plain test card, deliberately unlike the edition's art, padded to the size of a real plate. */
export function mockSvg(id: number, bytes = 46_700): string {
  const head =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1250" width="1000" height="1250" role="img" aria-label="Test card ${id}">` +
    `<title>Test card ${id}</title><defs><linearGradient id="t"><stop offset="0" stop-color="#ddd"/><stop offset="1" stop-color="#999"/></linearGradient></defs>` +
    `<path d="M0 0H1000V1250H0Z" fill="url(#t)"/>` +
    `<text x="500" y="600" text-anchor="middle" font-size="90">TEST ${id}</text>`;
  const tail = '</svg>';
  const unit = '<path d="M10 10L20 20" stroke="#888" stroke-width="1"/>';
  const count = Math.max(0, Math.floor((bytes - head.length - tail.length) / unit.length));
  return head + unit.repeat(count) + tail;
}

const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

export function mockMetadata(id: number, image = `data:image/svg+xml;base64,${base64(mockSvg(id))}`) {
  return {
    name: `${COLLECTION_NAME} #${id}`,
    description: `Test metadata for piece ${id}.`,
    attributes: [
      { trait_type: 'Meridian', value: id },
      { trait_type: 'Original Broker', value: MOCK_BROKER },
    ],
    image,
  };
}

export const tokenUri = (json: unknown) =>
  `data:application/json;base64,${base64(typeof json === 'string' ? json : JSON.stringify(json))}`;

export interface MockCall {
  method: string;
  params: any[];
  /** The read function, for eth_call. */
  fn?: string;
  id?: number;
  block?: string;
  gas?: string;
}

export type MockReply =
  | { result: unknown }
  | { error: { code: number; message: string; data?: unknown } }
  | { status: number; body?: string; headers?: Record<string, string> }
  | { hang: true }
  | { drop: true };

export const ok = (result: unknown): MockReply => ({ result });
export const rpcError = (message: string, code = -32000, data?: unknown): MockReply => ({ error: { code, message, data } });
export const nonexistent = (id: number) => rpcError('execution reverted', 3, `0x2f4163e7${word(id)}`);
export const outOfGas = () => rpcError('out of gas');

export type Override = (call: MockCall, times: number) => MockReply | undefined | Promise<MockReply | undefined>;

/** Answers like a healthy WWD2 deployment unless an override answers first. */
export class MockRpc {
  calls: MockCall[] = [];
  supply = 100;
  block = 5000;
  override: Override;
  private counts = new Map<string, number>();

  constructor(override: Override = () => undefined) {
    this.override = override;
  }

  count(fn: string) {
    return this.calls.filter((call) => (call.fn ?? call.method) === fn).length;
  }

  async reply(method: string, params: any[]): Promise<MockReply> {
    const call: MockCall = { method, params };
    if (method === 'eth_call') {
      const [signature] = Object.entries(SELECTORS).find(([, selector]) => params[0].data.startsWith(selector)) ?? [];
      call.fn = signature?.replace(/\(.*/, '') ?? 'unknown';
      if (/^(svg|tokenURI|ownerOf|originalBroker|listings)$/.test(call.fn)) {
        call.id = Number(BigInt(`0x${params[0].data.slice(10)}`));
      }
      call.gas = params[0].gas;
      call.block = params[1];
    }
    if (method === 'eth_getCode') call.block = params[1];
    this.calls.push(call);
    const key = `${call.fn ?? method}:${call.id ?? ''}`;
    const times = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, times);
    return (await this.override(call, times)) ?? this.healthy(call);
  }

  private healthy({ method, fn, id }: MockCall): MockReply {
    if (method === 'eth_chainId') return ok('0xaa36a7');
    if (method === 'eth_blockNumber') return ok(`0x${this.block.toString(16)}`);
    if (method === 'eth_getCode') return ok('0x6080604052');
    const minted = id !== undefined && id >= 1 && id <= this.supply;
    switch (fn) {
      case 'name':
        return ok(encodeString(COLLECTION_NAME));
      case 'symbol':
        return ok(encodeString('WWD2'));
      case 'MAX_SUPPLY':
        return ok(encodeUint(360));
      case 'PRICE':
        return ok(encodeUint(MINT_PRICE));
      case 'supportsInterface':
        return ok(encodeUint(1));
      case 'totalSupply':
        return ok(encodeUint(this.supply));
      case 'svg':
        return ok(encodeString(mockSvg(id!)));
      case 'tokenURI':
        return minted ? ok(encodeString(tokenUri(mockMetadata(id!)))) : nonexistent(id!);
      case 'ownerOf':
        return minted ? ok(encodeAddress(MOCK_OWNER)) : nonexistent(id!);
      case 'originalBroker':
        return ok(encodeAddress(minted ? MOCK_BROKER : `0x${'0'.repeat(40)}`));
      case 'listings':
        return ok(encodeListing(`0x${'0'.repeat(40)}`, 0n));
      default:
        return rpcError('execution reverted', 3);
    }
  }

  /** A fetch that never touches the network. */
  fetch: typeof fetch = async (_input, init) => {
    const signal = init!.signal!;
    const { id, method, params } = JSON.parse(String(init!.body));
    const aborted = new Promise<never>((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    aborted.catch(() => undefined);
    const reply = await Promise.race([this.reply(method, params), aborted]);
    if ('hang' in reply) return aborted;
    if ('drop' in reply) throw new TypeError('Failed to fetch');
    if ('status' in reply) {
      return new Response(reply.body ?? '', { status: reply.status, headers: reply.headers ?? {} });
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, ...reply }));
  };
}
