/**
 * Optional: runs the viewer's own chain code against the real WWD2 bytecode on a throwaway local
 * EVM. It is not Sepolia and proves nothing about a public RPC. It needs Foundry's anvil:
 *
 *   EDITION_SOURCE=/path/to/extracted/archive npm run test:evm
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { callPiece, decodeString } from '../../src/chain/abi.ts';
import { parseAddress, sameAddress, type Address } from '../../src/chain/address.ts';
import { validateSvg } from '../../src/chain/art.ts';
import { SEPOLIA_CHAIN_ID } from '../../src/chain/config.ts';
import { Engine, type EngineState } from '../../src/chain/engine.ts';

const source = process.env.EDITION_SOURCE;
if (!source) throw new Error('Set EDITION_SOURCE to the extracted release archive.');

const URL = 'http://127.0.0.1:18545';
const MINT = '0x6a627842'; // mint(address)
const LIST = '0x50fd7367'; // list(uint256,uint256)
const PRICE = '0x1aa535d3d0c0000';
const LIST_PRICE = 1234567890120000n;
const word = (value: string | bigint) =>
  (typeof value === 'bigint' ? value.toString(16) : value.replace(/^0x/, '')).padStart(64, '0');

let anvil: ChildProcess;
let accounts: string[];
let edition: Address;

async function rpc(method: string, params: unknown[] = []): Promise<any> {
  const response = await fetch(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const { result, error } = (await response.json()) as any;
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
}

async function send(from: string, to: string | undefined, data: string, value = '0x0') {
  const hash = await rpc('eth_sendTransaction', [{ from, to, data, value, gas: '0x1000000' }]);
  let receipt = null;
  for (let tries = 0; !receipt && tries < 200; tries++) {
    receipt = await rpc('eth_getTransactionReceipt', [hash]);
    if (!receipt) await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(receipt.status).toBe('0x1');
  return receipt;
}

beforeAll(async () => {
  const flags = ['--chain-id', String(SEPOLIA_CHAIN_ID), '--port', '18545', '--gas-limit', '60000000', '--hardfork', 'cancun', '--silent'];
  anvil = spawn('anvil', flags, { stdio: 'inherit' });
  for (let tries = 0; !accounts; tries++) {
    try {
      accounts = await rpc('eth_accounts');
    } catch (error) {
      if (tries > 100) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  const [deployer, ops, artist, infrastructure] = accounts as [string, string, string, string];
  // The constructor needs a burner with code. This one only accepts ETH.
  const burner: string = (await send(deployer, undefined, '0x6001600c60003960016000f300')).contractAddress;
  const creation = readFileSync(join(source, 'release/WhatWorldEdition.creation.hex'), 'utf8').trim().replace(/^0x/, '');
  const args = [ops, artist, infrastructure, burner].map(word).join('');
  edition = parseAddress((await send(deployer, undefined, `0x${creation}${args}`)).contractAddress)!;
});

afterAll(() => void anvil?.kill());

async function read(prepare: (engine: Engine) => void, done: (state: EngineState) => unknown) {
  const engine = new Engine();
  prepare(engine);
  engine.configure({ chainId: SEPOLIA_CHAIN_ID, address: edition, rpcUrl: URL });
  const deadline = Date.now() + 30_000;
  while (!done(engine.getState())) {
    const { phase, fault } = engine.getState();
    if (phase === 'error' || Date.now() > deadline) throw new Error(fault ? `${fault.title}: ${fault.message}` : 'Timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const state = engine.getState();
  engine.dispose();
  return state;
}

const readPiece = (id: number) =>
  read(
    (engine) => {
      engine.openDetail(id);
      engine.requestArt(id, 'detail');
    },
    ({ detail, art }) =>
      detail &&
      [detail.owner, detail.broker, detail.listing].every((field) => field.status !== 'loading') &&
      art.get(id)?.metadata?.status === 'ok',
  );

it('reads the real contract: empty, minted and escrowed', async () => {
  const seller = accounts[5]!;
  const broker = accounts[6]!;
  const empty = await read(
    (engine) => engine.requestArt(1),
    ({ art }) => art.get(1)?.phase === 'ready',
  );
  expect(empty.snapshot!.supply).toBe(0);
  expect(empty.art.get(1)!.metadata).toBeNull();

  await send(seller, edition, MINT + word(broker), PRICE);
  await send(seller, edition, MINT + word('0x0'), PRICE);
  await send(seller, edition, LIST + word(2n) + word(LIST_PRICE));

  const minted: any = await readPiece(1);
  expect(minted.snapshot.supply).toBe(2);
  expect(sameAddress(minted.detail.owner.value, seller)).toBe(true);
  expect(sameAddress(minted.detail.broker.value, broker)).toBe(true);
  expect(minted.detail.listing.value).toEqual({ listed: false });
  expect(minted.art.get(1).metadata.value.name).toBe('What World — The Perfect Sphere of the Trinity #1');

  const listed: any = await readPiece(2);
  expect(listed.detail.owner.value).toBe(edition);
  expect(listed.detail.broker.value).toMatch(/^0x0{40}$/);
  expect(listed.detail.listing.value).toMatchObject({ listed: true, price: LIST_PRICE });
  expect(sameAddress(listed.detail.listing.value.seller, seller)).toBe(true);
});

it('accepts all 360 real plates and matches the four published digests', async () => {
  const digests: Record<number, string> = {
    1: '1405d444736442ee21c2ef35e7cb7efa1ceb9fdddb7087b7c0444a77d225a0e8',
    61: 'd3f17e75d02a37de9f05cf1c45e6019e4d44c0bb6dd34168ead2b970a1202c1e',
    181: 'c281102f93532f47c322ae99879132731d2c6f8cfc6d5a48b27d0760de79ce32',
    360: '8105fa01be9b5ab329e1cc637deef4a4ff7dcc93b2f393c89114d3cbfe1ecd95',
  };
  for (let id = 1; id <= 360; id++) {
    const call = { to: edition, data: callPiece('svg(uint256)', id), gas: '0x1000000' };
    const svg = decodeString(await rpc('eth_call', [call, 'latest']));
    validateSvg(svg);
    if (digests[id]) expect(createHash('sha256').update(svg).digest('hex')).toBe(digests[id]);
  }
});
