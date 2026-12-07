# NEURALOS interface design system

## Layout and typography

NEURALOS uses locally hosted Inter Variable for the interface and system monospace for code, execution IDs, and technical values. The application shell provides a sticky top bar, a collapsible 252px desktop rail, a 76px icon rail, and a mobile drawer. Workspace content uses fluid padding, and the dashboard expands to 1480px on wide screens.

| Role | Scale |
| --- | --- |
| Dashboard hero | 37–52px, weight 720 |
| Page heading | 32–39px, weight 690 |
| Section heading | 20–24px, weight 650 |
| Card heading | 16–19px |
| Form and body text | 14–16px |
| Supporting text and navigation details | 13–14px |

Use `page-gutter`, `hero-title`, `section-title`, `panel`, and `floating-panel` from `apps/web/src/app/globals.css`. Keep technical tables inside a scroll container so they can retain readable column widths on small screens.

## Controls and navigation

`Button` provides primary, secondary, outline, ghost, and destructive variants, plus a size for icon controls. Give every icon-only action a descriptive accessible name. The header provides navigation search, appearance, execution activity, and the profile menu. Use **Ctrl/Cmd+K** to search modules and **Escape** to dismiss the palette or open menu.

The command center uses saved conversations for history, lets users insert example prompts and create tracked tasks, and links to Voice Interface and Knowledge Workspace for voice input and document uploads. The dashboard reads workspace totals, recent tasks and conversations, agent activity, and token usage from their existing authenticated endpoints. Labels distinguish unavailable data from empty activity.

## Motion and 3D

Use short feedback for ordinary controls (150–200ms) and a 220ms entrance when changing modules. Focus stays visible, and reduced motion shortens CSS transitions and stops continuous neural core animation. The neural core appears on the dashboard and Voice Interface. Its colors and motion follow real submission, recognition, playback, failure, and completion states.

The shared card, type, color, and control styles run through the eight modules, settings, conversation views, and authentication. Workflow Studio uses the same tokens for React Flow, including the canvas grid, edges, controls, and minimap. Analytics uses semantic series colors and keeps exact values in the corresponding tables.

See [Theme system](THEME_SYSTEM.md) and [UI performance](UI_PERFORMANCE_REPORT.md).

Design references include [Linear’s application redesign](https://linear.app/now/how-we-redesigned-the-linear-ui), [Vercel Geist](https://vercel.com/geist/introduction), [Raycast feature patterns](https://www.raycast.com/core-features), [Apple’s motion guidance](https://developer.apple.com/design/human-interface-guidelines/motion), and [Stripe’s dashboard navigation updates](https://stripe.com/blog/changelog).
