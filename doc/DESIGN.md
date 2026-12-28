# DevLog

Technical, monospaced, terminal-inspired.

## Overview

DevLog is a dark-mode design system built for developer blogs and technical writing platforms. It channels the aesthetic of a well-configured terminal — green on dark, monospaced headings, and soft glowing accents that feel like phosphor on glass. Code blocks are first-class citizens here, and every typographic choice serves readability under sustained technical reading. The density is standard, giving code snippets and prose equal breathing room.

## Colors

### Brand Palette

| Token     | Hex       | Role                                        |
|-----------|-----------|----------------------------------------------|
| Primary   | `#4ADE80` | Green — links, active states, primary actions |
| Secondary | `#FBBF24` | Amber — warnings, highlights, annotations    |
| Tertiary  | `#22D3EE` | Cyan — info accents, secondary links          |

### Surface Palette

| Token          | Hex       | Role                                    |
|----------------|-----------|------------------------------------------|
| Background     | `#0F172A` | Navy-black base                          |
| Surface        | `#1E293B` | Cards, code blocks, panels               |
| Surface Raised | `#334155` | Hover states, elevated elements          |

### Content Palette

| Token          | Hex       | Role                                   |
|----------------|-----------|----------------------------------------|
| Text Primary   | `#F1F5F9` | Body text, headings                    |
| Text Secondary | `#94A3B8` | Comments, metadata, secondary copy     |
| Text Tertiary  | `#8391A7` | Placeholders, helper text (on Background and Surface only) |
| Text Disabled  | `#64748B` | Disabled labels only                   |

### Border Palette

| Token         | Hex       |
|---------------|-----------|
| Border Subtle | `#1E293B` |
| Border Medium | `#334155` |
| Border Strong | `#475569` |
| Border Control | `#64748B` |

Subtle, Medium, and Strong are decorative. Use Border Control when the border is the only thing identifying a control.

### Semantic Colors

| Token   | Hex       |
|---------|-----------|
| Success | `#4ADE80` |
| Warning | `#FBBF24` |
| Error   | `#F87171` |
| Info    | `#22D3EE` |

## Typography

### Font Stack

| Role             | Font                                                     |
|------------------|----------------------------------------------------------|
| Display/Headings | JetBrains Mono, 'Fira Code', 'Cascadia Code', monospace |
| UI/Body          | Inter, -apple-system, 'Segoe UI', Helvetica, sans-serif |
| Mono/Code        | JetBrains Mono, 'Fira Code', Consolas, monospace        |

### Type Scale

| Level        | Font           | Size   | Weight | Line Height | Letter Spacing | Usage                        |
|--------------|----------------|--------|--------|-------------|----------------|------------------------------|
| Display      | JetBrains Mono | 36px   | 700    | 1.2         | -0.02em        | Hero titles, landing headers |
| Headline     | JetBrains Mono | 28px   | 700    | 1.3         | -0.01em        | Post titles                  |
| Subhead      | JetBrains Mono | 20px   | 600    | 1.4         | 0              | Section headings             |
| Body Large   | Inter          | 18px   | 400    | 1.7         | 0              | Lead paragraphs, intros      |
| Body         | Inter          | 16px   | 400    | 1.7         | 0              | Default reading text         |
| Body Small   | Inter          | 14px   | 400    | 1.6         | 0              | Sidebar, supplementary text  |
| Caption      | Inter          | 12px   | 500    | 1.5         | 0.01em         | Timestamps, file paths       |
| Overline     | JetBrains Mono | 11px   | 600    | 1.4         | 0.1em          | Category tags, labels        |
| Code         | JetBrains Mono | 14px   | 400    | 1.65        | 0              | Inline code, code blocks     |

## Spacing

| Property                    | Value   |
|-----------------------------|---------|
| Base unit                   | 8px     |
| Scale                       | 4, 8, 16, 24, 32, 48, 64, 96 |
| Component padding — small   | 8px     |
| Component padding — medium  | 16px    |
| Component padding — large   | 32px    |
| Section spacing — mobile    | 48px    |
| Section spacing — tablet    | 64px    |
| Section spacing — desktop   | 96px    |

