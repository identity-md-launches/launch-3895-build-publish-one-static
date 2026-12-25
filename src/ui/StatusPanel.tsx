import type { ConfigResult } from '../chain/config.ts';
import type { Engine, EngineState } from '../chain/engine.ts';
import { AddressLink } from './shared.tsx';

interface Props {
  state: EngineState;
  config: ConfigResult | null;
  engine: Engine;
}

const supplyText = (supply: number) =>
  supply === 0 ? 'No pieces minted yet (0 / 360)' : `${supply} / 360 minted`;

function Unconfigured({ problems }: { problems: string[] }) {
  const onlyUnset = problems.every((problem) => problem.endsWith('is not set.'));
  return (
    <section className="status" aria-label="Status">
      <h2>Deployment not configured</h2>
      {onlyUnset ? (
        <p>The edition has no Sepolia address here yet, so there is no art or mint count to show.</p>
      ) : (
        <ul>
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <p>
        <a href="#/about">How to connect a deployment</a>
      </p>
    </section>
  );
}

export function StatusPanel({ state, config, engine }: Props) {
  if (!config) {
    return (
      <section className="status" aria-label="Status">
        <h2>Reading the configuration…</h2>
      </section>
    );
  }
  if (config.status === 'unconfigured') return <Unconfigured problems={config.problems} />;

  const { phase, fault, snapshot, step, deployment } = state;
  const busy = phase === 'checking';
  const title = fault?.title ?? (phase === 'ready' && snapshot ? supplyText(snapshot.supply) : `${step || 'Checking Sepolia'}…`);
  return (
    <section className={fault ? 'status failed' : 'status'} aria-label="Status">
      <h2>{title}</h2>
      {fault && <p>{fault.message}</p>}
      {snapshot && phase === 'ready' && <p>As of Sepolia block {String(snapshot.block)}.</p>}
      {snapshot && phase !== 'ready' && (
        <p>
          <strong>Stale:</strong> {supplyText(snapshot.supply)}, as of block {String(snapshot.block)}.
        </p>
      )}
      {deployment && fault?.code !== 'wrong-chain' && (
        <p>
          Contract <AddressLink address={deployment.address} />
        </p>
      )}
      <div className="actions">
        {fault?.block !== undefined && (
          <button type="button" className="button" onClick={() => engine.retry()}>
            Retry at block {String(fault.block)}
          </button>
        )}
        <button
          type="button"
          className="button"
          aria-disabled={busy || undefined}
          onClick={() => !busy && engine.refresh()}
        >
          Refresh at a new block
        </button>
      </div>
    </section>
  );
}
