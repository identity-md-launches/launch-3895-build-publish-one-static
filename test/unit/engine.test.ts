import { afterEach, describe, expect, it } from 'vitest';
import type { Address } from '../../src/chain/address.ts';
import { SEPOLIA_CHAIN_ID, type Deployment } from '../../src/chain/config.ts';
import { Engine, mintStatus, type EngineOptions, type EngineState } from '../../src/chain/engine.ts';
import {
  encodeAddress,
  encodeListing,
  encodeString,
  encodeUint,
  MOCK_BROKER,
  MOCK_CONTRACT,
  MOCK_OWNER,
  MOCK_RPC_URL,
  MOCK_SELLER,
  mockMetadata,
  MockRpc,
  mockSvg,
  nonexistent,
  ok,
  outOfGas,
  rpcError,
  tokenUri,
  type Override,
} from '../support/mock-rpc.ts';

const deployment: Deployment = {
  chainId: SEPOLIA_CHAIN_ID,
  address: MOCK_CONTRACT as Address,
  rpcUrl: MOCK_RPC_URL,
};

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((engine) => engine.dispose()));

function setup(override?: Override, options: EngineOptions = {}) {
  const rpc = new MockRpc(override);
  const engine = new Engine({ fetch: rpc.fetch, backoffMs: 1, restartDelayMs: 1, timeoutMs: 60, artTimeoutMs: 60, ...options });
  engines.push(engine);
  return { rpc, engine };
}

async function until(engine: Engine, done: (state: EngineState) => unknown): Promise<EngineState> {
  const deadline = Date.now() + 4000;
  while (!done(engine.getState())) {
    if (Date.now() > deadline) throw new Error(`Timed out in ${JSON.stringify({ ...engine.getState(), art: null }, (_, v) => (typeof v === 'bigint' ? `${v}` : v))}`);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  return engine.getState();
}

const settled = (state: EngineState) => state.phase === 'ready' || state.phase === 'error';
const start = (engine: Engine) => {
  engine.configure(deployment);
  return until(engine, settled);
};
const artDone = (id: number) => (state: EngineState) => {
  const view = state.art.get(id);
  return view && view.phase !== 'loading' && view.metadata?.status !== 'loading';
};
const detailDone = ({ detail }: EngineState) =>
  detail && [detail.owner, detail.broker, detail.listing].every((read) => read.status !== 'loading');

describe('configuration', () => {
  it('requests nothing without a deployment', async () => {
    const { rpc, engine } = setup();
    engine.configure(null);
    engine.requestArt(1);
    engine.openDetail(1);
    engine.refresh();
    engine.retry();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rpc.calls).toHaveLength(0);
    expect(engine.getState().phase).toBe('idle');
    expect(mintStatus(engine.getState().snapshot, 1)).toBe('unknown');
  });
});

