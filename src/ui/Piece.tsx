import { useEffect, type ReactNode } from 'react';
import { isZero, sameAddress, type Address } from '../chain/address.ts';
import { mintStatus, type DetailField, type Engine, type EngineState, type Read } from '../chain/engine.ts';
import { formatEther } from '../domain/ether.ts';
import { degreeOf, luneOf, PIECE_COUNT } from '../domain/pieces.ts';
import { routeHash } from '../domain/router.ts';
import type { Focus, Navigate } from './App.tsx';
import { tokenUrl } from './links.ts';
import {
  AddressLink,
  ArtFrame,
  Badges,
  DegreeRail,
  JumpForm,
  LuneMark,
  useHeadingFocus,
  type ViewProps,
} from './shared.tsx';

interface FieldProps<T> {
  label: string;
  field: DetailField;
  read: Read<T>;
  state: EngineState;
  engine: Engine;
  children: (value: T) => ReactNode;
}

/** One independently read value. A failure here says nothing about the values beside it. */
function Field<T>({ label, field, read, state, engine, children }: FieldProps<T>) {
  const ready = state.phase === 'ready';
  const fresh = read.status === 'ok' && ready;
  const old = read.status === 'ok' ? (ready ? undefined : read) : read.last;
  const noun = label.toLowerCase();
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {fresh && children(read.value)}
        {read.status === 'loading' && <p>{ready ? `Reading ${noun}…` : 'Not read yet'}</p>}
        {read.status === 'error' && (
          <>
            <p>
              <strong>{label} unknown.</strong> {read.message}
            </p>
            {ready && (
              <button type="button" className="button" onClick={() => engine.retryDetail(field)}>
                Retry {noun}
              </button>
            )}
          </>
        )}
        {old && (
          <>
            <p>
              <strong>Stale,</strong> as of block {String(old.block)}:
            </p>
            {children(old.value)}
          </>
        )}
      </dd>
    </div>
  );
}

function MintedFacts({ id, state, engine }: { id: number; state: EngineState; engine: Engine }) {
  const { detail, snapshot } = state;
  if (detail?.id !== id || !snapshot) return null;
  const listed = detail.listing.status === 'ok' && detail.listing.value.listed;
  const owner = (address: Address) => {
    const escrow = sameAddress(address, snapshot.address);
    return (
      <>
        {escrow && <p>Contract escrow</p>}
        <p>
          <AddressLink address={address} />
        </p>
        {!escrow && listed && <p>This does not match the listing, which says the contract holds the piece.</p>}
      </>
    );
  };
  const url = tokenUrl(snapshot.address, id);
  const shared = { state, engine };
  return (
    <dl className="facts">
      <Field label="Owner" field="owner" read={detail.owner} {...shared}>
        {owner}
      </Field>
      <Field label="Listing" field="listing" read={detail.listing} {...shared}>
        {(listing) =>
          listing.listed ? (
            <>
              <p>Listed, held in contract escrow</p>
              <p>
                Price <strong className="number">{formatEther(listing.price)} ETH</strong>
              </p>
              <p>
                Seller <AddressLink address={listing.seller} />
              </p>
            </>
          ) : (
            <p>Not listed</p>
          )
        }
      </Field>
      <Field label="Original broker" field="broker" read={detail.broker} {...shared}>
        {(broker) =>
          isZero(broker) ? (
            <p>None named at mint. The 5.5% broker share of every resale goes to the treasury.</p>
          ) : (
            <>
              <p>
                <AddressLink address={broker} />
              </p>
              <p>Recorded at mint. Earns 5.5% of every resale.</p>
            </>
          )
        }
      </Field>
      {url && (
        <div>
          <dt>Explorer</dt>
          <dd>
            <a href={url} rel="noopener noreferrer">
              Piece {id} on Sepolia Etherscan
            </a>
          </dd>
        </div>
      )}
    </dl>
  );
}

