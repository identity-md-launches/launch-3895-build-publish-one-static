import { checksumAddress, isZero, type Address } from './address.ts';

/**
 * Only the read functions this viewer calls. test/unit/abi.test.ts derives every selector and
 * return type from abi/WhatWorldEdition.abi.json, the ABI in the verified release archive.
 */
export const SELECTORS = {
  'name()': '0x06fdde03',
  'symbol()': '0x95d89b41',
  'MAX_SUPPLY()': '0x32cb6b0c',
  'PRICE()': '0x8d859f3e',
  'totalSupply()': '0x18160ddd',
  'supportsInterface(bytes4)': '0x01ffc9a7',
  'svg(uint256)': '0x44b285db',
  'tokenURI(uint256)': '0xc87b56dd',
  'ownerOf(uint256)': '0x6352211e',
  'originalBroker(uint256)': '0x50971a5b',
  'listings(uint256)': '0xde74e57b',
} as const;

export const NONEXISTENT_TOKEN = '0x2f4163e7';
export const ERC721_INTERFACE = '80ac58cd';
export const ERC721_METADATA_INTERFACE = '5b5e139f';
export const PRICE_UNIT = 10000n;

/** Far above the largest measured return (about 84 KB), far below anything that hurts a browser. */
const MAX_STRING_BYTES = 1_000_000;

export class DecodeError extends Error {
  override name = 'DecodeError';
}

export const uintWord = (value: number | bigint) => BigInt(value).toString(16).padStart(64, '0');
export const callPiece = (signature: keyof typeof SELECTORS, id: number) => SELECTORS[signature] + uintWord(id);
export const callInterface = (id: string) => SELECTORS['supportsInterface(bytes4)'] + id.padEnd(64, '0');

function words(hex: string, count: number): string {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]*$/.test(hex)) throw new DecodeError('The reply is not hex data.');
  if (hex === '0x') throw new DecodeError('The reply is empty.');
  if (hex.length !== 2 + count * 64) throw new DecodeError('The reply has the wrong length.');
  return hex.slice(2);
}

export const decodeUint = (hex: string): bigint => BigInt(`0x${words(hex, 1)}`);

export function decodeBool(hex: string): boolean {
  const value = decodeUint(hex);
  if (value > 1n) throw new DecodeError('The reply is not a boolean.');
  return value === 1n;
}

function addressFromWord(word: string): Address {
  if (!/^0{24}/.test(word)) throw new DecodeError('The reply is not an address.');
  return checksumAddress(`0x${word.slice(24)}`);
}

export const decodeAddress = (hex: string): Address => addressFromWord(words(hex, 1));

export function decodeOwner(hex: string): Address {
  const owner = decodeAddress(hex);
  if (isZero(owner)) throw new DecodeError('The reply names no owner.');
  return owner;
}

export type Listing = { listed: false } | { listed: true; seller: Address; price: bigint };

export function decodeListing(hex: string): Listing {
  const data = words(hex, 2);
  const seller = addressFromWord(data.slice(0, 64));
  const price = BigInt(`0x${data.slice(64)}`);
  if (isZero(seller)) {
    if (price !== 0n) throw new DecodeError('The reply has a price but no seller.');
    return { listed: false };
  }
  if (price === 0n || price % PRICE_UNIT !== 0n) throw new DecodeError('The reply has an impossible price.');
  return { listed: true, seller, price };
}

export function decodeString(hex: string): string {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]*$/.test(hex)) throw new DecodeError('The reply is not hex data.');
  if (hex === '0x') throw new DecodeError('The reply is empty.');
  const data = hex.slice(2);
  if (data.length % 64 !== 0 || data.length < 128) throw new DecodeError('The reply has the wrong length.');
  if (BigInt(`0x${data.slice(0, 64)}`) !== 32n) throw new DecodeError('The reply has a bad string offset.');
  const size = BigInt(`0x${data.slice(64, 128)}`);
  if (size > BigInt(MAX_STRING_BYTES)) throw new DecodeError('The reply is too large.');
  const length = Number(size);
  const end = 128 + length * 2;
  if (end > data.length) throw new DecodeError('The reply is cut short.');
  if (/[^0]/.test(data.slice(end))) throw new DecodeError('The reply has data after the string.');
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = parseInt(data.slice(128 + i * 2, 130 + i * 2), 16);
  return decodeUtf8(bytes);
}

export function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new DecodeError('The reply is not valid UTF-8.');
  }
}