describe('the check', () => {
  it('reads chain, block, code, identity and supply in order, all at one explicit block', async () => {
    const { rpc, engine } = setup();
    const state = await start(engine);
    expect(state.snapshot).toEqual({ address: MOCK_CONTRACT, block: 5000n, supply: 100 });
    expect(rpc.calls.slice(0, 3).map((call) => call.method)).toEqual(['eth_chainId', 'eth_blockNumber', 'eth_getCode']);
    expect(rpc.calls.at(-1)!.fn).toBe('totalSupply');
    expect(rpc.count('eth_blockNumber')).toBe(1);
    expect(rpc.count('supportsInterface')).toBe(2);
    for (const call of rpc.calls.slice(2)) expect(call.block).toBe('0x1388');
    expect(rpc.count('tokenURI') + rpc.count('svg')).toBe(0);
  });

  it.each([
    ['wrong-chain', 'eth_chainId', () => ok('0x1')],
    ['unreachable', 'eth_chainId', () => ok('11155111')],
    ['unreachable', 'eth_chainId', () => ({ drop: true })],
    ['no-code', 'eth_getCode', () => ok('0x')],
    ['identity-unknown', 'eth_getCode', () => rpcError('internal error')],
    ['wrong-identity', 'name', () => ok(encodeString('What World'))],
    ['wrong-identity', 'symbol', () => ok(encodeString('WWD1'))],
    ['wrong-identity', 'MAX_SUPPLY', () => ok(encodeUint(361))],
    ['wrong-identity', 'PRICE', () => ok(encodeUint(120000000000000001n))],
    ['wrong-identity', 'supportsInterface', () => ok(encodeUint(0))],
    ['identity-unknown', 'name', () => ok('0x')],
    ['identity-unknown', 'supportsInterface', () => ok(encodeUint(2))],
    ['identity-unknown', 'PRICE', () => rpcError('execution reverted', 3)],
    ['supply-unknown', 'totalSupply', () => ok('0x')],
    ['supply-unknown', 'totalSupply', () => ok(encodeUint(361))],
    ['supply-unknown', 'totalSupply', () => ok(encodeUint(2n ** 256n - 1n))],
    ['supply-unknown', 'totalSupply', () => ok('0x64')],
    ['supply-unknown', 'totalSupply', () => ok(null)],
    ['supply-unknown', 'totalSupply', () => rpcError('execution reverted', 3)],
    ['supply-unknown', 'totalSupply', () => ({ hang: true })],
  ] as [string, string, () => any][])('stops with %s when %s misbehaves', async (code, fn, reply) => {
    const { rpc, engine } = setup((call) => ((call.fn ?? call.method) === fn ? reply() : undefined));
    engine.requestArt(1);
    engine.openDetail(1);
    const state = await start(engine);
    expect(state.phase).toBe('error');
    expect(state.fault!.code).toBe(code);
    expect(state.snapshot).toBeNull();
    expect(mintStatus(state.snapshot, 1)).toBe('unknown');
    for (const read of ['tokenURI', 'svg', 'ownerOf', 'originalBroker', 'listings']) expect(rpc.count(read)).toBe(0);
    if (code === 'wrong-chain') expect(rpc.calls).toHaveLength(1);
  });

  it('accepts supply 0 and 360', async () => {
    for (const supply of [0, 360]) {
      const { rpc, engine } = setup();
      rpc.supply = supply;
      const { snapshot } = await start(engine);
      expect(snapshot!.supply).toBe(supply);
      expect(mintStatus(snapshot, 1)).toBe(supply ? 'minted' : 'unminted');
      expect(mintStatus(snapshot, 360)).toBe(supply ? 'minted' : 'unminted');
      expect(mintStatus(snapshot, 0)).toBe('unknown');
      expect(mintStatus(snapshot, 361)).toBe('unknown');
    }
  });

  it('retries a failed supply read at the same block even after the chain moved on', async () => {
    let broken = true;
    const { rpc, engine } = setup((call) => (broken && call.fn === 'totalSupply' ? ok('0x') : undefined));
    const failed = await start(engine);
    expect(failed.fault!.block).toBe(5000n);
    broken = false;
    rpc.block = 5010;
    engine.retry();
    const state = await until(engine, ({ phase }) => phase === 'ready');
    expect(state.snapshot!.block).toBe(5000n);
    expect(rpc.count('eth_blockNumber')).toBe(1);
  });

  it('restarts everything at a new block when B cannot be served', async () => {
    const { rpc, engine } = setup((call) =>
      call.block === '0x1388' && call.fn === 'totalSupply' ? rpcError('header not found') : undefined,
    );
    rpc.override = ((inner) => (call, times) => {
      if (call.method === 'eth_blockNumber' && times === 2) rpc.block = 5001;
      return inner(call, times);
    })(rpc.override);
    const state = await start(engine);
    expect(state.snapshot!.block).toBe(5001n);
    expect(rpc.count('eth_chainId')).toBe(2);
    expect(rpc.count('name')).toBe(2);
    // Every attempt before the restart stayed on B.
    expect(rpc.calls.filter((call) => call.fn === 'totalSupply').map((call) => call.block)).toEqual([
      '0x1388', '0x1388', '0x1388', '0x1389',
    ]);
  });

  it('gives up after a bounded number of restarts', async () => {
    const { rpc, engine } = setup((call) => (call.method === 'eth_getCode' ? rpcError('missing trie node') : undefined));
    const state = await start(engine);
    expect(state.fault!.code).toBe('block-unavailable');
    expect(rpc.count('eth_blockNumber')).toBe(3);
  });
});

