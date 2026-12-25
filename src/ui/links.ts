import { isZero, parseAddress } from '../chain/address.ts';
import { isPieceId } from '../domain/pieces.ts';

const EXPLORER = 'https://sepolia.etherscan.io';

export function addressUrl(address: string): string | null {
  const valid = parseAddress(address);
  return valid && !isZero(valid) ? `${EXPLORER}/address/${valid}` : null;
}

/** Callers pass only pieces confirmed as minted; the ID and address are checked again here. */
export function tokenUrl(contract: string, id: number): string | null {
  const valid = parseAddress(contract);
  return valid && !isZero(valid) && isPieceId(id) ? `${EXPLORER}/nft/${valid}/${id}` : null;
}

export const ARTWORK_URL = 'https://pds.ein.place/drop/what-world-002/';
export const SOURCE_URL =
  'https://github.com/identity-md-launches/goal-3891-build-test-sepolia-chainid/tree/2f33ee6ba061831a865de12f9b8455b5e826e492';
