import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ConfigResult } from '../chain/config.ts';
import { mintStatus, type Engine, type EngineState } from '../chain/engine.ts';
import { pageCount, pageOfPiece, PIECE_COUNT } from '../domain/pieces.ts';
import { parseRoute, routeHash, type Route } from '../domain/router.ts';
import { About } from './About.tsx';
import { Gallery } from './Gallery.tsx';
import { InvalidPiece, Piece } from './Piece.tsx';
import { StatusPanel } from './StatusPanel.tsx';
import { ARTWORK_URL, SOURCE_URL } from './links.ts';

/** Where focus goes after a route change: a place, a piece's card, or null to leave it alone. */
export type FocusTarget = 'heading' | 'results' | 'first-card' | 'last-card' | number | null;
export type Focus = { target: FocusTarget };
export type Navigate = (route: Route, focus?: FocusTarget) => void;
type GalleryRoute = Extract<Route, { view: 'gallery' }>;

function titleOf(route: Route): string {
  const site = 'What World (WWD2): Sepolia viewer';
  if (route.view === 'piece') return `Piece ${route.id} · ${site}`;
  if (route.view === 'about') return `About · ${site}`;
  if (route.view === 'invalid-piece') return `No such piece · ${site}`;
  return route.page === 1 && !route.lune ? site : `Page ${route.page} · ${site}`;
}

/** One sentence for the live region: what the page currently knows. */
function announcement(state: EngineState, config: ConfigResult | null, route: Route): string {
  if (!config) return 'Reading the configuration.';
  if (config.status === 'unconfigured') return 'Deployment not configured.';
  if (state.fault) return `${state.fault.title}. ${state.fault.message}`;
  if (state.phase !== 'ready' || !state.snapshot) return 'Checking Sepolia.';
  const { snapshot } = state;
  if (route.view !== 'piece') return `${snapshot.supply} of 360 minted, as of block ${snapshot.block}.`;
  const view = state.art.get(route.id);
  const status = mintStatus(snapshot, route.id) === 'minted' ? 'minted' : 'unminted preview';
  const art =
    view?.phase === 'failed' ? 'Image unavailable.' : view?.phase === 'ready' ? 'Image loaded.' : 'Loading image.';
  const metadata = view?.metadata?.status === 'error' ? ' Metadata unavailable.' : '';
  return `Piece ${route.id}: ${status}. ${art}${metadata}`;
}

export function App({ engine, config: pending }: { engine: Engine; config: Promise<ConfigResult> }) {
  const state = useSyncExternalStore(engine.subscribe, engine.getState);
  const [config, setConfig] = useState<ConfigResult | null>(null);
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const [focus, setFocus] = useState<Focus>({ target: route.view === 'gallery' ? null : 'heading' });
  const nextFocus = useRef<FocusTarget | undefined>(undefined);
  const lastGallery = useRef<GalleryRoute | null>(null);
  const current = useRef(route);

  useEffect(() => void pending.then(setConfig), [pending]);

  useEffect(() => {
    const onHashChange = () => {
      const next = parseRoute(location.hash);
      const from = current.current;
      let target = nextFocus.current;
      nextFocus.current = undefined;
      // Leaving a piece puts focus back on its card, so the reader keeps their place.
      if (target === undefined) target = next.view === 'gallery' && from.view === 'piece' ? from.id : 'heading';
      current.current = next;
      setRoute(next);
      setFocus({ target });
      if (target === 'heading') window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    document.title = titleOf(route);
    if (route.view === 'gallery') lastGallery.current = route;
  }, [route]);

  const navigate: Navigate = (next, target = 'heading') => {
    if (routeHash(next) === location.hash) return;
    nextFocus.current = target;
    location.hash = routeHash(next);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if ((event.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (step === 0) return;
      const now = current.current;
      if (now.view === 'piece' && now.id + step >= 1 && now.id + step <= PIECE_COUNT) {
        event.preventDefault();
        navigate({ view: 'piece', id: now.id + step });
      } else if (now.view === 'gallery' && now.page + step >= 1 && now.page + step <= pageCount(now.lune)) {
        event.preventDefault();
        navigate({ ...now, page: now.page + step }, null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const back: GalleryRoute =
    lastGallery.current ?? {
      view: 'gallery',
      lune: null,
      page: route.view === 'piece' ? pageOfPiece(route.id, null) : 1,
    };
  const status = <StatusPanel state={state} config={config} engine={engine} />;
  const shared = { state, config, engine, focus, status };

  return (
    <>
      <a
        className="skip"
        href="#main"
        onClick={(event) => {
          // The hash holds the route, so the skip link moves focus without changing it.
          event.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="site-header">
        <a className="brand" href="#/page/1">
          WWD2 viewer
        </a>
        <nav aria-label="Site">
          <a href={routeHash(back)} aria-current={route.view === 'gallery' ? 'page' : undefined}>
            Gallery
          </a>
          <a href="#/about" aria-current={route.view === 'about' ? 'page' : undefined}>
            About
          </a>
        </nav>
      </header>
      <p className="visually-hidden" role="status">
        {announcement(state, config, route)}
      </p>
      <main id="main" tabIndex={-1}>
        {route.view === 'gallery' && <Gallery route={route} navigate={navigate} {...shared} />}
        {route.view === 'piece' && <Piece key={route.id} id={route.id} back={routeHash(back)} {...shared} />}
        {route.view === 'invalid-piece' && <InvalidPiece navigate={navigate} focus={focus} />}
        {route.view === 'about' && <About focus={focus} />}
      </main>
      <footer className="site-footer">
        <p>
          Proof House Drop 002, Custom Submission #0. This page only reads. It never asks for a wallet or a signature.
        </p>
        <p className="footer-links">
          <a href={ARTWORK_URL} rel="noopener noreferrer">
            Artwork reference
          </a>
          <a href={SOURCE_URL} rel="noopener noreferrer">
            Contract source
          </a>
        </p>
      </footer>
    </>
  );
}
