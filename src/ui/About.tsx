import { Fragment } from 'react';
import { LUNES } from '../domain/pieces.ts';
import type { Focus } from './App.tsx';
import { ARTWORK_URL, SOURCE_URL } from './links.ts';
import { LuneMark, useHeadingFocus } from './shared.tsx';

type Share = [name: string, bps: number, note: string];

const MINT: Share[] = [
  ['Infrastructure', 5300, 'Sent directly'],
  ['Original broker', 2000, 'Sent directly, or to the treasury if no broker is named'],
  ['Original broker', 1500, 'Ledger credit, or BUYBACK credit if no broker is named'],
  ['Ops', 500, 'Sent directly'],
  ['BUYBACK', 500, 'Ledger credit'],
  ['Artist', 200, 'Sent directly'],
];

const RESALE: Share[] = [
  ['Seller', 9000, 'Sent directly'],
  ['Original broker', 550, 'Sent directly, or to the treasury if none was named at mint'],
  ['Buyer’s broker', 250, 'Ledger credit, or BUYBACK credit if the buyer names none'],
  ['Artist', 200, 'Sent directly'],
];

function Split({ caption, rows }: { caption: string; rows: Share[] }) {
  return (
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Share</th>
          <th scope="col">Percent</th>
          <th scope="col">How it is paid</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, bps, note]) => (
          <tr key={name + bps}>
            <th scope="row">{name}</th>
            <td className="number">{bps / 100}%</td>
            <td>{note}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Keeps each range such as 300–359 on one line. */
function Ranges({ text }: { text: string }) {
  return text.split(' and ').map((range, index) => (
    <Fragment key={range}>
      {index > 0 && ' and '}
      <span className="nowrap">{range}</span>
    </Fragment>
  ));
}

const LABELS: [term: string, meaning: string][] = [
  ['Minted', 'The supply read at the block shown includes this piece.'],
  ['Unminted preview', 'The supply does not include it yet. The contract can already draw it, but nobody owns it.'],
  ['Mint status unknown', 'The supply could not be read. This never means zero or unminted.'],
  ['Metadata unavailable', 'The piece is minted, but its metadata could not be read. The image came from a smaller call.'],
  ['Stale', 'Read successfully at the earlier block named beside it, and not confirmed since.'],
];

export function About({ focus }: { focus: Focus }) {
  const heading = useHeadingFocus(focus);
  return (
    <div className="prose">
      <h1 ref={heading} tabIndex={-1}>
        About this viewer
      </h1>
      <p>
        This site shows <cite>What World — The Perfect Sphere of the Trinity</cite> (WWD2), an edition of 360 pieces
        with a mint price of 0.12 Sepolia ETH. The contract draws every image itself, so all art here is read from the
        contract and none is stored on this site. Sepolia is a test network, and its ETH has no market value.
      </p>
      <p>
        See the{' '}
        <a href={ARTWORK_URL} rel="noopener noreferrer">
          original submission
        </a>{' '}
        for the artwork, and the{' '}
        <a href={SOURCE_URL} rel="noopener noreferrer">
          released contract code
        </a>{' '}
        this viewer was written against.
      </p>

      <h2>Connect a deployment</h2>
      <p>
        The site reads <code>config.json</code>, next to <code>index.html</code>. It sends nothing to any chain until
        both missing values are set and valid.
      </p>
      <pre>
        <code>{`{
  "chainId": 11155111,
  "contractAddress": null,
  "rpcUrl": null
}`}</code>
      </pre>
      <ol>
        <li>
          In the source, open <code>public/config.json</code>.
        </li>
        <li>
          Set <code>contractAddress</code> to the verified Sepolia address of the edition.
        </li>
        <li>
          Set <code>rpcUrl</code> to a public <code>https://</code> Sepolia endpoint that accepts browser requests.
          Every visitor can read this value, so never use a secret one.
        </li>
        <li>
          Leave <code>chainId</code> as it is. Rebuild, then publish the new <code>dist</code> folder.
        </li>
      </ol>
      <p>The README lists the checks to run against the live contract before you publish.</p>

      <h2>Piece, degree and lune</h2>
      <p>
        Pieces count from 1 and degrees from 0, so piece 61 is at degree 60. The metadata trait called Meridian holds
        the piece number, not the degree. The sphere is divided into three lunes of 120 degrees each.
      </p>
      <table>
        <caption>The three lunes</caption>
        <thead>
          <tr>
            <th scope="col">Lune</th>
            <th scope="col">Degrees</th>
            <th scope="col">Pieces</th>
          </tr>
        </thead>
        <tbody>
          {LUNES.map((lune) => (
            <tr key={lune.key}>
              <th scope="row" className="nowrap">
                <LuneMark lune={lune.key} />
                {lune.name}
              </th>
              <td className="number">
                <Ranges text={lune.degrees} />
              </td>
              <td className="number">
                <Ranges text={lune.pieces} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>What the labels mean</h2>
      <dl className="facts">
        {LABELS.map(([term, meaning]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>

      <h2>Where the money goes</h2>
      <p>The contract splits every mint and resale payment. Ordinary transfers pay nothing.</p>
      <Split caption="Mint, 0.12 ETH" rows={MINT} />
      <Split caption="Resale" rows={RESALE} />
      <p>
        A listed piece is held by the contract until it sells or its seller takes it back. Prices are multiples of
        10,000 wei, so every split is exact.
      </p>
      <p>
        A ledger credit is a balance recorded inside the contract. BUYBACK credit can later be sent to a burner address,
        and buying and burning tokens there is a separate step. Neither a credit nor ETH received by the burner shows
        that a buyback or a burn has happened. This site reports neither.
      </p>
    </div>
  );
}
