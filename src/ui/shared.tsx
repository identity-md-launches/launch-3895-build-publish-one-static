import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { SVG_PREFIX } from '../chain/art.ts';
import type { ConfigResult } from '../chain/config.ts';
import { mintStatus, type ArtView, type Engine, type EngineState } from '../chain/engine.ts';
import { degreeOf, luneOf, parsePieceId, type LuneKey } from '../domain/pieces.ts';
import type { Focus, Navigate } from './App.tsx';
import { addressUrl } from './links.ts';

/** What every view that shows chain state receives. */
export interface ViewProps {
  state: EngineState;
  config: ConfigResult | null;
  engine: Engine;
  focus: Focus;
  status: ReactNode;
}

export function useHeadingFocus(focus: Focus): RefObject<HTMLHeadingElement | null> {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus.target === 'heading') ref.current?.focus({ preventScroll: true });
  }, [focus]);
  return ref;
}

/** Badges sit beside the art, never on it. */
export function Badges({ id, state }: { id: number; state: EngineState }) {
  if (!state.deployment) return null;
  const { snapshot, phase } = state;
  const status = mintStatus(snapshot, id);
  return (
    <p className="badges">
      {status === 'unknown' && (
        <span className="badge">{phase === 'checking' ? 'Checking mint status' : 'Mint status unknown'}</span>
      )}
      {status === 'minted' && <span className="badge minted">MINTED</span>}
      {status === 'unminted' && <span className="badge unminted">UNMINTED PREVIEW</span>}
      {snapshot && phase !== 'ready' && <span className="badge">Stale, block {String(snapshot.block)}</span>}
      {status === 'minted' && state.art.get(id)?.metadata?.status === 'error' && (
        <span className="badge warning">METADATA UNAVAILABLE</span>
      )}
    </p>
  );
}

function emptyText(state: EngineState, config: ConfigResult | null, view: ArtView | undefined): string {
  if (!config) return 'Loading';
  if (!state.deployment) return 'No image yet';
  if (view?.phase === 'failed') return 'Image unavailable';
  return state.phase === 'error' ? 'Image not loaded' : 'Loading image';
}

/** The only place artwork is drawn: an inert img whose source is a checked data URL. */
export function ArtFrame({ id, state, config }: { id: number; state: EngineState; config: ConfigResult | null }) {
  const view = state.art.get(id);
  const [broken, setBroken] = useState<string | null>(null);
  const src = view?.phase === 'ready' && view.src?.startsWith(SVG_PREFIX) ? view.src : null;
  const alt =
    `Piece ${id} of 360, degree ${degreeOf(id)}, ${luneOf(id).name} lune` +
    (mintStatus(state.snapshot, id) === 'unminted' ? ', unminted preview' : '') +
    (view?.metadata?.status === 'error' ? ', metadata unavailable' : '');
  return (
    <span className="frame">
      {src && src !== broken ? (
        <img src={src} alt={alt} decoding="async" onError={() => setBroken(src)} />
      ) : (
        <span className="frame-text">{src ? 'Image unavailable' : emptyText(state, config, view)}</span>
      )}
    </span>
  );
}

export function LuneMark({ lune }: { lune: LuneKey }) {
  return <span className={`mark ${lune}`} aria-hidden="true" />;
}

const SEGMENTS: readonly [LuneKey, number][] = [
  ['turtle', 60],
  ['hat', 120],
  ['spook', 120],
  ['turtle', 60],
];

/** Degrees 0 to 359 as one line with the part on screen marked. Text beside it says the same. */
export function DegreeRail({ from, to }: { from: number; to: number }) {
  const percent = (degrees: number) => `${(degrees / 360) * 100}%`;
  return (
    <div className="rail" aria-hidden="true">
      <div className="rail-track">
        {SEGMENTS.map(([lune, size], index) => (
          <span key={index} className={lune} style={{ flexGrow: size }} />
        ))}
      </div>
      <span className="rail-marker" style={{ insetInlineStart: percent(from), inlineSize: percent(to - from + 1) }} />
    </div>
  );
}

export function JumpForm({ navigate }: { navigate: Navigate }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const id = parsePieceId(text);
    setError(id === null);
    if (id === null) input.current?.focus();
    else navigate({ view: 'piece', id });
  };
  return (
    <form className="jump" onSubmit={submit} noValidate>
      <label htmlFor="piece">Piece number, 1–360</label>
      <div className="jump-row">
        <input
          ref={input}
          id="piece"
          name="piece"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={text}
          aria-invalid={error || undefined}
          aria-describedby="piece-error"
          onChange={(event) => {
            setText(event.target.value);
            setError(false);
          }}
        />
        <button type="submit" className="button primary">
          View piece
        </button>
      </div>
      <p id="piece-error" className="field-error" role="alert">
        {error && 'Enter a piece number from 1 to 360.'}
      </p>
    </form>
  );
}

export function AddressLink({ address }: { address: string }) {
  const url = addressUrl(address);
  if (!url) return <span className="address">{address}</span>;
  return (
    <a className="address" href={url} rel="noopener noreferrer">
      {address}
    </a>
  );
}