## Border Radius

| Token  | Value | Usage                              |
|--------|-------|------------------------------------|
| None   | 0px   | Dividers, rules                    |
| Small  | 4px   | Buttons, inputs, chips, cards      |
| Medium | 6px   | Code blocks, panels                |
| Large  | 8px   | Modals, dialogs                    |
| XL     | 12px  | Large containers                   |
| Full   | 9999px| Status dots, avatars               |

The default radius is 4px — subtle enough to feel terminal-native while softening raw rectangles.

## Shadows

**Philosophy:** DevLog uses a dark-mode glow system instead of traditional drop shadows. Accents emit soft colored light against the dark background, evoking a monitor glow.

| Level   | CSS Value                                             | Usage                    |
|---------|-------------------------------------------------------|--------------------------|
| Subtle  | `0 0 8px rgba(74, 222, 128, 0.08)`                   | Hover hints on cards     |
| Medium  | `0 0 16px rgba(74, 222, 128, 0.12)`                  | Active cards, focus rings|
| Large   | `0 0 32px rgba(74, 222, 128, 0.16)`                  | Modals, hero elements    |
| Overlay | `0 0 0 1px rgba(241, 245, 249, 0.06), 0 24px 48px rgba(0, 0, 0, 0.5)` | Dropdown menus, overlays |

**Special — Cyan Glow:** `0 0 20px rgba(34, 211, 238, 0.15)` — used for info elements and secondary focus states.

**Special — Amber Glow:** `0 0 16px rgba(251, 191, 36, 0.12)` — used for warning highlights and annotation markers.

## Components

### Buttons

**Primary**
- Background: `#4ADE80`
- Text: `#0F172A`
- Border: `1px solid #4ADE80`
- Padding: 8px 20px
- Font: Inter, 14px, weight 600
- Radius: 4px
- Hover: Background `#22C55E`, shadow `0 0 16px rgba(74, 222, 128, 0.2)`
- Active: Background `#16A34A`

**Secondary**
- Background: `#1E293B`
- Text: `#F1F5F9`
- Border: `1px solid #334155`
- Padding: 8px 20px
- Font: Inter, 14px, weight 600
- Radius: 4px
- Hover: Background `#334155`, border `#475569`
- Active: Background `#475569`

**Ghost**
- Background: transparent
- Text: `#94A3B8`
- Border: none
- Padding: 8px 20px
- Font: Inter, 14px, weight 600
- Radius: 4px
- Hover: Background `#1E293B`, text `#F1F5F9`
- Active: Background `#334155`

**Destructive**
- Background: `#F87171`
- Text: `#0F172A`
- Border: `1px solid #F87171`
- Padding: 8px 20px
- Font: Inter, 14px, weight 600
- Radius: 4px
- Hover: Background `#EF4444`, shadow `0 0 16px rgba(248, 113, 113, 0.2)`
- Active: Background `#DC2626`, text `#FFFFFF`

**Sizes:** Small 6px 14px / 12px, Medium 8px 20px / 14px, Large 12px 28px / 16px

**Disabled:** Opacity 0.35, cursor not-allowed, no glow.

### Cards

**Default**
- Background: `#1E293B`
- Border: `1px solid #334155`
- Radius: 4px
- Padding: 24px
- Shadow: none
- Hover: Border `#475569`, shadow `0 0 8px rgba(74, 222, 128, 0.08)`

**Elevated**
- Background: `#1E293B`
- Border: `1px solid #475569`
- Radius: 4px
- Padding: 24px
- Shadow: `0 0 16px rgba(74, 222, 128, 0.12)`

### Inputs

