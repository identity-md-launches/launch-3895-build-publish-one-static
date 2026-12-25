import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { describe, expect, it } from 'vitest';
import * as abi from '../../src/chain/abi.ts';
import { parseAddress } from '../../src/chain/address.ts';
import { decodeBase64, decodeTokenUri, svgToDataUrl, validateSvg } from '../../src/chain/art.ts';
import { loadConfig, parseConfig } from '../../src/chain/config.ts';
import { RpcClient } from '../../src/chain/rpc.ts';
import {
  encodeListing,
  encodeString,
  encodeUint,
  MOCK_CONTRACT,
  MOCK_RPC_URL,
  mockMetadata,
  MockRpc,
  mockSvg,
  tokenUri,
} from '../support/mock-rpc.ts';

const { signal } = new AbortController();
const ZERO = `0x${'0'.repeat(40)}`;
const selectorOf = (signature: string) =>
  `0x${Buffer.from(keccak_256(new TextEncoder().encode(signature))).toString('hex').slice(0, 8)}`;

describe('verified ABI', () => {
  const source = readFileSync('abi/WhatWorldEdition.abi.json');
  const entries: any[] = JSON.parse(source.toString());
  const outputs: Record<string, string> = {
    name: 'string',
    symbol: 'string',
    MAX_SUPPLY: 'uint256',
    PRICE: 'uint256',
    totalSupply: 'uint256',
    supportsInterface: 'bool',
    svg: 'string',
    tokenURI: 'string',
    ownerOf: 'address',
    originalBroker: 'address',
    listings: 'address,uint256',
  };

  it('is the file named by the release manifest', () => {
    expect(createHash('sha256').update(source).digest('hex')).toBe(
      'aa82fc149d4ed495b2b25daee8814eef6c41bdf293c331c42d33d898959e606d',
    );
  });

  it.each(Object.entries(abi.SELECTORS))('%s has selector %s and only reads', (signature, selector) => {
    const entry = entries.find(
      ({ type, name, inputs }) => type === 'function' && `${name}(${inputs.map((i: any) => i.type)})` === signature,
    );
    expect(entry.stateMutability).toMatch(/^(view|pure)$/);
    expect(entry.outputs.map((output: any) => output.type).join()).toBe(outputs[entry.name]);
    expect(selectorOf(signature)).toBe(selector);
  });

  it('names the NonexistentToken error', () => {
    const error = entries.find(({ type, name }) => type === 'error' && name === 'NonexistentToken');
    expect(error.inputs.map((input: any) => input.type)).toEqual(['uint256']);
    expect(selectorOf('NonexistentToken(uint256)')).toBe(abi.NONEXISTENT_TOKEN);
  });
});

describe('config', () => {
  const valid = { chainId: 11155111, contractAddress: MOCK_CONTRACT, rpcUrl: MOCK_RPC_URL };

  it('ships null values', () => {
    const shipped = JSON.parse(readFileSync('public/config.json', 'utf8'));
    expect(shipped).toEqual({ chainId: 11155111, contractAddress: null, rpcUrl: null });
    expect(parseConfig(shipped)).toEqual({
      status: 'unconfigured',
      problems: ['contractAddress is not set.', 'rpcUrl is not set.'],
    });
  });

  it('needs both values, valid', () => {
    expect(parseConfig(valid)).toMatchObject({ status: 'configured', deployment: { address: MOCK_CONTRACT } });
    const changes = [
      { chainId: 1 },
      { chainId: '11155111' },
      { contractAddress: null },
      { contractAddress: '0x12' },
      { contractAddress: ZERO },
      { contractAddress: 5 },
      { rpcUrl: null },
      { rpcUrl: '' },
      { rpcUrl: 'rpc.example' },
      { rpcUrl: 'http://rpc.example' },
      { rpcUrl: 'wss://rpc.example' },
      { rpcUrl: 'javascript:alert(1)' },
      { rpcUrl: 'https://user:pass@rpc.example' },
      { rpcUrl: ' https://rpc.example' },
      { rpcUrl: 'https://rpc.example/#key' },
    ];
    for (const change of changes) {
      expect(parseConfig({ ...valid, ...change }).status, JSON.stringify(change)).toBe('unconfigured');
    }
    for (const value of [null, [], 'x', 5]) expect(parseConfig(value).status).toBe('unconfigured');
  });

  it('checks address capitalization', () => {
    const good = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    expect(parseAddress(good)).toBe(good);
    expect(parseAddress(good.toLowerCase())).toBe(good);
    expect(parseAddress(`${good.slice(0, -1)}D`)).toBeNull();
  });

  it('treats an unreadable file as not configured', async () => {
    for (const reply of [new Response('nope'), new Response('', { status: 404 })]) {
      expect((await loadConfig(async () => reply)).status).toBe('unconfigured');
    }
  });
});