describe('stale and out-of-order data', () => {
  it('keeps the earlier snapshot with its own block when a refresh fails', async () => {
    let broken = false;
    const { rpc, engine } = setup((call) => (broken && call.fn === 'totalSupply' ? rpcError('busy') : undefined));
    engine.openDetail(5);
    await start(engine);
    await until(engine, detailDone);
    broken = true;
    rpc.block = 5010;
    engine.refresh();
    const state = await until(engine, ({ phase }) => phase === 'error');
    expect(state.snapshot).toMatchObject({ block: 5000n, supply: 100 });
    expect(state.fault!.block).toBe(5010n);
    expect(state.detail!.owner).toMatchObject({ status: 'ok', block: 5000n });
  });

  it('drops earlier data when the contract turns out to be wrong', async () => {
    let wrong = false;
    const { engine } = setup((call) => (wrong && call.fn === 'symbol' ? ok(encodeString('NOPE')) : undefined));
    engine.requestArt(1);
    await start(engine);
    await until(engine, artDone(1));
    wrong = true;
    engine.refresh();
    const state = await until(engine, ({ phase }) => phase === 'error');
    expect(state.snapshot).toBeNull();
    expect(state.art.size).toBe(0);
  });

  it('never lets a late reply from a superseded refresh replace newer state', async () => {
    let release: (() => void) | undefined;
    const { rpc, engine } = setup((call, times) =>
      call.fn === 'totalSupply' && times === 1
        ? new Promise((resolve) => (release = () => resolve(ok(encodeUint(1)))))
        : undefined,
    );
    // This fetch ignores abort, so the old reply really does arrive late.
    const deaf = new Engine({ fetch: (url, init) => rpc.fetch(url, { ...init, signal: new AbortController().signal }) });
    engines.push(deaf);
    engine.dispose();
    deaf.configure(deployment);
    await until(deaf, () => release);
    rpc.block = 5001;
    rpc.supply = 101;
    deaf.refresh();
    await until(deaf, ({ phase }) => phase === 'ready');
    release!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deaf.getState().snapshot).toMatchObject({ block: 5001n, supply: 101 });
  });

  it('ignores replies for a piece that is no longer open, and for another address', async () => {
    let release: (() => void) | undefined;
    const { rpc, engine } = setup((call) =>
      call.fn === 'ownerOf' && call.id === 5
        ? new Promise((resolve) => (release = () => resolve(ok(encodeAddress(MOCK_SELLER)))))
        : undefined,
    );
    const deaf = new Engine({ fetch: (url, init) => rpc.fetch(url, { ...init, signal: new AbortController().signal }) });
    engines.push(deaf);
    engine.dispose();
    await start(deaf);
    deaf.openDetail(5);
    await until(deaf, () => release);
    deaf.openDetail(6);
    await until(deaf, detailDone);
    release!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deaf.getState().detail).toMatchObject({ id: 6, owner: { status: 'ok', value: MOCK_OWNER } });

    deaf.openDetail(5);
    await until(deaf, ({ detail }) => detail?.id === 5);
    deaf.configure({ ...deployment, address: MOCK_SELLER as Address });
    release!();
    const state = await until(deaf, ({ phase }) => phase === 'ready');
    expect(state.snapshot!.address).toBe(MOCK_SELLER);
    expect(state.detail!.owner.status).toBe('loading');
  });

  it('refuses an older block, and a lower supply until a newer block confirms it', async () => {
    const { rpc, engine } = setup();
    await start(engine);
    rpc.block = 4999;
    engine.refresh();
    let state = await until(engine, ({ phase }) => phase === 'error');
    expect(state.fault!.code).toBe('behind');
    expect(state.snapshot!.block).toBe(5000n);

    rpc.block = 5002;
    rpc.supply = 99;
    engine.refresh();
    state = await until(engine, ({ fault }) => fault?.message.includes('99'));
    expect(state.snapshot!.supply).toBe(100);
    engine.refresh();
    state = await until(engine, ({ phase }) => phase === 'error');
    expect(state.snapshot!.supply).toBe(100);
    rpc.block = 5003;
    engine.refresh();
    state = await until(engine, ({ phase }) => phase === 'ready');
    expect(state.snapshot).toMatchObject({ block: 5003n, supply: 99 });
  });

  it('labels the previous owner with its own block while and after a re-read fails', async () => {
    let broken = false;
    const { rpc, engine } = setup((call) => (broken && call.fn === 'ownerOf' ? rpcError('execution reverted', 3) : undefined));
    engine.openDetail(5);
    await start(engine);
    await until(engine, detailDone);
    broken = true;
    rpc.block = 5010;
    engine.refresh();
    const state = await until(engine, ({ detail }) => detail?.owner.status === 'error');
    expect(state.detail!.owner).toMatchObject({ last: { value: MOCK_OWNER, block: 5000n } });
    expect(state.snapshot!.block).toBe(5010n);
  });
});