**Text Input**
- Height: 40px
- Background: `#0F172A`
- Border: `1px solid #64748B`
- Radius: 4px
- Padding: 8px 14px
- Font: Inter, 14px, weight 400
- Text color: `#F1F5F9`
- Placeholder color: `#8391A7`
- Focus: Border `#4ADE80`, shadow `0 0 12px rgba(74, 222, 128, 0.15)`
- Error: Border `#F87171`, shadow `0 0 12px rgba(248, 113, 113, 0.15)`
- Disabled: Background `#1E293B`, opacity 0.4

**Label:** Inter, 12px, weight 600, color `#94A3B8`, margin-bottom 6px.

**Helper Text:** Inter, 12px, weight 400, color `#8391A7`, margin-top 4px. Error helper color `#F87171`.

### Chips

**Filter Chip**
- Background: `#1E293B`
- Border: `1px solid #334155`
- Radius: 4px
- Padding: 4px 12px
- Font: JetBrains Mono, 12px, weight 500
- Text: `#94A3B8`
- Selected: Background `#4ADE80`, text `#0F172A`, border `#4ADE80`

**Status Chip**
- Padding: 4px 10px
- Font: JetBrains Mono, 11px, weight 600, uppercase
- Radius: 4px
- Success: Background `rgba(74, 222, 128, 0.12)`, text `#4ADE80`, border `1px solid rgba(74, 222, 128, 0.25)`
- Warning: Background `rgba(251, 191, 36, 0.12)`, text `#FBBF24`, border `1px solid rgba(251, 191, 36, 0.25)`
- Error: Background `rgba(248, 113, 113, 0.12)`, text `#F87171`, border `1px solid rgba(248, 113, 113, 0.25)`

### Lists

**Default List Item**
- Padding: 12px 16px
- Border bottom: `1px solid #1E293B`
- Font: Inter, 14px, weight 400
- Text: `#F1F5F9`
- Secondary text: `#8391A7`, 12px (on hover `#94A3B8`; on active `#F1F5F9`)
- Hover: Background `#1E293B`
- Active: Background `#334155`
- Leading element: 18px icon, color `#4ADE80`

### Checkboxes

- Size: 16px
- Border: `1.5px solid #64748B`
- Radius: 3px
- Background: `#0F172A`
- Checked: Background `#4ADE80`, border `#4ADE80`, checkmark `#0F172A`
- Indeterminate: Background `#4ADE80`, dash `#0F172A`
- Hover: Border `#4ADE80`, shadow `0 0 8px rgba(74, 222, 128, 0.1)`
- Focus: Shadow `0 0 0 2px #0F172A, 0 0 0 4px #4ADE80`
- Disabled: Opacity 0.35
- Label: Inter, 14px, weight 400, color `#F1F5F9`, margin-left 8px

### Radio Buttons

- Size: 16px
- Border: `1.5px solid #64748B`
- Radius: 9999px
- Background: `#0F172A`
- Selected: Border `#4ADE80`, inner dot `#4ADE80` (6px)
- Hover: Border `#4ADE80`, shadow `0 0 8px rgba(74, 222, 128, 0.1)`
- Focus: Shadow `0 0 0 2px #0F172A, 0 0 0 4px #4ADE80`
- Disabled: Opacity 0.35
- Label: Inter, 14px, weight 400, color `#F1F5F9`, margin-left 8px

### Tooltips

- Background: `#F1F5F9`
- Text: `#0F172A`
- Font: Inter, 12px, weight 500
- Padding: 6px 12px
- Radius: 4px
- Max width: 260px
- Arrow: 6px, same background
- Delay: 200ms enter, 100ms leave
- Opens on hover and keyboard focus, closes on `Esc`, and stays open while the pointer is over it
- Shadow: `0 0 12px rgba(74, 222, 128, 0.1)`

## Do's and Don'ts

