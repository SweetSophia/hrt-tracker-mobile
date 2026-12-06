# MiaoTracker design system, v4 (Atmospheric Glass)

v4 adopts an Atmospheric Glass surface hierarchy while preserving Oyama's
hand-drawn icon set, local-first clinical clarity, tabular numerals, and
backup-compatible accent palettes (`terracotta`, `plum`, `teal`). Base tokens
live in `src/styles/oyama-tokens.css`, palette overrides and ambient aurora orbs
in `src/styles/palettes.css`, glass utility classes in `src/index.css`, and
animations in `src/styles/motion.css`.

## What it should feel like

Luminous clinical depth without visual noise. A fixed ambient aurora canvas
(`.atmosphere-canvas`) sits behind multi-tier frosted lenses (`.glass-track`,
`.glass-lens`, `.glass-elevated`) in both Daylight Mist (light) and Twilight
Aurora (dark) themes, paired with an explicit Reduce Transparency toggle and
`prefers-reduced-transparency` / `forced-colors` solid fallbacks. When the OS
requests either fallback, Appearance shows the switch checked and labelled
System. Clearing the OS setting restores the saved device preference. Solid
mode removes backdrop filters and the decorative canvas. WebViews without
backdrop filtering use opaque tracks, lenses, fields, and chrome.

## Colour palettes

A palette recolours the accent, the primary estimated series of the charts
(`--accent`, `--chart-line`, `--chart-band`), and the ambient aurora orbs in
light and dark. Lab markers (`--chart-lab`), comparison series (`--chart-second`),
and the dose heatmap keep their own colours. The chart line also supplies
small tooltip numerals. Check these at 4.5:1 on the composited tooltip in
each palette and mode. Black & white uses light Terracotta under a grayscale
filter. Forced colors uses the system colours directly. Other display modes
restore the saved palette.

## Rules

- **Drawn, not borrowed.** Every icon is one of ours (`components/icons`). No
  icon library, no stock glyph, no emoji in the interface.
- **Keep actions in context.** Put confirmations under the pressed row,
  open choices in place, and give full forms a page with a back link.
  Quick Log is the exception. Its native dialog lets a user log a dose
  from the sidebar or bottom action button and return to the same page.
- **Visible keyboard focus.** Draw a contrasting outline with clearance from
  the control. Fields use the accent, and clipped template controls draw
  the outline inside their edge. Explain errors in a hint below the field.
- **Sentence case, no full stop on titles.** "Log a dose", not "Log A Dose" or
  "LOG A DOSE". Group headings too (`.group-heading`, never uppercase).
- **Phrases, not dots.** Never join facts with `·` or `•`. Write "4 mg of
  estradiol valerate, injected on 23 Oct", or two short sentences.
- **Group related rows.** Place a list in a shared lens and divide the rows
  with hairlines. Repeated History day cards use a tint and border so a
  long history can scroll without a backdrop filter on each day.
- **Buttons are capsules.** Standard actions have a 44px minimum height,
  primary actions 46px, and compact `btn-sm` actions 38px.

## Icons

`components/icons/glyphs.ts` holds every glyph on a 24px grid: one ink, round
caps and joins, strokes a little off true, outlines that run a touch past
where they began. No jitter, so nothing reads as shaky, and every enclosed
space stays at least 3px across so it still reads open at a 1.75 stroke.

- Use the named components (`Plus`, `Trash`, `Calendar`…) or `<Icon name>`.
  They take `size`, `strokeWidth` (1.75 at rest, 2 for the current thing),
  `className` and `label` (only when nothing beside the icon names it).
- Every path carries `pathLength="1"`, so any stroke can be drawn on with one
  dash pattern (`.ink-draw`, `.tick-draw`).
- A glyph can have depth in its own ink: a `tint` stroke washes a shape with
  the ink at 28% (the sample in the Labs tube) and a `thin` stroke is a
  lighter line (an edge seen through glass, a glint), so it still turns
  as one colour in the active accent when it's the current tab.
- To add one, draw it in the same hand, add it to `GLYPHS`, export a
  component from `index.tsx`, and check it at 20px and 48px.
- Never a key, never a fingerprint. Passwords are `password` (a field of
  hidden characters), recovery codes `codes`, and a passkey is drawn as the
  `devices` it lives on.
- No marks radiating off a drawing to make it look special.

Doodles (`Doodle.tsx`, `DoseDoodle.tsx`…) are the larger drawings: one line
colour and a flat wash. The injection syringe alone has volume, from
`--illustration-shade`, `--illustration-deep` and a `--illustration-shine`
glint, so the one route that's a needle reads as a solid thing in the hand.

