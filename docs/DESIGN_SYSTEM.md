# NEURALOS --- Design System

**Product:** NEURALOS\
**Design direction:** Futuristic AI workspace / operating-system-like
web environment\
**Primary theme:** Dark\
**Audience:** Students, developers, researchers, and knowledge workers

## 1. Design vision

NEURALOS should feel like entering a dedicated AI computing environment,
not opening a generic SaaS dashboard.

The interface should communicate:

-   Intelligence: the system is aware of tasks and context.
-   Clarity: complex agent activity is understandable.
-   Control: users can inspect, pause, approve, and manage execution.
-   Calm: the interface is sophisticated, not visually noisy.
-   Continuity: modules share one persistent workspace shell.

The design must prioritize usability over decorative effects.

## 2. Visual principles

1.  Dark-first, high-contrast interface.
2.  Near-black backgrounds with layered charcoal surfaces.
3.  Violet/blue as the primary intelligence accent.
4.  Cyan for secondary highlights and active data.
5.  Green for successful states.
6.  Amber for waiting/approval states.
7.  Red for failures and destructive actions.
8.  Thin borders and restrained shadows.
9.  Consistent spacing and typography.
10. Motion should explain state changes, not distract.

Avoid excessive neon, strong blur, oversized gradients, constant
animations, and glass effects that reduce readability.

## 3. Color tokens

Suggested CSS variables:

``` css
:root {
  color-scheme: dark;
  --background: 222 24% 7%;
  --foreground: 220 20% 96%;
  --surface: 222 20% 10%;
  --surface-elevated: 222 18% 13%;
  --surface-muted: 222 16% 16%;
  --border: 220 14% 21%;
  --muted-foreground: 220 10% 65%;

  --primary: 258 85% 68%;
  --primary-foreground: 0 0% 100%;
  --secondary: 215 85% 62%;
  --accent: 190 85% 55%;

  --success: 150 60% 45%;
  --warning: 38 90% 58%;
  --danger: 0 72% 58%;
  --info: 205 85% 60%;

  --ring: 258 85% 68%;
  --radius: 0.8rem;
}
```

Use CSS variables through Tailwind/shadcn tokens. Do not scatter
hardcoded color values throughout components.

## 4. Typography

Preferred fonts: - Geist Sans or Inter for interface text. - Geist Mono
or JetBrains Mono for IDs, code, timestamps, and technical metadata.

Suggested hierarchy:

  Role                   Size Weight
  --------------- ----------- --------
  Page title        28--32 px 600
  Section title     20--24 px 600
  Card title        15--17 px 600
  Body              14--15 px 400
  Secondary         12--13 px 400
  Metadata          11--12 px 500
  Code              12--14 px 400

Use readable line height. Avoid using tiny text for important status
information.

## 5. Layout system

Desktop-first application shell:

``` text
+--------------------------------------------------------------+
| Sidebar | Top bar: workspace, command launcher, notifications|
|         +----------------------------------------------------+
|         |                                                    |
|         | Main content                                       |
|         |                                                    |
|         |                                                    |
|         |                                                    |
|         +----------------------------------------------------+
|         | Optional contextual panel / activity drawer        |
+--------------------------------------------------------------+
```

Suggested dimensions: - Expanded sidebar: 240--260 px. - Collapsed
sidebar: 68--76 px. - Top bar: 60--68 px. - Main content max width: 1440
px. - Main content padding: 24--32 px desktop. - Card radius: 12--16
px. - Input radius: 10--14 px.

Use responsive breakpoints: - Mobile: below 640 px. - Tablet: 640--1023
px. - Desktop: 1024 px and above. - Wide desktop: 1440 px and above.

On mobile, the sidebar becomes a drawer. Workflow canvases may use
horizontal scrolling or a simplified mobile view.

## 6. Application shell

### Sidebar

Contains: - NEURALOS brand mark. - Workspace switcher. - Primary module
navigation. - Settings. - User profile.

Navigation order: 1. Dashboard 2. AgentOS 3. Workflow Studio 4. Memory
Core 5. Knowledge Workspace 6. Voice Interface 7. Execution Engine 8.
Intelligence Analytics

Requirements: - Active route clearly highlighted. - Icon and label
alignment consistent. - Collapsible on desktop. - Drawer on mobile. -
Tooltips in collapsed state. - Keyboard focus visible.

### Top bar

Contains: - Current module title or breadcrumb. - Global command
launcher. - Realtime/system status. - Notifications. - User menu.

### Global command launcher

-   Keyboard shortcut such as `Ctrl/Cmd + K`.
-   Search modules, conversations, and actions.
-   Allow quick task submission.
-   Display recent actions.
-   Support keyboard navigation.

## 7. Dashboard

The dashboard should include:

-   Welcome/context header.
-   Central AI command composer.
-   Quick action suggestions.
-   Active agent summary.
-   Recent task executions.
-   Workflow activity.
-   Usage summary.
-   Recent documents/memories where useful.

