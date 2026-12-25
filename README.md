# WWD2 Sepolia viewer

A static, read-only gallery for *What World — The Perfect Sphere of the Trinity* (WWD2, 360 pieces),
Custom Submission #0 to Proof House Drop 002.

**It is not connected to a contract.** No Sepolia edition address exists in the supplied evidence, so
`config.json` ships with null values. The site says "Deployment not configured", shows empty frames and sends
nothing to any chain. This is a website shell, not a Sepolia deployment.

## Install, preview, rebuild

Needs Node 22.12 or newer.

```sh
npm ci
npm run dev        # development server
npm run build      # typecheck, then write dist/
npm run preview    # serve the built dist/
```

`dist/` is the finished export. All its URLs are relative and all routes use the hash, so it works on any static
host or gateway subpath. It must be served over HTTP; opening `index.html` as a file does not work.

## Connect a deployment

Edit **`public/config.json`**. The build copies it to `dist/config.json`, which the page reads when it loads.

```json
{
  "chainId": 11155111,
  "contractAddress": null,
  "rpcUrl": null
}
```

| Key | Set it to |
| --- | --- |
| `chainId` | Leave it at `11155111`. Anything else is refused. |
| `contractAddress` | The verified Sepolia address of the released `WhatWorldEdition`. A wrong EIP-55 checksum or the zero address is refused. |
| `rpcUrl` | A public `https://` Sepolia JSON-RPC endpoint that browsers may call. Every visitor can read it, so never use a secret URL. |

1. Set both values.
2. Run `npm run build`.
3. Run the checks below against the live contract.
4. Publish the whole `dist/` folder in place of the old one.

If either value is missing or invalid, the site stays in the "Deployment not configured" state and names the problem.

`test/unit` asserts that the shipped values are null. Update the two "null configuration" tests
(`test/unit/chain.test.ts`, `test/unit/export.test.ts`) in the same change that sets real ones. The first browser
test covers the null state and needs the same change.

### Checks still pending until real values exist

None of these has been run. The mock tests do not stand in for them.

- [ ] The endpoint answers browser requests: CORS allows a `POST` with `content-type: application/json`.
- [ ] `eth_chainId` is `11155111`, and code and identity match at one block.
- [ ] The endpoint serves state at that block for as long as a visitor browses. If it stops, the viewer starts again at a new block.
- [ ] `eth_call` accepts 30,000,000 gas for `tokenURI`. If it does not, minted pieces show METADATA UNAVAILABLE and the image comes from `svg`.
- [ ] `eth_call` accepts 16,777,216 gas for `svg`. Without this there is no art.
- [ ] Replies of about 94 KB (`svg`) and 168 KB (`tokenURI`) are not cut off or refused.
- [ ] A gallery page loads without lasting HTTP 429 replies.
- [ ] SHA-256 of `svg(1)` is `1405d444736442ee21c2ef35e7cb7efa1ceb9fdddb7087b7c0444a77d225a0e8`. Pieces 61, 181 and 360 are listed in `test/local-evm/edition.evm.ts`.
- [ ] Explorer links open the right contract, a minted piece, and owner, seller and broker addresses that match transaction receipts.

## How it reads the chain

1. `eth_chainId`, then one `eth_blockNumber`. That block, B, is used for every later read and every retry.
2. `eth_getCode`, then name, symbol, maximum supply, price and both ERC-721 interfaces. A mismatch stops all token reads.
3. `totalSupply`. Only this decides minted or unminted. If it fails, the status is unknown.
4. Art for pieces near the viewport, at most two calls at a time. The piece page also reads the owner, original broker and listing, each on its own.

If B can no longer be served, or a read contradicts the supply, everything starts again at a new block, at most twice
in a row. SVGs must pass an allow-list and are shown only as `data:` images in `img` elements.

| Path | Contents |
| --- | --- |
| `src/chain/` | Config, ABI decoding, SVG checks, JSON-RPC client and the read engine |
| `src/domain/` | Pieces, degrees, lunes, routes, exact ETH |
| `src/ui/`, `src/styles.css` | Interface; see [DESIGN.md](DESIGN.md) |
| `abi/WhatWorldEdition.abi.json` | ABI from the verified archive, used by tests to check every selector |
| `test/support/mock-rpc.ts` | Invented test data. Never imported by the site |

## Tests

```sh
npm run typecheck
npm test                                                    # unit and engine tests, offline
npx playwright install chromium firefox                     # once; needs a network
npm run test:browser                                        # dist/ in real browsers, offline
EDITION_SOURCE=/path/to/extracted/archive npm run test:evm  # optional; needs Foundry's anvil
```

`npm test` and `test:browser` also check `dist/`, so build first.

| Check | Result on the final build |
| --- | --- |
| `npm run build` (includes the typecheck) | passed |
| `npm test` | 153 passed, 0 failed |
| `npm run test:browser` (Chromium and Firefox) | 60 passed, 0 failed |
| `npm run test:evm` (real bytecode on a local EVM, not Sepolia) | 2 passed, 0 failed |

Coverage, review findings and limitations are in [docs/VALIDATION.md](docs/VALIDATION.md).

## Sources

- Contract release: [goal-3891-build-test-sepolia-chainid](https://github.com/identity-md-launches/goal-3891-build-test-sepolia-chainid/tree/2f33ee6ba061831a865de12f9b8455b5e826e492),
  revision `2f33ee6ba061831a865de12f9b8455b5e826e492`. The archive (236,178 bytes) matched SHA-256
  `4e41d7ad0ca027e1cfd19f025dacfe06f71ebc564c823a30c7969c598a405e96`.
- Artwork: [original submission](https://pds.ein.place/drop/what-world-002/). This repository contains none of it.
