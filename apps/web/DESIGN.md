# Dogear design system

The web app follows Apple's interface conventions — layered semantic colour,
size-specific typography, translucent materials, and spring-driven motion —
with the neutral palette warmed toward paper so Dogear still looks like
itself. This document records the reasoning, so the values can be defended
rather than guessed at next time.

Nothing in a component should hard-code a colour, radius, shadow, or duration.
If a value isn't in `tailwind.config.js` or `styles.css`, it probably belongs
there.

## Colour

Tokens are semantic, never literal — `bg-surface`, not `bg-white`. They come
in four families, each with a light and dark value in `styles.css`:

| Family | Tokens | Use |
| --- | --- | --- |
| Backgrounds | `bg`, `grouped`, `surface`, `surface-2` | Page, grouped page, cards/sheets |
| Labels | `label`, `label-2`, `label-3`, `label-4` | Text, in descending prominence |
| Fills | `fill-1` … `fill-4` | Control backgrounds, in descending prominence |
| Separators | `separator`, `separator-opaque` | Hairlines |

Accent is `tint` (amber), with `tint-fg` for text on it. Status colours are
`danger` and `success`.

**The accent is contrast-tuned per theme, not one colour.** Light mode uses
amber-700 (4.9:1 on white, so it is safe for text *and* for filled buttons);
dark mode uses amber-500, which would fail on white but reads correctly on a
dark surface.

### The reading surface is a separate colour system

The reader has its own themes (paper, sepia, gray, night) that are set
**independently of the app's light/dark setting**. A control coloured from app
tokens can therefore land on a page it was never designed against — a light
app theme puts dark-grey label text on a night page, which is unreadable.

So the reader defines its own variables on its root (`--reader-bg`,
`--reader-chrome`, `--reader-accent`, `--reader-hover`), and everything that
sits on the reading surface uses those:

- reader toolbar controls → `tone="inherit"` + the `.reader-control` class
- article links, blockquotes, translations → `var(--reader-accent, …)`
- thread links and the progress indicator → `--reader-accent`

The reader also defines `--reader-muted`, `--reader-faint`, `--reader-hairline`
and `--reader-fill`, which `.dogear-article` uses (with app tokens as
fallback) for blockquotes, captions, code blocks, rules and translations. An
app token anywhere inside `.dogear-article` is a bug: a quote coloured with
`--label-2` rendered near-white on the cream page whenever the app was dark.

Every reading theme carries a full text hierarchy, and each tier must clear
AA against its own page. Sepia's ink is deeper than the conventional brown
for exactly this reason — at `#4a3b27` the page tops out around 8:1, leaving
no room for a muted *and* a caption tier without one dropping below 4.5:1.

App-level surfaces that merely *float above* the reader (the Aa popover, the
translation card) keep app tokens, because they are their own surfaces.

## Typography

Tracking is **size-specific — never one value for every size.** Large text
reads too loose as it grows and wants negative tracking; small text wants a
touch of positive. Leading tightens as size grows. The scale is defined once
in `tailwind.config.js` as `text-large-title` … `text-caption-2`, each
bundling size + leading + tracking + weight, so hierarchy comes from a named
step rather than ad-hoc numbers.

Build hierarchy from **weight and size together** — the config exposes SF's
intermediate weights (450/550/650) so emphasis doesn't always cost more space.

Spacing is rem-based so a larger system text size scales the layout with it
rather than breaking it.

## Materials and depth

Chrome is translucent and content scrolls *under* it, so it floats rather than
consuming a fixed strip. Weight encodes hierarchy: `.material-thick` for large
surfaces (command palette), `.material-bar` for toolbars, `.material-thin` for
small floating controls. **Never stack two light materials** — legibility
collapses.

Separators are earned, not decorative: the library's header hairline only
appears once content is actually behind it.

Text over a material takes the `.vibrant` treatment (slightly heavier, a touch
more tracking) because the backdrop behind it keeps moving.

One trap worth remembering: an **inset** hairline is painted over by any child
with an opaque background. List rows use a real `border-b` for that reason.

## Motion

All of it lives in `src/lib/motion.ts`. Anything a user can touch animates
with a **spring**, never a fixed-duration curve, because a spring starts from
the value currently on screen — so an animation can be grabbed and reversed
mid-flight, and a gesture's release velocity can be handed straight to it.

Springs are parameterised as Apple's designers think about them:

- **`response`** — seconds to approach the target. Lower is snappier. *Not* a duration.
- **`damping`** — damping ratio. `1` is critically damped (no overshoot); below 1 bounces.

House springs (`SPRING`):

| Name | response | damping | Use |
| --- | --- | --- | --- |
| `snappy` | 0.28 | 1.0 | Presses, toggles, the segmented pill |
| `ui` | 0.4 | 1.0 | Default for appearing, moving, resizing |
| `gentle` | 0.55 | 1.0 | Large, calm repositioning |
| `sheet` | 0.32 | 0.86 | Sheets and drawers |
| `flick` | 0.4 | 0.8 | Momentum landings |

**Bounce is earned.** Default to critically damped; add overshoot only when
the gesture itself carried momentum. Overshoot on a menu that merely appeared
feels wrong.

Rules the implementation follows:

- Feedback happens on **pointer-down**, never on release.
- Drags track the finger **1:1**, with `rubberband()` resistance past a boundary rather than a dead stop.
- A flick lands where the momentum was **going** (`project()`), not where the finger stopped.
- Release velocity is handed to the spring, so there is no seam between drag and animation.
- X and Y get **independent springs** — one spring over a 2D distance desyncs.
- Surfaces enter and exit along the **same path**; popovers scale out of their trigger.

