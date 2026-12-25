import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { ConfigResult } from '../chain/config.ts';
import type { Engine, EngineState } from '../chain/engine.ts';
import { degreeOf, LUNES, luneOf, pageCount, piecesOnPage, type LuneKey } from '../domain/pieces.ts';
import { routeHash, type Route } from '../domain/router.ts';
import type { Navigate } from './App.tsx';
import { ArtFrame, Badges, DegreeRail, JumpForm, LuneMark, useHeadingFocus, type ViewProps } from './shared.tsx';

type GalleryRoute = Extract<Route, { view: 'gallery' }>;

interface CardProps {
  id: number;
  state: EngineState;
  config: ConfigResult | null;
  engine: Engine;
}

function Card({ id, state, config, engine }: CardProps) {
  const ref = useRef<HTMLLIElement>(null);

  // Art is requested only while the card is near the viewport, and dropped when it leaves.
  useEffect(() => {
    let release: (() => void) | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)!.isIntersecting) release ??= engine.requestArt(id);
        else {
          release?.();
          release = null;
        }
      },
      { rootMargin: '120px 0px' },
    );
    observer.observe(ref.current!);
    return () => {
      observer.disconnect();
      release?.();
    };
  }, [engine, id]);

  const view = state.art.get(id);
  const failed = view?.phase === 'failed';
  const partial = view?.metadata?.status === 'error';
  const lune = luneOf(id);
  return (
    <li ref={ref} className="card">
      <a href={routeHash({ view: 'piece', id })} data-piece={id}>
        <ArtFrame id={id} state={state} config={config} />
        <span className="card-title">Piece {id}</span>
        <span className="card-detail">
          <LuneMark lune={lune.key} />
          Degree {degreeOf(id)}, {lune.name}
        </span>
      </a>
      <Badges id={id} state={state} />
      {state.phase === 'ready' && (failed || partial) && (
        <button type="button" className="button" onClick={() => engine.retryArt(id)}>
          Retry {failed ? 'image' : 'metadata'}
          <span className="visually-hidden"> for piece {id}</span>
        </button>
      )}
    </li>
  );
}

function Pager({ route, navigate, position }: { route: GalleryRoute; navigate: Navigate; position: 'top' | 'bottom' }) {
  const last = pageCount(route.lune);
  const button = (label: string, page: number) => {
    const off = page < 1 || page > last || page === route.page;
    return (
      <button
        type="button"
        className="button"
        aria-disabled={off || undefined}
        onClick={() => !off && navigate({ ...route, page }, position === 'top' ? null : 'results')}
      >
        {label}
        <span className="visually-hidden"> page</span>
      </button>
    );
  };
  return (
    <nav className={`pager ${position}`} aria-label={`Pages, ${position}`}>
      {button('First', 1)}
      {button('Previous', route.page - 1)}
      <span className="pager-count" aria-current="page">
        <span className="visually-hidden">Page </span>
        {route.page} of {last}
      </span>
      {button('Next', route.page + 1)}
      {button('Last', last)}
    </nav>
  );
}

export function Gallery({
  route,
  navigate,
  state,
  config,
  engine,
  focus,
  status,
}: ViewProps & { route: GalleryRoute; navigate: Navigate }) {
  const heading = useHeadingFocus(focus);
  const results = useRef<HTMLHeadingElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const ids = piecesOnPage(route.lune, route.page);
  const first = ids[0]!;
  const last = ids.at(-1)!;
  const cards = () => [...(grid.current?.querySelectorAll<HTMLElement>('a[data-piece]') ?? [])];

  useEffect(() => {
    const { target } = focus;
    if (target === 'results') {
      results.current?.focus({ preventScroll: true });
      results.current?.scrollIntoView({ block: 'start' });
    } else if (target === 'first-card') cards()[0]?.focus();
    else if (target === 'last-card') cards().at(-1)?.focus();
    else if (typeof target === 'number') {
      (cards().find((card) => card.dataset.piece === String(target)) ?? heading.current)?.focus();
    }
  }, [focus, heading]);

  /** Arrow keys move between cards by position, and past either end onto the next page. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const all = cards();
    const index = all.indexOf(document.activeElement as HTMLElement);
    if (index === -1) return;
    const columns = getComputedStyle(grid.current!).gridTemplateColumns.split(' ').length;
    const moves: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      ArrowDown: index + columns,
      ArrowUp: index - columns,
      Home: 0,
      End: all.length - 1,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    if (all[next]) {
      event.preventDefault();
      all[next].focus();
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const forward = event.key === 'ArrowRight';
      const page = route.page + (forward ? 1 : -1);
      if (page >= 1 && page <= pageCount(route.lune)) {
        navigate({ ...route, page }, forward ? 'first-card' : 'last-card');
      }
    }
  };

  const filter = (lune: LuneKey | null, label: string) => (
    <a
      key={label}
      href={routeHash({ view: 'gallery', lune, page: 1 })}
      aria-current={route.lune === lune ? 'true' : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        navigate({ view: 'gallery', lune, page: 1 }, null);
      }}
    >
      {lune && <LuneMark lune={lune} />}
      {label}
    </a>
  );

  return (
    <>
      <div className="intro">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            What World
          </h1>
          <p>The Perfect Sphere of the Trinity: 360 plates drawn by a contract, one for every degree.</p>
        </div>
        {status}
      </div>

      <div className="controls">
        <nav className="filters" aria-label="Lune">
          {filter(null, 'All')}
          {LUNES.map((lune) => filter(lune.key, lune.name))}
        </nav>
        <JumpForm navigate={navigate} />
      </div>

      <section aria-labelledby="results">
        <div className="results">
          <div>
            <h2 id="results" ref={results} tabIndex={-1}>
              Pieces {first}–{last}
            </h2>
            <p>
              Degrees {degreeOf(first)}–{degreeOf(last)}
            </p>
          </div>
          <Pager route={route} navigate={navigate} position="top" />
        </div>
        <DegreeRail from={degreeOf(first)} to={degreeOf(last)} />
        <ul className="grid" ref={grid} onKeyDown={onKeyDown}>
          {ids.map((id) => (
            <Card key={id} id={id} state={state} config={config} engine={engine} />
          ))}
        </ul>
        <Pager route={route} navigate={navigate} position="bottom" />
        <p className="hint">
          The left and right arrow keys turn pages. When a piece has focus, arrow keys move between pieces.
        </p>
      </section>
    </>
  );
}
