# HyFlo Navigation Standard

Owner-approved target — 2026-12-28. This standard governs W17 refinement and subsequent phases; it does not establish implementation or operational acceptance. Existing WORKSPACE_STANDARD.md, AGENTS.md, security contracts and shared roadmap remain binding.

## Navigation Visual Identity
HyFlo — Pipeline Transportation Platform. Use restrained industrial styling, neutral surfaces, clear hierarchy and no decorative gradients or unnecessary shadows. Map remains the default landing workspace and a first-class navigation origin. One category expanded at a time (supersedes the illustrative two-expanded-category concept).

## Category Color System
| Category | Base accent | Ownership / target entries |
|---|---|---|
| Network | Sky blue #38BDF8 | Map, Overview, Pipeline Systems, Pipelines, Facilities, Equipment |
| Monitoring | Teal #14B8A6 | Observations, Alarms, My Tasks, Notifications |
| Operations | Amber #EAB308 | Operational management and workflows |
| Digital Twin | Violet #A78BFA | Operational intelligence and analytics |
| Simulation | Orange #F97316 | Engineering scenarios and prediction |
| Administration | Slate #94A3B8 | Organization, Parties, Reference Data, Identity & Access, Operating Scopes |

Use centralized theme-specific accent variants for icons, headings and active indicators; neutral child entries. Verify contrast in both themes. Alarm severity and equipment status colors remain independent. My Account (profile/preferences) is a separate utility. Future capabilities are not operational links until implemented and admitted.

## Iconography Standard
Reuse existing MUI icons, consistent 20px category and entry sizes, accessible names and decorative icon aria-hidden. Use distinct asset icons and logical disclosure direction. No new icon dependency.

## Sidebar Layout Standard
Centralize tokens in the existing design system: expanded 260px, collapsed 64px, desktop entry minimum 40px, mobile touch target minimum 44px, icons 20px, entry typography 13–14px medium, category 13px semibold, radius 6px, active logical-start indicator 3px, subtle dividers, transitions 150–200ms with reduced-motion support. Allow wrapping and growth for translated labels; no clipping.

## Navigation Interaction States
Define default, hover, focus-visible, active, expanded and disabled states. Active state derives from route, not last click; one category expanded, auto-expand on direct entry and Back/Forward. Preserve draft guards and keyboard access. Persist only sidebar presentation preference using existing preference conventions; never persist authority. Map/register/direct links converge on canonical workspaces. Preserve all existing unique destinations and demo journeys until verified parity.

## Responsive Navigation
Expanded desktop shows labels and entries. Collapsed desktop retains category icons and accessible tooltips; selecting a category expands the sidebar and its entries. Mobile uses existing dialog/focus management, closes on navigation, and supports keyboard and touch. Preserve workspace width for maps and engineering diagrams.

## Theme Integration
Use existing theme and direction ownership, logical CSS, EN/FR/AR translations and LTR/RTL. Verify light/dark contrast, focus and active indicators. If no shared theme contract exists, register a bounded prerequisite rather than inventing a competing theme system.

## Admission and capability lifecycle
Filter protected sidebar entries using authoritative discovery where available; never infer platform grants from company permissions. Failed, stale or mismatched discovery must hide entries governed by that discovery. Independent platform destinations without authoritative discovery may expose only a neutral navigation entry, subject to independent workspace admission before protected records, counts or actions; server authorization remains mandatory. This distinction is a proposed explicit amendment to W17-A's original universal fail-closed sidebar rule and requires owner confirmation if not covered by the approved refinement. No resource prefetch for visibility. No new API endpoints or permission grants. Preserve all route guards. Future categories may be reserved in the design, but no fake links or operational claims.

## Visual Acceptance Criteria
Verify token dimensions, 20px icons, logical 3px indicator, one open category, tooltip and keyboard focus, collapsed preference restoration, route/history activation, mobile focus/close, EN/FR/AR and RTL, both themes and reduced motion. Verify existing destination parity, denied and failed discovery, session/scope change, independent platform admission, no unauthorized prefetch, and all existing controlled and live CI lanes. Owner visual/functional acceptance required. Synthetic CI is not deployment acceptance.

## Delivery boundary
W17-A.1 aligns the existing shell and visual standard; W17-B owns independent asset register/create entry points. Keep existing topology and asset list access until canonical replacements are accepted. Map context restoration remains W17-C; integrated acceptance W17-D. W15 blocked, W16 planned. Numerical simulation remains deferred.


## Owner clarification - 2026-12-28
The supplied need.webp is a reference exclusively for menu items, taxonomy, grouping and organization, not colors, branding, design or layout. Preserve the existing HyFlo visual identity, theme, design system and layout; existing registered tokens remain binding. Display all six permanent category headings independently of destination admission. Unimplemented capabilities may be identified as unavailable, with no fabricated routes or protected information. Hide protected destinations when authoritative discovery denies, fails or is stale. Preserve one expanded category, map-first navigation, existing route guards and unique legacy journeys until canonical parity is accepted. W17-B retains independent Pipeline Systems and Pipelines register implementation; do not relabel a combined legacy route as two independent registers. My Account remains a separate utility. This clarification does not approve the outstanding independent platform admission amendment or waive theme acceptance.
