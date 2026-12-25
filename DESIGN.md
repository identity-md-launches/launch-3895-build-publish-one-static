# Design

Describes the site as built. All styles are in `src/styles.css`; components are in `src/ui/`.

## Overview

An art gallery for people who want to look at a piece and know exactly what is verified about it. The interface is
neutral so the plates, which are dense and colourful, carry the colour. Text sits beside art, never on it.

One visual idea repeats: the **degree rail**, a line from 0 to 359 degrees in the three lune colours with the part on
screen marked. It appears above the gallery grid and under each piece.

The product is the grid. The gallery opens with a short title, the status panel and the controls, and the first row of
frames is on the first screen at 390px.

## Colors

Primitives (`--gray-*`, `--emerald`, `--cobalt`, `--magenta`, `--red`) are defined once in `:root`. Rules use the roles:

| Role | Value | Use |
| --- | --- | --- |
| `--bg-page` | `#f5f6f7` | Page |
| `--bg-surface` | `#ffffff` | Status panel, buttons, fields, badges, code |
| `--bg-art` | `#e9ebed` | Empty art frame, button hover |
| `--line` | `#d3d7da` | Dividers, panel border, unavailable buttons |
| `--line-control` | `#7a8188` | Button, field and badge borders; focus ring on headings |
| `--text` | `#15181b` | Text, rail marker |
| `--text-quiet` | `#4f565d` | Secondary text, labels |
| `--text-error` | `#a12b1c` | Failed status, field errors, METADATA UNAVAILABLE |
| `--action`, `--action-text` | `#15181b`, `#ffffff` | The one filled button |
| `--focus` | `#15181b` | Focus ring on controls |
| `--lune-turtle` | `#0f7a55` | Turtle |
| `--lune-hat` | `#2350b8` | Hat |
| `--lune-spook` | `#b3267a` | Spook |

Lune colours identify a lune and nothing else, and the name is always written beside them. Interactive elements are
neutral. There is no dark theme.

Contrast computed from the token pairs: text on page 16.47, quiet text on page 6.88, quiet text on an empty frame 6.23,
error on surface 7.30, error on page 6.74, button text 17.82, control border on surface 3.95 and on page 3.65.

## Typography

One system sans stack (`system-ui` first) and `ui-monospace` for code only. No font files. Weights 400 and 600.

| Token | Size | Use |
| --- | --- | --- |
| `--size-title` | 36px | `h1`, line height 1.1, tracking -0.03em |
| `--size-heading` | 20px | `h2`, line height 1.25, tracking -0.01em |
| `--size-body` | 16px | Text, buttons and fields, line height 1.5 |
| `--size-small` | 14px | Labels, badges, card details, addresses, code, footer |

Numbers use tabular figures. Addresses are always shown in full and may wrap. Reading pages (`.prose`) stop at 40rem.
Status words set by the brief (MINTED, UNMINTED PREVIEW, METADATA UNAVAILABLE) are in capitals; everything else is in
sentence case.

## Layout

Spacing tokens are `--space-1` to `--space-12` (4, 8, 12, 16, 24, 32, 48px). The content column is at most 78rem with
16px side margins or the safe area.

| Width | Gallery | Piece page |
| --- | --- | --- |
| Below 42rem | 2 columns; pages turn from the pager below the grid, with its count on its own row | One column: title, art, facts, status |
| 42rem and up | 3 columns; a second pager above the grid | Same |
| 54rem and up | 4 columns; the status panel moves beside the title | Art on the left, 26rem of facts on the right |

Two, three and four columns all divide a page of 12, so the last row is always full. On wide screens the art is sized
from the viewport height so the plate and the links under it fit on one screen.

Checked in a browser at 320, 390, 700, 900 and 1440px with no horizontal scroll.

## Elevation and depth

Flat. There are no shadows for depth and nothing overlaps. Panels use a 1px `--line` border. Art frames have a 1px
outline of 10% black, drawn inside the edge. The selected lune filter has a 2px underline.

## Shapes

`--radius` (4px) on buttons, fields, panels and badges. Art frames are square-cornered and always 4:5. Lune marks are
10px dots.

## Components

| Component | Source | Notes |
| --- | --- | --- |
| Status panel | `StatusPanel.tsx`, `.status` | One heading that states the situation, one sentence, then actions. `.failed` colours the heading. Handles unconfigured, checking, ready, failed and stale. |
| Art frame | `ArtFrame` in `shared.tsx`, `.frame` | The only place art is drawn. Text replaces the image while it is empty, loading or unavailable. |
| Badges | `Badges` in `shared.tsx`, `.badge` | Below the art. Solid border for minted, dashed for unminted, red for unavailable metadata. The words carry the meaning. |
| Card | `Card` in `Gallery.tsx`, `.card` | A link holding the frame, piece and degree. Badges and Retry sit outside the link. |
| Pager | `Pager` in `Gallery.tsx`, `.pager` | Unavailable buttons use `aria-disabled`, so they keep focus at the first and last page. |
| Jump form | `JumpForm` in `shared.tsx`, `.jump` | Validates on submit, shows the error under the field and returns focus to it. |
| Degree rail | `DegreeRail` in `shared.tsx`, `.rail` | Hidden from assistive technology; the same range is written beside it. |
| Facts | `.facts` | Label and value pairs. `Field` in `Piece.tsx` adds loading, unknown, retry and stale states per value. |
| Button | `.button`, `.button.primary` | At least 44px high. One primary button per view. |
| Address | `AddressLink` in `shared.tsx` | Links to Sepolia Etherscan only for a valid nonzero address. |

**Focus.** Controls get a 2px dark ring with a 3px offset. After navigation, focus moves to the new page's heading, which
gets a grey ring. Going back from a piece returns focus to its card.

**Keyboard.** Left and right arrows turn pages or pieces. With a card focused, arrow keys, Home and End move between
cards and continue onto the next page.

**Motion.** There is none.

## Do and don't

- Use the role tokens, never a primitive or a raw value.
- Keep badges, buttons and text off the art.
- Show unknown as unknown. Give anything read earlier the word "Stale" and its block.
- Keep the filled button for one action per view.
- Do not use a lune colour for a link, a status or decoration.
- Do not put placeholder pictures in an empty frame.

To add a page: add a route in `src/domain/router.ts`, render it in `App.tsx`, wrap it in `.prose`, and give its `h1`
`tabIndex={-1}` and the ref from `useHeadingFocus`.