describe('ABI decoding', () => {
  it('accepts exact words only', () => {
    expect(abi.decodeUint(encodeUint(360))).toBe(360n);
    expect(abi.decodeListing(encodeListing(ZERO, 0n))).toEqual({ listed: false });
    for (const hex of ['0x', '0x01', `${encodeUint(1)}00`, 'zz', `0x${'g'.repeat(64)}`]) {
      expect(() => abi.decodeUint(hex)).toThrow(abi.DecodeError);
    }
    const refused = [
      () => abi.decodeBool(encodeUint(2)),
      () => abi.decodeAddress(encodeUint(2n ** 160n)),
      () => abi.decodeOwner(encodeUint(0)),
      () => abi.decodeListing(encodeListing(MOCK_CONTRACT, 0n)),
      () => abi.decodeListing(encodeListing(MOCK_CONTRACT, 10001n)),
      () => abi.decodeListing(encodeListing(ZERO, 10000n)),
      () => abi.decodeListing(encodeUint(0)),
    ];
    for (const decode of refused) expect(decode).toThrow(abi.DecodeError);
  });

  it('bounds strings and requires UTF-8', () => {
    expect(abi.decodeString(encodeString('What World — ✓'))).toBe('What World — ✓');
    expect(abi.decodeString(encodeString(''))).toBe('');
    const word = (value: number) => value.toString(16).padStart(64, '0');
    const refused = [
      '0x',
      encodeUint(32),
      `0x${word(64)}${word(0)}`,
      `0x${word(32)}${word(33)}${word(0)}`,
      `0x${word(32)}${'f'.repeat(64)}`,
      `0x${word(32)}${word(2)}${'c328'.padEnd(64, '0')}`,
      `0x${word(32)}${word(1)}${'4141'.padEnd(64, '0')}`,
    ];
    for (const hex of refused) expect(() => abi.decodeString(hex), hex).toThrow(abi.DecodeError);
  });
});

