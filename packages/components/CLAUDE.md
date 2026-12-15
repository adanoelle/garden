# Garden Component Library - Claude Code Context

## Project Overview

Garden is a Lit-based web component library with PC-98 inspired aesthetics and a Farrow & Ball color palette. It's designed to be the UI foundation for a Tauri desktop app - an Are.na-inspired content curation tool with integrated Strudel patterns for generative audio.

## Design Philosophy

- **Are.na's minimalism** as foundation - content-forward, no visual noise
- **PC-98's intentionality** and warmth as soul - constraint as creative material
- **Two colors only** - foreground and background, warm-shifted
- **Hierarchy through size and weight**, not color proliferation

## Interaction Model

This is the core pattern for ALL interactive components:

| State | Visual | Implementation |
|-------|--------|----------------|
| Rest | Clean, minimal, hairline border only | `background: transparent; border: 1px solid var(--garden-line)` |
| Hover | A hairline box; never a fill | `box-shadow: inset 0 0 0 1px var(--garden-line)`. Something that already has a border darkens it instead (`border-color`). Text with no padding takes `outline: 1px solid var(--garden-line); outline-offset: 3px` |
| Focus | The focus ring | `outline: var(--garden-focus-ring)` |
| Current, selected, keyboard highlight | Flat fill | `background-color: var(--garden-bg-selected)` |
| Active | Solid inversion | `background-color: var(--garden-fg); color: var(--garden-bg)` |
| Pressed | Solid inversion (persists) | Same as active, but stays after release |
| Disabled | Disabled text colour, never opacity; no interactions | `color: var(--garden-fg-disabled); cursor: not-allowed` (and `border-color` where the border is ink) |

The hairline means "under the pointer"; a fill means state. Underlines are
for links that leave the app.

## Color Palette (Farrow & Ball inspired)

The ground is a toned, near-neutral paper, the same whatever the system
colour scheme or desktop palette, so images are the brightest things shown. Neutrals form
one ladder from ground to ink:

```css
--garden-bg: #cdcac4;           /* Ground: toned, near-neutral paper */
--garden-bg-hover: #c6c3bd;     /* Hover fill */
--garden-bg-subtle: #c0bdb6;    /* Placeholder fill */
--garden-bg-selected: #b6b2ab;  /* Selected item, focused control */
--garden-line: #9e9a93;         /* Hairlines: frames, dividers, borders */
--garden-fg-disabled: #85817a;  /* Disabled text, empty cells */
--garden-fg-muted: #55514c;     /* Secondary text */
--garden-fg: #23201e;           /* Ink */
--garden-signal: #7d5a0c;       /* The one signal colour, an amber: state only */
```

The user can swap the toned paper for a neutral grey ground
(`data-ground="neutral"` on the document element; see
`packages/views/src/lib/ground.ts`). `data-theme="dark"` (or `.garden-dark`)
switches to a neutral dark ground. Every ground uses the same ladder, and the
signal is amber on all of them (`#d9a441` on dark). The signal is for outlines
and marks, not running text: it is 3.8:1 on the light grounds.

## Typography

Inter (`--garden-font-ui`) for titles, labels and prose. Mono
(`--garden-font-mono`) for numbers, counts, dates, times and source lines,
and for code. Inter is bundled in `src/styles/fonts`. Hierarchy via:
- Size: `--garden-text-xs` through `--garden-text-3xl`
- Weight: 400 (normal) and 500 for titles and emphasis. No bold (700).
- Spacing: generous line-height (`--garden-leading-normal: 1.5`)

## Technical Stack

- **Lit 3.x** - Web components with reactive properties
- **TypeScript** - Strict mode enabled
- **Vite** - Dev server and build
- **Shadow DOM** - Encapsulation, CSS custom properties pierce through
- **Strudel** - Optional peer dependency for `<garden-block>` audio component

## File Structure

```
src/
├── GardenElement.ts    # Base class - extend this for all components
├── index.ts            # Public exports
├── components/
│   ├── garden-button.ts
│   └── (future components)
└── styles/
    └── tokens.css      # Design tokens - import in HTML, vars available globally
demo/
└── index.html          # Component showcase, run with `pnpm dev`
```

## Component Architecture

All components extend `GardenElement`:

```typescript
import { html, css, CSSResultGroup } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { GardenElement } from '../GardenElement.js';

@customElement('garden-example')
export class GardenExample extends GardenElement {
  static override styles: CSSResultGroup = [
    GardenElement.sharedStyles,
    css`
      /* Component-specific styles */
    `
  ];

  @property({ reflect: true })
  variant: 'default' | 'ghost' = 'default';

  override render() {
    return html`...`;
  }
}
```

Key patterns:
- Always include `GardenElement.sharedStyles` first
- Use `reflect: true` for attributes that affect styling
- Emit events via `this.emit('eventname', detail)` - auto-prefixes with `garden:`
- Access theme via `this.getTheme()` if needed

## Current Components

### `<garden-button>`

Variants: `default`, `ghost`, `solid`
Sizes: `sm`, `md`, `lg`
States: `disabled`, `pressed`, `full`

```html
<garden-button variant="ghost" size="lg" pressed>Label</garden-button>
```

## Planned Components

1. **`<garden-input>`** - Text input with same interaction model
2. **`<garden-card>`** - Content container
3. **`<garden-block>`** - Strudel-enabled code block for live-coding patterns

## Development Workflow

```bash
pnpm dev         # Start Vite dev server
pnpm build       # Build library to dist/
```

Demo page at `http://localhost:5173/demo/index.html`

> **Note:** For workspace-level commands and architecture context, see the root `CLAUDE.md`.

## Design Decisions to Preserve

1. **No gradients or textures** - Flat colors only
2. **No rounded corners** - `border-radius: 0`. The one exception is the pair of ground discs in the header.
3. **No shadows** - Depth via hairlines and the grey ladder
4. **One signal colour** - `--garden-signal` marks state (selected, gathered); never decoration
5. **Hairlines** - Frames and dividers are `1px solid var(--garden-line)`, including the one around the whole application
6. **Transitions are fast** - 100-200ms, `ease-out` curve

## Common Tasks

### Adding a new component
1. Create `src/components/garden-{name}.ts`
2. Extend `GardenElement`
3. Export from `src/index.ts`
4. Add demo section in `demo/index.html`

### Testing dark mode
Click "toggle theme" in demo, or add `data-theme="dark"` to `<html>`.