describe('art and metadata', () => {
  it('reads tokenURI with 30M gas for a minted piece and uses its image', async () => {
    const { rpc, engine } = setup();
    engine.requestArt(61);
    await start(engine);
    const state = await until(engine, artDone(61));
    const view = state.art.get(61)!;
    expect(view).toMatchObject({ phase: 'ready', metadata: { status: 'ok', block: 5000n } });
    expect(atob(view.src!.split(',')[1]!)).toBe(mockSvg(61));
    expect(rpc.calls.find((call) => call.fn === 'tokenURI')).toMatchObject({ gas: '0x1c9c380', block: '0x1388' });
    expect(Number('0x1c9c380')).toBe(30_000_000);
    expect(rpc.count('svg')).toBe(0);
  });

  it('reads only svg, with 16,777,216 gas, for an unminted piece', async () => {
    const { rpc, engine } = setup();
    engine.requestArt(101, 'detail');
    engine.openDetail(101);
    await start(engine);
    const state = await until(engine, artDone(101));
    expect(state.art.get(101)).toMatchObject({ phase: 'ready', metadata: null });
    expect(rpc.calls.find((call) => call.fn === 'svg')).toMatchObject({ gas: '0x1000000', block: '0x1388' });
    expect(Number('0x1000000')).toBe(16_777_216);
    for (const read of ['tokenURI', 'ownerOf', 'originalBroker', 'listings']) expect(rpc.count(read)).toBe(0);
  });

  const bad = (change: object) => () => ok(encodeString(tokenUri({ ...mockMetadata(5), ...change })));
  it.each([
    ['the gas cap', outOfGas],
    ['a timeout', () => ({ hang: true })],
    ['an empty reply', () => ok('0x')],
    ['bad UTF-8', () => ok(`0x${'20'.padStart(64, '0')}${'2'.padStart(64, '0')}${'c328'.padEnd(64, '0')}`)],
    ['bad JSON', () => ok(encodeString(tokenUri('{"name":')))],
    ['a wrong prefix', () => ok(encodeString('https://example.test/5.json'))],
    ['another piece', bad({ attributes: [{ trait_type: 'Meridian', value: 4 }] })],
    ['a remote image', bad({ image: 'https://example.test/5.svg' })],
    ['a malformed image', bad({ image: 'data:image/svg+xml;base64,@@@@' })],
    ['a hostile image', bad({ image: `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')}` })],
  ] as [string, () => any][])('falls back to svg at the same block after %s, and stays minted', async (_, reply) => {
    const { rpc, engine } = setup((call) => (call.fn === 'tokenURI' ? reply() : undefined));
    engine.requestArt(5);
    await start(engine);
    const state = await until(engine, artDone(5));
    expect(state.art.get(5)).toMatchObject({ phase: 'ready', metadata: { status: 'error' } });
    expect(state.art.get(5)!.metadata).not.toHaveProperty('value');
    expect(mintStatus(state.snapshot, 5)).toBe('minted');
    expect(rpc.calls.filter((call) => call.id === 5).every((call) => call.block === '0x1388')).toBe(true);
  });

  it('retries metadata at the same block without asking for the cached image again', async () => {
    let capped = true;
    const { rpc, engine } = setup((call) => (capped && call.fn === 'tokenURI' ? outOfGas() : undefined));
    engine.requestArt(5);
    await start(engine);
    await until(engine, artDone(5));
    engine.retryArt(5);
    await until(engine, artDone(5));
    expect(rpc.count('svg')).toBe(1);
    capped = false;
    rpc.block = 6000;
    engine.retryArt(5);
    await until(engine, ({ art }) => art.get(5)?.metadata?.status === 'ok');
    expect(rpc.calls.at(-1)).toMatchObject({ fn: 'tokenURI', block: '0x1388' });
  });

  it('reports the image as unavailable when both calls fail, and keeps verified state', async () => {
    const { engine } = setup((call) => (call.fn === 'tokenURI' || call.fn === 'svg' ? outOfGas() : undefined));
    engine.requestArt(5, 'detail');
    engine.openDetail(5);
    await start(engine);
    await until(engine, artDone(5));
    const state = await until(engine, detailDone);
    expect(state.art.get(5)).toMatchObject({ phase: 'failed', metadata: { status: 'error' } });
    expect(state.art.get(5)!.src).toBeUndefined();
    expect(mintStatus(state.snapshot, 5)).toBe('minted');
    expect(state.detail!.owner).toMatchObject({ status: 'ok', value: MOCK_OWNER });
  });

  it('never runs more than two art calls at once, and only for requested pieces', async () => {
    let active = 0;
    let peak = 0;
    const { rpc, engine } = setup(async (call) => {
      if (call.fn !== 'svg' && call.fn !== 'tokenURI') return undefined;
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 3));
      active--;
      return call.fn === 'tokenURI' ? outOfGas() : undefined;
    });
    await start(engine);
    expect(rpc.count('svg') + rpc.count('tokenURI')).toBe(0);
    const ids = Array.from({ length: 12 }, (_, index) => index + 95);
    ids.forEach((id) => engine.requestArt(id));
    await until(engine, (state) => ids.every((id) => artDone(id)(state)));
    expect(peak).toBe(2);
    expect(new Set(rpc.calls.filter((call) => call.fn === 'svg').map((call) => call.id))).toEqual(new Set(ids));
  });

  it('aborts a request nobody is looking at, and serves the cache after that', async () => {
    const { rpc, engine } = setup();
    await start(engine);
    const releases = [101, 102, 103, 104].map((id) => engine.requestArt(id));
    releases[3]!();
    await until(engine, (state) => [101, 102, 103].every((id) => artDone(id)(state)));
    expect(rpc.calls.some((call) => call.id === 104)).toBe(false);
    releases[0]!();
    engine.requestArt(101);
    expect(engine.getState().art.get(101)!.phase).toBe('ready');
    rpc.block = 5010;
    engine.refresh();
    await until(engine, ({ snapshot }) => snapshot?.block === 5010n);
    await until(engine, artDone(101));
    expect(rpc.calls.filter((call) => call.fn === 'svg' && call.id === 101)).toHaveLength(1);
  });

  it('reads metadata again at a new block on the piece page, and after a preview is minted', async () => {
    const { rpc, engine } = setup();
    engine.requestArt(101, 'detail');
    await start(engine);
    await until(engine, artDone(101));
    rpc.block = 5010;
    rpc.supply = 101;
    engine.refresh();
    let state = await until(engine, ({ art }) => art.get(101)?.metadata?.status === 'ok');
    expect(state.art.get(101)!.metadata).toMatchObject({ block: 5010n });
    rpc.block = 5020;
    engine.refresh();
    state = await until(engine, ({ art }) => {
      const metadata = art.get(101)?.metadata;
      return metadata?.status === 'ok' && metadata.block === 5020n;
    });
    expect(rpc.count('svg')).toBe(1);
  });
});

