import { keccak_256 } from '@noble/hashes/sha3.js';

export type Address = `0x${string}`;
export const ZERO_ADDRESS: Address = `0x${'0'.repeat(40)}`;

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function checksumAddress(address: string): Address {
  const lower = address.slice(2).toLowerCase();
  const hash = toHex(keccak_256(new TextEncoder().encode(lower)));
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(hash[i]!, 16) >= 8 ? lower[i]!.toUpperCase() : lower[i]!;
  return out as Address;
}

/** 20 bytes of hex. Mixed case must carry a correct EIP-55 checksum, which catches most typos. */
export function parseAddress(value: unknown): Address | null {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) return null;
  const digits = value.slice(2);
  const checksummed = checksumAddress(value);
  const mixed = digits !== digits.toLowerCase() && digits !== digits.toUpperCase();
  return mixed && value !== checksummed ? null : checksummed;
}

export const isZero = (address: string) => /^0x0{40}$/.test(address);
export const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
