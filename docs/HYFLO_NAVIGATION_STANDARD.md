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


## W17-A.1 corrective candidate organization — 2026-12-28

This records the prepared Navigation.tsx candidate, not runtime or owner acceptance. The owner clarification above controls: need.webp supplies taxonomy and organization only. Existing visual tokens, CSS, branding and layout are unchanged by this correction.

| Category | API-mode candidate entries | Availability |
|---|---|---|
| Network | Map, Overview, Network topology, Asset list, Engineering, Network management, Facilities, Equipment | Existing routes; company permission filters retained where already defined |
| Monitoring | Observations, Alarms, My Tasks, Notifications | Observations requires telemetry.read or telemetry.capture; remaining entries disabled |
| Operations | None | Disabled heading |
| Digital Twin | None | Disabled heading |
| Simulation | None | Disabled heading |
| Administration | Organization, External Counterparties, Facility symbols, Identity and Access, Operating scopes | Existing routes and workspace admission retained |

My Account is a separate /profile utility. All six headings remain visible. Disabled headings and reserved entries are buttons without destination links. Denied company-protected destinations are omitted, not replaced by disabled links. Existing independent platform entry visibility is preserved provisionally; the outstanding admission amendment is not resolved by this candidate.

Demo mode uses the same six headings, with existing Overview, topology, asset list and Engineering under Network; Tasks and Notifications under Monitoring; existing Operations and Administration destinations in their respective categories; Digital Twin and Simulation disabled. My Account remains separate. Demo fixtures do not establish API capability.

Engineering under Network is transitional, not a simulation capability. Network topology, Asset list and Network management remain until W17-B canonical Pipeline Systems and Pipelines registers and parity are accepted. No legacy route retirement is authorized. The final target taxonomy above remains unchanged.

Acceptance remains pending executable CI, owner organizational review, independent platform admission reconciliation and theme acceptance. No API, permission, schema or dependency changes are authorized. W17-B/C/D remain gated; W15 blocked; W16 planned.


## Owner-approved correction following Build #439 — 2026-12-28

This amendment supersedes conflicting taxonomy and delivery-boundary statements above. Overview is an independent top-level destination. Network contains exactly Map, Pipeline Systems, Pipelines, Facilities, Equipment, in that order, subject to authoritative admission. Remove the visible WORKSPACE heading; retain an accessible navigation name. Remove Network topology, Asset list, Engineering and Network management from the sidebar, not their routes or unique operations. Preserve alternative contextual access and verify parity. Keep the six permanent categories, My Account utility, existing green HyFlo design, map-first API landing, one expanded category, translations and RTL. Independent Pipeline Systems and Pipelines register entry points move from W17-B into W17-A.1; they must be distinct functional destinations, not aliases for a combined page. Reuse admitted existing contracts and canonical workspaces; no fabricated routes, new grants or TopologyX expansion. Preserve independent platform admission and theme acceptance as outstanding gates.


## Owner-directed functional navigation correction following Build #441 — 2026-12-28

The approved sidebar taxonomy and existing HyFlo visual identity remain unchanged. This amendment supersedes conflicting transitional register behavior, not the existing workspace standard. Sidebar navigation selects an asset family; its dedicated register finds, selects or creates an admitted record; record selection opens the canonical Information & Management workspace directly, without a mandatory legacy inspector or second information page. Map selection converges on that same workspace for supported mapped assets. Overview remains independent, WORKSPACE remains absent, and one category expands at a time.

Pipeline Systems, Pipelines, Facilities and Equipment registers share a consistent table-based presentation: separate code and name fields, relevant supported filters, search by code/name, contract-supported pagination/page size, permission-controlled creation icon near title, loading/empty/error/retry states and direct single-click record selection. Preserve existing workspace editors, tabs, commands, ownership, revisions, unsaved-change and pending-command guards. Return restores search, filters, pagination and navigation origin; map return preserves viewport and filters. Direct URLs and Back/Forward remain supported. Navigation state never confers authorization. Maintain mobile, EN/FR/AR and RTL and explicit synthetic demo behavior.

Pipelines should support company-wide discovery with owning system as a filter, not a mandatory intermediate selection, only where an admitted existing read contract supports it. Pipeline creation retains owning system and revision checks. Verify equipment canonical detail routing and reuse the existing detail/editor and admission. If essential API support is missing, document the exact gap and obtain scope approval rather than fabricate data, bypass permissions or aggregate unbounded client-side requests. Preserve legacy routes and unique operations until parity. No new grants, API endpoints, schema changes, dependencies or TopologyX expansion authorized. Apply WORKSPACE_STANDARD.md and ARCHITECTURE.md unchanged.


### W17-A.1 — Owner-approved API–WEB asset registers — 2026-12-28

Baseline: API `f92685f3437d9fc613b86d46bf1d83c62ef8b4fa` (parent `92d0859efd272225e09bc742ef299d58d33dcbc5`, tree `b6ea9019c79efacf7420c41f3de7e120eb53afcc`, [Build #452](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/52148863786) SUCCESS); WEB `57d6b2ee8f9368a262f77710be8b1be2ab05cbf2` (parent `8439c450886410793b9dc995575d698368fad684`, tree `1abf5e824125d84f275030c662f23c51bd950f4d`, [Build #442](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/52317619491) SUCCESS). Both latest commits are governance-only; executable WEB [Build #441](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/52314588920) remains failed (174 passed, one failed).

The owner-approved API–WEB amendment supersedes the prior no-API-endpoint restriction only for the four authorized asset listing contracts. The API performs search, filtering, sorting, pagination and counts; WEB renders four dedicated customized pages with resource-specific columns, filters, creation and canonical routing. Shared presentation primitives are permitted; generic metadata-driven business registers, mandatory system selection for pipeline browsing and unbounded client aggregation are prohibited. Preserve all prior visual, authorization, legacy parity, state restoration and workspace requirements. See WEB_Roadmap_Details.md for the delivery envelope; no new grants or schema changes. This standard does not select implementation.