describe('owner, broker and listing', () => {
  it('fail independently, and retry alone at the same block', async () => {
    for (const [fn, field] of [['ownerOf', 'owner'], ['originalBroker', 'broker'], ['listings', 'listing']] as const) {
      let broken = true;
      const { rpc, engine } = setup((call) => (broken && call.fn === fn ? ok('0x') : call.fn === 'tokenURI' ? outOfGas() : undefined));
      engine.openDetail(5);
      await start(engine);
      const state = await until(engine, detailDone);
      const statuses = (['owner', 'broker', 'listing'] as const).map((name) => state.detail![name].status);
      expect(statuses.filter((status) => status === 'error')).toHaveLength(1);
      expect(state.detail![field].status).toBe('error');
      broken = false;
      rpc.block = 7000;
      const before = rpc.calls.length;
      engine.retryDetail(field);
      await until(engine, detailDone);
      expect(engine.getState().detail![field]).toMatchObject({ status: 'ok', block: 5000n });
      expect(rpc.calls.slice(before).map((call) => call.fn)).toEqual([fn]);
    }
  });

  it('keeps escrow owner, seller and price apart', async () => {
    const { engine } = setup((call) =>
      call.fn === 'listings' ? ok(encodeListing(MOCK_SELLER, 1234567890120000n)) : call.fn === 'ownerOf' ? ok(encodeAddress(MOCK_CONTRACT)) : undefined,
    );
    engine.openDetail(5);
    await start(engine);
    const { detail } = await until(engine, detailDone);
    expect(detail!.owner).toMatchObject({ value: MOCK_CONTRACT });
    expect(detail!.listing).toMatchObject({ value: { listed: true, seller: MOCK_SELLER, price: 1234567890120000n } });
    expect(detail!.broker).toMatchObject({ value: MOCK_BROKER });
  });

  it.each(['ownerOf', 'tokenURI'])('restarts when %s denies a piece the supply says is minted', async (fn) => {
    const { rpc, engine } = setup((call, times) => (call.fn === fn && times === 1 ? nonexistent(5) : undefined));
    engine.openDetail(5);
    engine.requestArt(5, 'detail');
    await start(engine);
    await until(engine, () => rpc.count('eth_blockNumber') === 2);
    await until(engine, (state) => state.phase === 'ready' && detailDone(state) && artDone(5)(state));
    expect(engine.getState().detail!.owner.status).toBe('ok');
  });

  it('ends as inconsistent, never as unminted, when the contradiction persists', async () => {
    const { rpc, engine } = setup((call) => (call.fn === 'ownerOf' ? nonexistent(5) : undefined));
    engine.openDetail(5);
    engine.configure(deployment);
    const state = await until(engine, ({ phase }) => phase === 'error');
    expect(state.fault!.code).toBe('inconsistent');
    expect(mintStatus(state.snapshot, 5)).toBe('unknown');
    expect(rpc.count('eth_blockNumber')).toBe(3);
  });
});

