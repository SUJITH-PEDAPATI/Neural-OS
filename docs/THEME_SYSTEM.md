# Theme system

NEURALOS starts in Dark. The header’s theme control, profile menu, and Settings page use the same accessible radio group and offer Dark, Light, and System. Arrow keys move between options in a group. System follows the current operating system appearance and updates when that appearance changes.

## Persistence and first paint

The browser stores the preference under `neuralos:theme` in local storage. A short script in the root layout resolves the preference before rendering the body, then sets `data-theme` on the document. Dark tokens are present in the root stylesheet for initial rendering. The provider synchronizes the controls after hydration and listens for storage changes from other tabs.

The choices are local to the browser. If storage is unavailable, a theme still applies for the open page. Shared surfaces transition over 240ms when an explicit or system change occurs. Reduced motion shortens those transitions.

## Semantic tokens

| Purpose | Tailwind tokens |
| --- | --- |
| Page and surfaces | `background`, `surface`, `elevated`, `muted` |
| Text hierarchy | `foreground`, `subtle`, `quiet` |
| Borders and overlays | `border`, `border-strong`, `scrim` |
| Brand and controls | `primary`, `brand`, `on-primary`, `secondary`, `accent` |
| Status | `success`, `warning`, `danger` |

The color values live in `globals.css`. Both palettes use HSL channels so component utilities can apply opacity without hardcoded color variants. The document sets the native `color-scheme` for form controls and scrollbars. React Flow consumes the same tokens in controls, nodes, and minimap. The neural scene reapplies its material colors and illumination to the mounted canvas when the resolved theme changes.

| Contrast pair | Dark | Light |
| --- | ---: | ---: |
| Primary text on surface | 16.96:1 | 15.73:1 |
| Supporting text on surface | 9.73:1 | 7.60:1 |
| Muted text on surface | 6.54:1 | 5.44:1 |
| Primary button text on its base color | 5.52:1 | 8.41:1 |