1. **Do** use JetBrains Mono for all headings and code — consistency with the terminal aesthetic is key.
2. **Do** give code blocks generous padding (24px) and distinguish them clearly with `#1E293B` backgrounds.
3. **Do** use the green glow sparingly — reserve it for hover, focus, and active states only.
4. **Don't** use light backgrounds; the dark navy-black `#0F172A` is the foundation. Never invert it.
5. **Don't** mix Amber and Cyan accents in the same component — one accent per element.
6. **Do** ensure all text meets WCAG AA contrast against `#0F172A` (minimum 4.5:1 for body).
7. **Don't** use heavy box shadows — glow effects should be subtle and atmospheric, not prominent.
8. **Do** support syntax highlighting themes that respect the green/amber/cyan palette.
9. **Don't** round corners beyond 4px for standard elements — keep the terminal sharpness intact.
10. **Do** provide a visible focus ring on all interactive elements using the green glow for keyboard navigation.

## Themes

`terminal` is the default and matches the values used throughout this document. Wherever a component lists one of those hex values, implement it with the matching token.

| Token | terminal (default) | ocean | violet |
|-------|--------------------|-------|--------|
| `--color-bg` | `#0F172A` | `#0B1220` | `#14111F` |
| `--color-surface` | `#1E293B` | `#152238` | `#211C33` |
| `--color-surface-raised` | `#334155` | `#223452` | `#322B4A` |
| `--color-border` | `#334155` | `#223452` | `#322B4A` |
| `--color-border-strong` | `#475569` | `#33496B` | `#463D66` |
| `--color-border-control` | `#64748B` | `#64789B` | `#766C99` |
| `--color-text` | `#F1F5F9` | `#F1F5F9` | `#F4F2FA` |
| `--color-text-muted` | `#94A3B8` | `#9DB0CC` | `#ABA3C6` |
| `--color-text-subtle` | `#8391A7` | `#8799B8` | `#9990B8` |
| `--color-primary` | `#4ADE80` | `#60A5FA` | `#A78BFA` |
| `--color-primary-hover` | `#22C55E` | `#4C97F0` | `#9B7BF5` |
| `--color-primary-active` | `#16A34A` | `#3B82F6` | `#8B6CF0` |

```css
:root {
  --color-bg: #0F172A;
  --color-surface: #1E293B;
  --color-surface-raised: #334155;
  --color-border: #334155;
  --color-border-strong: #475569;
  --color-border-control: #64748B;
  --color-text: #F1F5F9;
  --color-text-muted: #94A3B8;
  --color-text-subtle: #8391A7;
  --color-primary: #4ADE80;
  --color-primary-hover: #22C55E;
  --color-primary-active: #16A34A;
  --primary-rgb: 74, 222, 128;
}

:root[data-theme="ocean"] {
  --color-bg: #0B1220;
  --color-surface: #152238;
  --color-surface-raised: #223452;
  --color-border: #223452;
  --color-border-strong: #33496B;
  --color-border-control: #64789B;
  --color-text: #F1F5F9;
  --color-text-muted: #9DB0CC;
  --color-text-subtle: #8799B8;
  --color-primary: #60A5FA;
  --color-primary-hover: #4C97F0;
  --color-primary-active: #3B82F6;
  --primary-rgb: 96, 165, 250;
}

:root[data-theme="violet"] {
  --color-bg: #14111F;
  --color-surface: #211C33;
  --color-surface-raised: #322B4A;
  --color-border: #322B4A;
  --color-border-strong: #463D66;
  --color-border-control: #766C99;
  --color-text: #F4F2FA;
  --color-text-muted: #ABA3C6;
  --color-text-subtle: #9990B8;
  --color-primary: #A78BFA;
  --color-primary-hover: #9B7BF5;
  --color-primary-active: #8B6CF0;
  --primary-rgb: 167, 139, 250;
}
```

### Rules

- Components use tokens only, never raw hex.
- Glows use `rgba(var(--primary-rgb), 0.12)` at the opacities listed under Shadows.
- Text on a primary fill uses `--color-bg`.
- Success, Warning, Error, Info, Secondary, and Tertiary stay the same in every theme, so status colors keep their meaning. Success stays green even when Primary changes.
- The theme picker shows a name next to each swatch. Save the choice, apply it before first paint to avoid a flash, and fall back to `terminal`.
- A new theme ships only after it passes the contrast rules under Accessibility.

