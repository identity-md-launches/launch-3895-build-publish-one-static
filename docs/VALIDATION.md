# Validation

The worker's own report on the final build, 25 December 2026. It is not an independent certification.

**Nothing here was run against Sepolia.** No edition address, receipt or provider was supplied. The checks that need one
are listed as pending in the [README](../README.md#checks-still-pending-until-real-values-exist).

## Commands and results

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm run build` | exit 0; `dist/` is about 330 KB |
| `npm test` | 153 passed, 0 failed |
| `npm run test:browser` | 60 passed, 0 failed: 30 in Chromium 161, 30 in Firefox 162 |
| `npm run test:evm` | 2 passed, 0 failed |
| Design probe `taste@1` on `dist/` | 16 of 16 passed |

- **Unit and engine tests** use an in-memory mock RPC and no network.
- **Browser tests** load the built `dist/` at a gateway-style subpath. Every request is answered from disk or the mock, and
  anything else is refused and recorded.
- **Local EVM test** deploys the archive's creation code to a throwaway `anvil` (Cancun rules, chain ID set to
  11155111) and reads it with the viewer's own code. All 360 real plates passed the SVG allow-list, and pieces 1, 61, 181
  and 360 matched the published SHA-256 digests. It is a simulation, not a deployment.
- In addition, real plate bytes from that local EVM were displayed by the built site in Chromium and Firefox and looked
  at. This was a one-off check. No screenshot is kept, so it cannot be mistaken for a live edition.

## What the tests cover

| Requirement | Where |
| --- | --- |
| Null or invalid config sends no chain request | `engine.test.ts`, `chain.test.ts`, `viewer.spec.ts` |
| Wrong chain, no code, wrong or unknown identity stop token reads | `engine.test.ts`, `viewer.spec.ts` |
| Supply 0, 360, failed, empty, malformed, above 360 | `engine.test.ts`, `viewer.spec.ts` |
| Pieces 0 and 361, and other invalid input | `domain.test.ts`, `viewer.spec.ts` |
| Minted, unminted and escrowed pieces | `engine.test.ts`, `viewer.spec.ts`, `edition.evm.ts` |
| Gas failure, malformed metadata or image, `svg` fallback, both calls failing | `engine.test.ts`, `viewer.spec.ts` |
| Owner, broker and listing fail and retry separately | `engine.test.ts`, `viewer.spec.ts` |
| Contradictory `NonexistentToken` restarts, then reports an inconsistency | `engine.test.ts`, `viewer.spec.ts` |
| Retries stay at block B; a lost block restarts everything | `engine.test.ts` |
| Late replies, another piece, another address, older block, lower supply | `engine.test.ts`, `viewer.spec.ts` |
| HTTP 429, `Retry-After`, timeouts, bounded backoff | `engine.test.ts`, `chain.test.ts`, `viewer.spec.ts` |
| Replies of about 94 KB and 168 KB | `chain.test.ts`; real ones in `edition.evm.ts` |
| Hostile SVG and hostile text | `chain.test.ts`, `viewer.spec.ts` |
| At most two art calls at once; never all 360 | `engine.test.ts`, `viewer.spec.ts` |
| Exact wei, explorer links | `domain.test.ts`, `viewer.spec.ts` |
| Keyboard, focus, 320px, axe | `viewer.spec.ts` |
| No test data, wallet calls or absolute URLs in `dist/` | `export.test.ts` |

## Browser evidence

In `docs/evidence/`:

- `published-gallery-390.png`, `published-gallery-1440.png`, `published-piece-1440.png`: the site as shipped, with null values.
- `MOCK-DATA-piece-1440.png`, `MOCK-DATA-gallery-390.png`: the same build with **invented test data**. The addresses,
  counts, block and grey "TEST" images are not real.

The published state made no request beyond its own files and logged no console errors.

## Better Interface review

Scope: the gallery, piece, invalid piece and about pages, in the published state and with mock data, at 320, 390, 700,
900 and 1440px.

| Domain | Coverage |
| --- | --- |
| Accessibility | Checked: semantics, keyboard, focus, live status, field errors, alt text, axe at five widths in both browsers. Not performed: screen reader session, native 200% zoom, physical touch device, forced-colors rendering |
| Layout | Checked at five widths. Right-to-left not checked; the site is English only |
| Writing | Checked from source and screenshots |
| Typography | Checked. System fonts vary by device; only this Linux machine's fallback was seen |
| Colors | Checked: token pairs computed, rendered text measured by the probe and axe. No dark theme |
| UI | Checked: hover, focus, unavailable, loading, empty, error and stale states. Motion not applicable; there is none |

Findings, all fixed and rechecked:

| Severity | Finding | Fix |
| --- | --- | --- |
| Medium | Five columns left a ragged last row of two pieces on desktop | 2, 3 or 4 columns: `.grid`, `src/styles.css:480` |
| Medium | Addresses broke onto a second line for two digits on desktop | 14px addresses: `.address`, `src/styles.css:182` |
| Medium | On a phone, "Last" wrapped alone under the other page buttons | Page count on its own row: `.pager-count`, `src/styles.css:559` |
| Medium | On a phone, lune names and number ranges split across lines in a table | `Ranges`, `src/ui/About.tsx:50` |
| Low | The filled MINTED badge looked like the primary button | Outlined badge: `.badge.minted`, `src/styles.css:365` |
| Low | The focus ring on a page heading spanned the full column | Ring fits the text: `h1`, `src/styles.css:133` |
| Low | The hidden skip link overlapped the site name in the probe | Moved off screen until focused: `.skip`, `src/styles.css:159` |

## Limitations

- **Safari is untested.** Playwright's WebKit could not start here because system libraries are missing.
- The page is empty without JavaScript, apart from a sentence saying so.
- `og:image` is a relative URL because the final address is not known. Some link previews need an absolute one.
- The SVG allow-list matches the released renderer exactly. A different renderer would show "Image unavailable" until the
  list in `src/chain/art.ts` is updated.
- A provider that rejects a call with unusual wording may be classed as a general RPC error. It is then retried a few
  times and reported as unknown.
