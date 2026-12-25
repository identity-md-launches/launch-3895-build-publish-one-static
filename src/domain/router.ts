import { LUNES, pageCount, parsePieceId, type LuneKey } from './pieces.ts';

export type Route =
  | { view: 'gallery'; lune: LuneKey | null; page: number }
  | { view: 'piece'; id: number }
  | { view: 'invalid-piece' }
  | { view: 'about' };

const isLune = (text: string): text is LuneKey => LUNES.some((lune) => lune.key === text);

/** Hash routes only: a static host has no server to rewrite paths. */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'about') return { view: 'about' };
  if (parts[0] === 'piece') {
    const id = parts.length === 2 ? parsePieceId(parts[1] ?? '') : null;
    return id === null ? { view: 'invalid-piece' } : { view: 'piece', id };
  }
  let lune: LuneKey | null = null;
  if (parts[0] === 'lune' && isLune(parts[1] ?? '')) {
    lune = parts[1] as LuneKey;
    parts.splice(0, 2);
  }
  let page = 1;
  if (parts[0] === 'page' && /^\d{1,4}$/.test(parts[1] ?? '')) {
    page = Math.min(Math.max(Number(parts[1]), 1), pageCount(lune));
  }
  return { view: 'gallery', lune, page };
}

export function routeHash(route: Route): string {
  switch (route.view) {
    case 'about':
      return '#/about';
    case 'piece':
      return `#/piece/${route.id}`;
    case 'invalid-piece':
      return '#/piece/';
    case 'gallery':
      return `#/${route.lune ? `lune/${route.lune}/` : ''}page/${route.page}`;
  }
}