Do not fill the dashboard with meaningless metrics. Every metric must
have a clear definition and data source. If sample data is shown, mark
it as demo data.

## 8. Component standards

Use shadcn/ui as the foundation and customize consistently.

Core components: - Button - Input - Textarea - Dialog - Dropdown menu -
Tooltip - Tabs - Card - Badge - Avatar - Skeleton - Scroll area -
Sheet/drawer - Command - Toast/sonner - Table - Progress - Select -
Switch

Project-specific components: - `AppSidebar` - `AppTopbar` -
`WorkspaceSwitcher` - `CommandComposer` - `AgentStatusCard` -
`TaskTimeline` - `AgentActivityFeed` - `WorkflowCanvas` - `MemoryCard` -
`DocumentCard` - `ApprovalDialog` - `UsageMetricCard` - `VoiceControl`

Do not create multiple components that perform the same job with
slightly different styling.

## 9. Status and feedback language

Use consistent semantic statuses:

  Status             Color meaning   Example
  ------------------ --------------- ----------------------
  Queued             Neutral         Waiting to start
  Planning           Blue            Preparing task plan
  Running            Violet          Agent executing
  Waiting approval   Amber           User action required
  Completed          Green           Task finished
  Failed             Red             Execution failed
  Cancelled          Neutral         User cancelled

Never use color alone. Include text or an icon with accessible labels.

## 10. Agent visualization

Agent cards should show: - Agent name and role. - Current status. -
Current task. - Short progress message. - Duration. - Expandable
output/trace.

Agent graph: - React Flow nodes with consistent dimensions. - Distinct
node types for supervisor, agent, tool, condition, and output. - Edges
indicate dependencies or communication. - Animated edges only while
active. - Failed paths clearly marked. - Accessible list/timeline
alternative to the graph.

Do not present fabricated internal reasoning. Show concise execution
summaries, structured outputs, tool activity, and evidence references.

## 11. Workflow Studio

Canvas: - Neutral dark grid. - Clear node connection handles. - Zoom and
fit controls. - Minimap where useful. - Node palette. - Properties
panel. - Save and run controls. - Validation errors near relevant nodes.

Node states: - Idle - Ready - Running - Completed - Failed - Skipped -
Waiting approval

The backend is authoritative for graph validation and execution.

## 12. Chat and command composer

Composer requirements: - Multiline input. - Submit button. - Enter to
submit; Shift+Enter for newline. - Attachment affordance. - Voice input
button. - Stop/cancel while generation is active. - Clear
disabled/loading states. - Keyboard accessibility.

Conversation messages should distinguish user, assistant, and agent
messages without overwhelming the interface.

Agent output should be collapsible and structured. The final answer
should be easy to read.

## 13. Voice interface

Provide: - Microphone permission state. - Listening indicator. -
Recording/transcription state. - Transcript preview. - Submit/cancel
controls. - Speaking indicator. - Stop speaking control. - Text fallback
and error message.

Do not imply the microphone is active without browser permission and
actual recording state.

## 14. Motion and interaction

Use Framer Motion selectively.

Good uses: - Sidebar collapse. - Dialog and drawer transitions. -
Page-level subtle transitions. - Agent state changes. - Task progress
updates. - Command palette opening. - Toast appearance.

Avoid: - Constant animated backgrounds. - Excessive particle effects. -
Long blocking transitions. - Animations that interfere with
reduced-motion preferences.

Respect `prefers-reduced-motion`.

## 15. Accessibility

-   Semantic landmarks and headings.
-   Keyboard navigation.
-   Visible focus rings.
-   Accessible dialog focus management.
-   Labels for all form controls.
-   Sufficient text contrast.
-   Status text in addition to color.
-   Reduced-motion support.
-   Screen-reader labels for icon-only buttons.
-   Error messages associated with inputs.

## 16. Loading, empty, and error states

Every data-driven module must have: - Loading skeleton. - Empty state
with a useful next action. - Error state with retry where appropriate. -
Permission/configuration state. - Success feedback.

Do not leave blank screens or show infinite spinners.

## 17. Responsive behavior

Desktop: - Full sidebar and multi-panel workspace. - Workflow canvas
with properties panel.

Tablet: - Collapsible sidebar. - Reduced dashboard columns. - Drawer for
secondary panels.

Mobile: - Navigation drawer. - Single-column cards. - Full-width
composer. - Simplified agent timeline. - Workflow viewing prioritized
over complex editing.

## 18. Design acceptance checklist

-   [ ] Consistent dark theme across all modules.
-   [ ] Sidebar navigation works.
-   [ ] Active route is clear.
-   [ ] Command launcher is keyboard accessible.
-   [ ] Components use shared tokens.
-   [ ] Loading, empty, and error states exist.
-   [ ] Responsive layouts work.
-   [ ] Status is not communicated by color alone.
-   [ ] Motion respects reduced-motion preferences.
-   [ ] Demo data is labelled.
-   [ ] Agent and workflow visualizations remain readable.
-   [ ] No decorative feature compromises task usability.