## User Experience

### Principles

1. **Reading first.** Nothing moves, pops up, or covers the text while someone is reading.
2. **Every action answers.** Show visible feedback within 100ms.
3. **Never a dead end.** Errors and empty screens always offer a next step.
4. **Keyboard is a first-class input.** Developers expect it.

### Interaction States

| State   | Rule |
|---------|------|
| Focus   | All interactive elements: `0 0 0 2px #0F172A, 0 0 0 4px #4ADE80` on `:focus-visible`. Never remove without a replacement. |
| Loading | Under 300ms show nothing extra. Longer: skeletons for content, spinner plus label for buttons. Keep button width and block double submits. |
| Empty   | Say what is missing and offer one action, e.g. "No posts tagged `rust` yet. Browse all posts". |
| Error   | Say what happened and how to fix it, next to the source. Keep the user's input. |
| Success | Brief inline confirmation, e.g. the copy button reads "Copied" for 2s. |

### Accessibility

- Target WCAG 2.1 AA: text 4.5:1 (large text 3:1), control boundaries and focus indicators 3:1, checked against the surface actually behind them.
- On Surface Raised, use Text Primary for text.
- Never rely on color alone. Status chips carry a word, errors carry an icon and message, links in prose are underlined.
- Touch targets are at least 44×44px on touch screens. The visual size can stay smaller with a larger hit area.
- Use semantic HTML, one `h1` per page, ordered heading levels, and a "Skip to content" link.
- Icon-only buttons need an `aria-label`. Announce async results with `aria-live="polite"`.
- Modals trap focus, close on `Esc`, and return focus to the trigger.
- Layout works at 200% zoom and 320px width.

### Motion

- 120ms for hover and press, 200ms for menus and modals, `ease-out`.
- Honor `prefers-reduced-motion`: remove movement and keep instant state changes.

### Reading and Code

- Prose column: 65–75 characters wide.
- Code blocks: language label, copy button (visible on touch and keyboard focus), horizontal scroll inside the block.
- Long posts get a table of contents and linkable headings.
- Syntax highlighting keeps 4.5:1 on `#1E293B`, including comments (`#94A3B8`).

### Navigation and Forms

- Breakpoints: mobile below 640px, tablet 640–1023px, desktop 1024px and up.
- Mark the current page with `aria-current="page"` and a non-color cue.
- Search opens with `/` and closes with `Esc`. Single-key shortcuts can be turned off and are ignored while typing.
- Every input has a visible label. Validate on blur or submit, not on every keystroke.
- Destructive actions name the object ("Delete post") and offer confirm or undo.

### Writing

- Buttons use verb plus object: "Publish post", not "OK".
- Plain, direct messages. Terminal flavor is decoration and never replaces a clear word.

### Release Checklist

- [ ] Whole flow works with keyboard only
- [ ] Loading, empty, and error states exist
- [ ] Contrast checked, including hover and active
- [ ] Tested on a phone, at 200% zoom, and with reduced motion
- [ ] Checked once with a screen reader

## Toram Tracker Implementation

- The player settings page exposes **Terminal** (default), **Samudra**, and **Violet** themes. The chosen value is stored as `toram-color-theme` in local storage and shared by the player and admin apps on the same origin.
- Theme variables are applied in each app's HTML before the application bundle runs to avoid a flash of the wrong theme. Invalid or unavailable saved values fall back to Terminal.
- Theme tokens are mapped to the existing player and admin component classes; semantic success, warning, error, and info colors remain stable across themes.
- Shared player dialogs and the admin submission review dialog support Escape, contain keyboard focus, and return focus to the control that opened them.
- Web unit tests cover the shared dialog's keyboard and focus behavior. Build/typecheck and visual browser checks are part of validating design-system changes; manual screen-reader and device checks remain on the release checklist above.