Reduced motion is handled in `Spring.set()`: springs land immediately instead
of animating. It is not "no feedback" — the fill and colour changes remain.

**`Spring.dispose()` stops the animation but never tears down `onRest`.**
React StrictMode runs effects mount → cleanup → mount in development, so a
cleanup that clears callbacks leaves the spring permanently unable to report
that it settled. `usePresence` depends on that callback to unmount, so
clearing it left every layer mounted with its full-screen click-catcher in
place — the whole page stopped responding to clicks after opening any
popover. `usePresence` additionally enforces the invariant directly: closed,
settled and still mounted is never allowed to persist.

Test note: verify layers with **real mouse clicks at coordinates**, never
`element.click()`. A synthetic click dispatches straight at the node and
bypasses hit-testing, so it cannot detect an overlay swallowing input — which
is why a production-only, synthetic-click suite missed this entirely.

## Controls

`components/ui/Controls.tsx` provides `Button`, `IconButton`,
`SegmentedControl` and `Switch`. Interactive targets are at least 44px, with
`IconButton` keeping a 44px hit area around a smaller glyph.

**Every colour a button needs is a variant** (`plain-danger`, `plain-muted`, …)
rather than a `className` override. Two competing text-colour utilities resolve
by stylesheet order, not by the order they appear in the class string, so an
override silently loses — which is exactly how destructive actions ended up
rendering in the accent colour.

## Gestures, and how they avoid each other

Three horizontal gestures share the same screen, so each has a rule that
keeps it out of the others' way:

| Gesture | Where it starts | What it does |
| --- | --- | --- |
| Page navigation | within `EDGE_SWIPE_ZONE` (26px) of the left or right edge | back / forward |
| Row actions | anywhere else on a library row | favourite / archive / delete |
| Sheet dismissal | on the sheet itself | closes it |

Starting at the *edge* is what separates page navigation from row swipes —
the same disambiguation the platform uses. `useDrag` takes a `canStart`
predicate so a row can decline gestures beginning in the edge strip, and the
page gesture suspends entirely while the navigation drawer is open, because
the drawer already owns the left edge.

Page swipes are **touch only**: a mouse already has browser-level
back/forward, and claiming horizontal mouse drags would break text selection.
Vertical intent always wins — if the finger moves more vertically than
horizontally, the gesture is abandoned so the page scrolls.

**Momentum projection uses a snappier deceleration (0.99) than scroll
momentum (0.998).** The scroll constant is tuned for coasting a long
distance and projects roughly 330px from a casual 60px flick, which made a
hesitant nudge at the edge navigate away. Navigation is a discrete,
disruptive commit, so it should take a gesture that means it — while a short
but decisive flick still commits, because momentum is intent.

If there is no history to move to, the URL will not change; the page springs
back rather than pretending something happened.

## Two affordances for the same action

Some actions need a touch gesture *and* a pointer control, because neither
works everywhere:

**Library rows** carry swipe actions (favourite left, archive/delete right)
for touch, plus a small action cluster that fades in on hover or focus for
pointer and keyboard. Space for the cluster is *reserved* at `md`+ rather
than revealed, so nothing reflows when the pointer enters a row, and the
cluster needs no gradient backdrop — one would paint over the row's hover
wash and read as a smear. The swipe buttons leave the tab order while hidden
(`tabIndex={-1}`) so the cluster is the single keyboard path.

Swipe alone is not enough: it is invisible with a mouse. That is how the
delete control went missing in the first redesign.

**Highlights** are painted with the CSS Custom Highlight API, so they are not
elements and cannot receive clicks. Tapping one is implemented by hit-testing
the point against each annotation's `Range.getClientRects()` — plural,
because a highlight spanning several lines produces one rect per line. Pointer
moves run the same test (throttled to one per frame, skipped when there are
no highlights) purely to switch the cursor to `pointer`, since an affordance
nobody can see is an affordance nobody uses.

## Layers

`components/ui/Layer.tsx` presents modals, sheets, side panels and popovers.
Each traps focus while open, restores it on close, closes on Escape, and locks
background scroll. Sheets and panels can be dragged away, with momentum
deciding whether they dismiss or spring back.

`backdrop` states the layer's relationship to the page:

- `dim` — a modal task; darken and block
- `catch` — invisible click-away, for light-dismiss popovers
- `none` — a parallel panel that deliberately does not interrupt (the desktop annotations panel)

Two details worth keeping:

- A layer only restores focus if it still **owns** focus. When one layer opens another, the first layer's exit animation outlives the second's mount, and restoring unconditionally yanks focus out of the new dialog.
- Focus goes to the **surface**, not its first control, so a navigation drawer doesn't open with a ring drawn around its logo. A dialog that wants a specific control focused says so with `autoFocus` on that control.

## Accessibility

Three user preferences are honoured in `styles.css`, and all three are
verified rather than assumed:

- `prefers-reduced-motion` — springs land immediately; CSS motion becomes a short cross-fade
- `prefers-reduced-transparency` — materials go solid, scrims deepen
- `prefers-contrast: more` — labels, separators and fills strengthen; materials go solid

Theme changes ease rather than jumping, since an abrupt full-page brightness
change is exactly what these users are protected from.

## Icons

`components/ui/Icon.tsx` — one 24×24 grid, one stroke weight. Emoji were
removed because they ignore font weight, render differently on every platform,
and can't take the current colour, so they never sit optically level with the
text beside them.
