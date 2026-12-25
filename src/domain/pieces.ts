export const PIECE_COUNT = 360;
export const PAGE_SIZE = 12;

export type LuneKey = 'turtle' | 'hat' | 'spook';

export interface Lune {
  key: LuneKey;
  name: string;
  degrees: string;
  pieces: string;
}

export const LUNES: readonly Lune[] = [
  { key: 'turtle', name: 'Turtle', degrees: '300–359 and 0–59', pieces: '301–360 and 1–60' },
  { key: 'hat', name: 'Hat', degrees: '60–179', pieces: '61–180' },
  { key: 'spook', name: 'Spook', degrees: '180–299', pieces: '181–300' },
];

export const isPieceId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= PIECE_COUNT;

/** Accepts plain decimal digits only: no sign, exponent, fraction or hex. */
export function parsePieceId(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,6}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return isPieceId(value) ? value : null;
}

/** Piece N sits at degree N - 1. The on-chain "Meridian" trait holds N, not the degree. */
export const degreeOf = (id: number): number => id - 1;

export const luneOf = (id: number): Lune =>
  LUNES[Math.floor(((degreeOf(id) + 60) % 360) / 120)]!;

export function piecesIn(lune: LuneKey | null): number[] {
  const all = Array.from({ length: PIECE_COUNT }, (_, index) => index + 1);
  return lune ? all.filter((id) => luneOf(id).key === lune) : all;
}

export const pageCount = (lune: LuneKey | null): number =>
  Math.ceil(piecesIn(lune).length / PAGE_SIZE);

export const pageOfPiece = (id: number, lune: LuneKey | null): number =>
  Math.floor(Math.max(0, piecesIn(lune).indexOf(id)) / PAGE_SIZE) + 1;

export function piecesOnPage(lune: LuneKey | null, page: number): number[] {
  return piecesIn(lune).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
}