describe('SVG', () => {
  const wrap = (inner: string, attributes = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg"${attributes}>${inner}</svg>`;

  it('accepts internal references', () => {
    validateSvg(mockSvg(1));
    validateSvg(wrap('<circle r="5" fill="url(#a)"/>'));
  });

  it.each([
    '<script>alert(1)</script>',
    '<SCRIPT/>',
    '<foreignObject/>',
    '<image href="https://x.test/a.png"/>',
    '<use href="#a"/>',
    '<a href="https://x.test"/>',
    '<style>*{}</style>',
    '<animate/>',
    '<set/>',
    '<iframe/>',
    '<circle onload="x()"/>',
    '<circle ONCLICK="x()"/>',
    '<circle style="fill:red"/>',
    '<circle xlink:href="#a"/>',
    '<circle fill="url(https://x.test/a)"/>',
    '<circle fill="url( #a)"/>',
    '<circle fill="URL(//x.test)"/>',
    '<circle fill="url(#a) url(#b)"/>',
    '<circle fill="data:x"/>',
    '<circle fill="&#117;rl(x)"/>',
    '<circle fill="\\75rl(x)"/>',
    '<!-- x -->',
    '<!DOCTYPE svg>',
    '<?xml-stylesheet href="x"?>',
    '<![CDATA[x]]>',
    '&lt;',
    '<g>',
    '</g>',
    '<g></svg>',
    '<circle r=5/>',
    "<circle r='5'/>",
    '<circle r="1" r="2"/>',
    '<circle\nonload="x"/>',
    '<g>'.repeat(40) + '</g>'.repeat(40),
    '\u0000',
  ])('refuses %j', (inner) => expect(() => validateSvg(wrap(inner))).toThrow(/refused/));

  it('refuses a missing, wrong or repeated root', () => {
    const refused = [
      '',
      'x',
      '<g/>',
      '<svg/>',
      '<svg xmlns="http://www.w3.org/1999/xhtml"/>',
      wrap('') + wrap(''),
      `${wrap('')}x`,
      `\ufeff${wrap('')}`,
      wrap('', ' onload="x()"'),
    ];
    for (const text of refused) expect(() => validateSvg(text), text).toThrow(/refused/);
  });

  it('requires canonical base64', () => {
    expect([...decodeBase64('aGk=')]).toEqual([104, 105]);
    for (const text of ['', 'aGk', 'aGl=', 'a Gk', 'aGk=\n', '====', 'aG-_']) {
      expect(() => decodeBase64(text), text).toThrow(abi.DecodeError);
    }
  });

  it('round-trips non-ASCII text through the data URL', () => {
    const svg = wrap('<text>Ω — é</text>');
    expect(Buffer.from(svgToDataUrl(svg).split(',')[1]!, 'base64').toString('utf8')).toBe(svg);
  });

  it('keeps hostile metadata text as plain text', () => {
    const name = '<img src=x onerror=alert(1)>';
    expect(decodeTokenUri(tokenUri({ ...mockMetadata(5), name }), 5).metadata.name).toBe(name);
  });
});

describe('RPC client', () => {
  const client = (reply: () => any, options = {}) =>
    new RpcClient(MOCK_RPC_URL, { fetch: new MockRpc(reply).fetch, attempts: 1, timeoutMs: 20, ...options });
  const ask = (rpc: RpcClient) => rpc.request('eth_call', [{ data: '0x' }, '0x1'], { signal });
  const error = (message: string, code = -32000, data?: unknown) => ({ error: { code, message, data } });

  it.each([
    ['timeout', { hang: true }],
    ['network', { drop: true }],
    ['rate-limit', { status: 429 }],
    ['rate-limit', error('limit exceeded', -32005)],
    ['http', { status: 500, body: '<html>' }],
    ['too-large', { status: 413 }],
    ['malformed', { status: 200, body: 'not json' }],
    ['malformed', { status: 200, body: '{"jsonrpc":"2.0","id":99,"result":"0x"}' }],
    ['malformed', { result: 5 }],
    ['gas', error('out of gas')],
    ['gas', error('gas limit is too high')],
    ['revert', error('execution reverted', 3)],
    ['revert', { status: 400, body: '{"error":{"code":3,"message":"execution reverted"}}' }],
    ['block-unavailable', error('header not found')],
    ['block-unavailable', error('missing trie node abc')],
    ['block-unavailable', error('block 0x1 not found', -32001)],
    ['rpc', error('internal error', -32603)],
  ])('reports %s for %j', async (kind, reply) => {
    await expect(ask(client(() => reply))).rejects.toMatchObject({ kind });
  });

  it('stops reading a reply that is too large', async () => {
    const rpc = client(() => ({ result: 'x'.repeat(5000) }), { maxResponseBytes: 1000 });
    await expect(ask(rpc)).rejects.toMatchObject({ kind: 'too-large' });
  });

  it('handles payloads of the measured size', async () => {
    const svg = encodeString(mockSvg(1));
    const uri = encodeString(tokenUri(mockMetadata(1)));
    expect(svg.length).toBeGreaterThan(93_000);
    expect(uri.length).toBeGreaterThan(166_000);
    expect(abi.decodeString(await ask(client(() => ({ result: svg }))))).toBe(mockSvg(1));
    const decoded = decodeTokenUri(abi.decodeString(await ask(client(() => ({ result: uri })))), 1);
    expect(decoded.src).toBe(svgToDataUrl(mockSvg(1)));
  });

  it('finds revert data wherever a provider nests it', async () => {
    const data = `0x2f4163e7${encodeUint(5).slice(2)}`;
    for (const nested of [data, { data }, { originalError: { data } }, `Reverted ${data}`]) {
      await expect(ask(client(() => error('execution reverted', 3, nested)))).rejects.toMatchObject({ extra: { data } });
    }
  });

  it('shortens provider text and removes direction overrides', async () => {
    await expect(ask(client(() => error(`a\u202eb${'c'.repeat(500)}`, 1)))).rejects.toSatisfy(
      (fault: any) => !fault.message.includes('\u202e') && fault.message.length < 220,
    );
  });
});