function Metadata({ id, state, engine }: { id: number; state: EngineState; engine: Engine }) {
  const read = state.art.get(id)?.metadata;
  if (!read) return null;
  const ready = state.phase === 'ready';
  const dated = read.status === 'ok' ? read : read.last;
  return (
    <section className="metadata" aria-labelledby="metadata">
      <h2 id="metadata">On-chain metadata</h2>
      {read.status === 'loading' && <p>{ready ? 'Reading metadata…' : 'Not read yet'}</p>}
      {read.status === 'error' && (
        <>
          <p>
            <strong>Metadata unavailable.</strong> {read.message} The piece is still minted.
          </p>
          {ready && (
            <button type="button" className="button" onClick={() => engine.retryArt(id)}>
              Retry metadata
            </button>
          )}
        </>
      )}
      {dated && (
        <>
          {(read.status !== 'ok' || !ready) && (
            <p>
              <strong>Stale,</strong> as of block {String(dated.block)}:
            </p>
          )}
          <p>{dated.value.name}</p>
          <p>{dated.value.description}</p>
          <dl className="facts">
            {dated.value.attributes.map(({ trait, value }, index) => (
              <div key={index}>
                <dt>{trait}</dt>
                <dd>
                  <span className={value.startsWith('0x') ? 'address' : undefined}>{value}</span>
                  {trait === 'Meridian' && ' (the piece number, not the degree)'}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}

export function Piece({ id, back, state, config, engine, focus, status }: ViewProps & { id: number; back: string }) {
  const heading = useHeadingFocus(focus);
  useEffect(() => {
    engine.openDetail(id);
    const release = engine.requestArt(id, 'detail');
    return () => {
      release();
      engine.closeDetail();
    };
  }, [engine, id]);

  const lune = luneOf(id);
  const degree = degreeOf(id);
  const view = state.art.get(id);
  const known = mintStatus(state.snapshot, id);
  const step = (label: string, to: number) =>
    to >= 1 && to <= PIECE_COUNT ? (
      <a className="button" href={routeHash({ view: 'piece', id: to })}>
        {label}
      </a>
    ) : (
      <span className="button" aria-disabled="true">
        {label}
      </span>
    );

  return (
    <article className="piece">
      <div className="piece-head">
        <h1 ref={heading} tabIndex={-1}>
          Piece {id}
        </h1>
        <p>
          <LuneMark lune={lune.key} />
          Degree {degree}, {lune.name} lune
        </p>
        <Badges id={id} state={state} />
      </div>
      <div className="piece-art">
        <ArtFrame id={id} state={state} config={config} />
        {view?.phase === 'failed' && (
          <div className="art-error">
            <p>
              <strong>Image unavailable.</strong> {view.message}
            </p>
            {state.phase === 'ready' && (
              <button type="button" className="button" onClick={() => engine.retryArt(id)}>
                Retry image
              </button>
            )}
          </div>
        )}
        <DegreeRail from={degree} to={degree} />
        <nav className="piece-nav" aria-label="Pieces">
          {step('Previous piece', id - 1)}
          {step('Next piece', id + 1)}
          <a href={back}>Back to gallery</a>
        </nav>
      </div>
      <div className="piece-body">
        {known === 'minted' && <MintedFacts id={id} state={state} engine={engine} />}
        {known === 'minted' && <Metadata id={id} state={state} engine={engine} />}
        {known === 'unminted' && <p>Not minted. The image is a preview from the contract, and nobody owns it yet.</p>}
        {status}
      </div>
    </article>
  );
}

export function InvalidPiece({ navigate, focus }: { navigate: Navigate; focus: Focus }) {
  const heading = useHeadingFocus(focus);
  return (
    <div className="prose">
      <h1 ref={heading} tabIndex={-1}>
        No such piece
      </h1>
      <p>Enter a piece number from 1 to 360, or go back to the gallery.</p>
      <JumpForm navigate={navigate} />
      <p>
        <a href="#/page/1">Back to gallery</a>
      </p>
    </div>
  );
}
