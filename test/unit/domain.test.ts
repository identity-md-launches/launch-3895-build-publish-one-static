import { describe, expect, it } from 'vitest';
import { formatEther } from '../../src/domain/ether.ts';
import {
  degreeOf,
  isPieceId,
  luneOf,
  pageCount,
  pageOfPiece,
  parsePieceId,
  piecesIn,
  piecesOnPage,
} from '../../src/domain/pieces.ts';
import { parseRoute, routeHash } from '../../src/domain/router.ts';
import { addressUrl, tokenUrl } from '../../src/ui/links.ts';

describe('pieces', () => {
  it('maps every piece to its degree and lune', () => {
    for (let id = 1; id <= 360; id++) {
      const degree = id - 1;
      const lune = degree < 60 || degree >= 300 ? 'Turtle' : degree < 180 ? 'Hat' : 'Spook';
      expect([degreeOf(id), luneOf(id).name]).toEqual([degree, lune]);
    }
  });

  it('covers 1 to 360 in 30 pages, and 120 pieces per lune in 10', () => {
    expect(pageCount(null)).toBe(30);
    expect(Array.from({ length: 30 }, (_, i) => piecesOnPage(null, i + 1)).flat()).toEqual(piecesIn(null));
    for (const lune of ['turtle', 'hat', 'spook'] as const) {
      expect(piecesIn(lune)).toHaveLength(120);
      expect(pageCount(lune)).toBe(10);
    }
    expect(piecesOnPage('turtle', 6)).toEqual([301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312]);
    expect(pageOfPiece(360, null)).toBe(30);
    expect(pageOfPiece(13, null)).toBe(2);
  });

  it('accepts only whole numbers from 1 to 360', () => {
    expect(['1', '360', ' 61 ', '007'].map(parsePieceId)).toEqual([1, 360, 61, 7]);
    for (const text of ['0', '361', '-1', '+1', '1.5', '1e2', '0x10', '', ' ', 'abc', '１']) {
      expect(parsePieceId(text)).toBeNull();
    }
    expect([0, 361, 1.5, '5', NaN].some(isPieceId)).toBe(false);
  });
});

describe('routes', () => {
  it('reads and writes hash routes', () => {
    for (const hash of ['#/page/1', '#/page/30', '#/lune/hat/page/2', '#/piece/61', '#/about']) {
      expect(routeHash(parseRoute(hash))).toBe(hash);
    }
    expect(parseRoute('')).toEqual({ view: 'gallery', lune: null, page: 1 });
    expect(parseRoute('#/page/99')).toMatchObject({ page: 30 });
    expect(parseRoute('#/lune/hat/page/99')).toMatchObject({ page: 10 });
    for (const hash of ['#/piece/0', '#/piece/361', '#/piece/', '#/piece/1/2', '#/piece/<b>']) {
      expect(parseRoute(hash)).toEqual({ view: 'invalid-piece' });
    }
  });
});

describe('ether', () => {
  it.each([
    [120000000000000000n, '0.12'],
    [0n, '0'],
    [1n, '0.000000000000000001'],
    [10000n, '0.00000000000001'],
    [1000000000000000000n, '1'],
    [1234567890123456789012340000n, '1234567890.12345678901234'],
  ])('shows %s wei exactly', (wei, text) => expect(formatEther(wei)).toBe(text));

  it('loses nothing at the top of the uint256 range', () => {
    const wei = 2n ** 256n - 1n;
    const [whole, fraction] = formatEther(wei).split('.') as [string, string];
    expect(BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'))).toBe(wei);
  });
});

describe('explorer links', () => {
  const contract = '0x1111111111111111111111111111111111111111';

  it('are built only from valid nonzero addresses and pieces', () => {
    expect(addressUrl(contract)).toBe(`https://sepolia.etherscan.io/address/${contract}`);
    expect(tokenUrl(contract, 61)).toBe(`https://sepolia.etherscan.io/nft/${contract}/61`);
    for (const address of [`0x${'0'.repeat(40)}`, '0x1', 'javascript:alert(1)', `${contract}/../x`]) {
      expect(addressUrl(address)).toBeNull();
      expect(tokenUrl(address, 1)).toBeNull();
    }
    for (const id of [0, 361, 1.5]) expect(tokenUrl(contract, id)).toBeNull();
  });
});