describe('retries', () => {
  it('backs off on HTTP 429, honours Retry-After and repeats the same block', async () => {
    const waits: number[] = [];
    const { rpc, engine } = setup(
      (call, times) => (call.fn === 'totalSupply' && times < 3 ? { status: 429, headers: { 'retry-after': '2' } } : undefined),
      { sleep: async (ms) => void waits.push(ms), backoffMs: 600 },
    );
    const state = await start(engine);
    expect(state.snapshot!.supply).toBe(100);
    expect(waits).toEqual([2000, 2000]);
    expect(rpc.calls.filter((call) => call.fn === 'totalSupply').map((call) => call.block)).toEqual(Array(3).fill('0x1388'));
  });

  it('stops after a bounded number of attempts with growing waits', async () => {
    const waits: number[] = [];
    const { rpc, engine } = setup((call) => (call.fn === 'totalSupply' ? { status: 503 } : undefined), {
      sleep: async (ms) => void waits.push(ms),
      backoffMs: 600,
    });
    const state = await start(engine);
    expect(state.fault!.code).toBe('supply-unknown');
    expect(rpc.count('totalSupply')).toBe(3);
    expect(waits).toEqual([600, 1200]);
  });

  it('does not repeat a call the contract or the gas cap refused', async () => {
    const { rpc, engine } = setup((call) => (call.fn === 'tokenURI' ? outOfGas() : undefined));
    engine.requestArt(5);
    await start(engine);
    await until(engine, artDone(5));
    expect(rpc.count('tokenURI')).toBe(1);
  });
});