## Fields

`.input-base` and `.choice-trigger` are rounded input wells with a visible
edge. Keep field edges legible on the surrounding lens even when the field
is empty. Place `.field-label` above the field and `.field-hint` or
`.field-hint.is-error` below it.

## Prompts, forms and Quick Log

- **Quick Log.** `QuickLogSheet` opens a native modal `<dialog>` styled by
  `.crystal-sheet`. Keep the background inert, move focus into the dialog on
  open, and return focus to the launcher on dismissal. The close button,
  Escape and Android Back dismiss the dialog. Its form scrolls within the
  viewport. Preserve a visible scrim in WebViews whose `::backdrop` cannot
  inherit CSS custom properties. Reduced motion opens and closes it immediately.

- **Prompts.** `showDialog('alert' | 'confirm', …)` keeps its API, but the
  question is put into the page as a line right under the row that was
  pressed ("Delete this dose? Keep it / Delete"). A destructive confirm says
  "Keep it" and takes the focus. With nothing pressed (a sync finishing on its
  own) it floats at the top of the page. Escape, Back or the page going away
  backs out of it. A row can name itself with `data-prompt-anchor` if the
  layout would mislead the search for "the row".
- **Asking for more.** `useInlineHost(open)` gives a place under what was
  pressed for a bigger line to render into: the password prompt
  (`PasswordPrompt`), a picker opened from a button, an admin panel.
- **Choices.** `CustomSelect` is a line like a field whose options unfold in
  place under it as rows with a tick.
- **Dates.** `DateTimePicker` is a month calendar with the chosen day circled
  in ink as it's picked, and the time typed as two digits under it.
- **Pages.** Signing in, the disclaimer and adding to the plan are pages, not
  layers over the app, so the sidebar and the way back stay where they are.

## Motion

The rules: motion says what changed; one action, one motion; ink, not glow;
settle, don't bounce; reduced motion lands everything on its final frame.

| Token                | Value                               | For                                |
| -------------------- | ----------------------------------- | ---------------------------------- |
| `--duration-instant` | 90ms                                | a press (buttons scale to 0.97)    |
| `--duration-quick`   | 160ms                               | a colour change, hover             |
| `--duration-base`    | 220ms                               | a change of state, a tick          |
| `--duration-slow`    | 280ms                               | something unfolding                |
| `--duration-page`    | 340ms                               | page-duration token                |
| `--duration-ink`     | 480ms                               | a drawn stroke, e.g. the date ring |
| `--duration-sweep`   | 850ms                               | the chart line                     |
| `--ease-out`         | `cubic-bezier(0.16, 1, 0.3, 1)`     | anything that moves                |
| `--ease-page`        | `cubic-bezier(0.32, 0.72, 0, 1)`    | pages                              |
| `--ease-ink`         | `cubic-bezier(0.55, 0.05, 0.25, 1)` | a pen: slow off, steady, slow onto |

- **Pages.** `runViewMove` captures the document root, including the canvas,
  glass and navigation. The old snapshot stays opaque while the new snapshot
  dissolves over it for 180ms on push or 140ms on pop. Leave the scroller and
  navigation in that root capture so they share the composited backdrop.
  Browsers without View Transitions use a 16px entrance on the arriving page.
  Reduced motion, sibling changes, and tab selection display the destination
  immediately. Apply animated updates in acceptance order when the browser
  delivers their callbacks. An immediate destination applies any pending
  updates first so an older callback cannot take the user back to a stale page.
- **Menus.** A tab chosen in the sidebar or the bottom bar is simply there. The
  bottom bar's one motion is its tonal pill gliding to the tab that was tapped
  (`.chip-slide`); the sidebar doesn't move.
- **In place**: `.m-appear` for a line put into the page, `.disclosure` for a
  fold (grid rows 0fr to 1fr), `.chip-slide` for an indicator that follows.
- **Ink**: `.ink-draw` draws any stroke on (the calendar's ring);
  `.tick-draw` writes a tick short leg first.
- **Labels that change** (`SwapLabel`): the button keeps the longer label's
  width, both labels start right after the icon (4px from it), and the old
  label rolls up and out as the new one rolls in. A plus that means "add"
  turns into a cross (`.chev`) as its label becomes "Cancel"; a copy mark
  becomes a tick (`CopyTick`).
- **Waiting**: a busy mark only appears after 300ms and turns slowly.
- Nothing else loops, except the pixel cats.
