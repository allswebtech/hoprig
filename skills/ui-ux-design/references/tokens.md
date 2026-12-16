# Tokens

The values live in the theme file of the project's stack; components use tokens, never raw values. Start from what
the project has and add a token only when a screen needs it.

## The set

| Token | For | Rule |
|---|---|---|
| `color-bg`, `color-surface` | the page; cards, panels, menus | surface told apart from bg by tone or a border |
| `color-text`, `color-text-muted` | body text; secondary text | both 4.5:1 on bg and on surface |
| `color-border` | edges, dividers | 3:1 where it is the only edge of a control |
| `color-primary`, `color-on-primary` | the main action; its label | label 4.5:1 on primary |
| `color-focus` | the focus ring | 3:1 against what is next to it |
| `color-success`, `color-warning`, `color-danger` (each with `on-`) | states | never the only sign: add an icon or words |
| `font-heading`, `font-body` | the families | licence allows use in the product |
| `text-xs` to `text-2xl` | 5 to 7 sizes | body 16px; a ratio of 1.2 to 1.25 (12, 14, 16, 20, 24, 30) |
| `leading-tight`, `leading-normal` | line heights | about 1.2 for headings, 1.5 for body |
| `space-1` to `space-8` | gaps and padding | steps of 4px (4, 8, 12, 16, 24, 32, 48, 64) |
| `radius-sm`, `radius-md`, `radius-full` | corners | one radius per level, the same everywhere |
| `shadow-1`, `shadow-2` | raised parts | only for what floats (menus, dialogs) |
| `duration-fast`, `duration-normal`, `ease-out` | motion | 150 and 250 ms; 0 when reduced motion is asked |

A dark theme is a second set of the same colour tokens, not the light values turned around: compute every pair
again.

In other stacks, the same names: CSS variables on `:root` with a dark set under the product's dark selector;
Tailwind's theme (`@theme`, or `theme.extend` before version 4); Flutter's `ColorScheme` and `TextTheme` in a light
and a dark `ThemeData`; one theme object in React Native; colour assets with light and dark appearances in SwiftUI;
`MaterialTheme` colour scheme, typography and shapes in Jetpack Compose.

## Contrast
Compute it, never judge it by eye. For each channel of a colour, from 0 to 1: `c <= 0.04045 ? c / 12.92 :
((c + 0.055) / 1.055) ** 2.4`. Luminance `L = 0.2126 R + 0.7152 G + 0.0722 B`. Ratio `(L1 + 0.05) / (L2 + 0.05)`,
the lighter colour as L1. A colour that is partly transparent is computed as it shows over its background.

## Fonts
- Read the licence of each family: the SIL Open Font License and Apache 2.0 allow use in any product; any other
  licence, read it before use. Keep the licence file beside the font files.
- Serve the fonts from the product, only the weights in use, with `font-display: swap` and a fallback of similar
  width.
- One family in two or three weights fits most products. Two families: clearly different (a serif for headings and
  a sans-serif for body, or a display face and a plain text face), with a similar x-height.

## States
| Component | default | hover | focus | pressed | disabled | loading | error | selected |

- Focus: a ring of 2px in `color-focus`, offset from the part, on keyboard focus (`:focus-visible` on the web);
  never removed.
- Disabled: less emphasis and no action, its label still readable; say why nearby when it is not obvious.
- Loading: a skeleton where content will come; in a pressed button, a spinner and the button's width kept. Nothing
  moves when the content arrives.
- Error: colour together with an icon or words.
