# HyFloWEB architecture

## Scope and principles

HyFloWEB is a modular frontend monolith. The existing React, Vite, TypeScript, MUI, MapLibre, React Router and Playwright stack is retained; package and lockfile remain authoritative. `src/main.tsx` remains the entrypoint. HyFloAPI owns operational records, contracts and authorization; frontend composition, rendering and presentation must not substitute for server authority. Demo fixtures remain explicitly separate from API-mode behavior.

## Source responsibilities

| Directory | Responsibility |
|---|---|
| `app/` | Root application composition, routing, bootstrap and authentication orchestration. |
| `app/auth/` | Login page and API session lifecycle hook. |
| `shell/` | Persistent shell, navigation, profile menu and management layout. |
| `api/client/` | Existing central identity wire/auth adapter. |
| `modules/assets/` | Equipment and facility management UI and adapters. |
| `modules/identity/`, `modules/organization/`, `modules/party/` | Business-owned management UI and API adapters. |
| `modules/topology/map/` | Map display, basemap, regional camera and map layer rules. |
| `modules/topology/elevation/` | Elevation display, branch placement and scoped geometry reader. |
| `modules/topology/diagram/` | Physical and schematic diagrams and segment inspector. |
| `modules/topology/management/` | Topology management UI and adapters. |
| `modules/telemetry/api/` | Existing telemetry API adapter. |
| `processes/company-map/` | Company map composition, search, selection, focus and orchestration. |
| `processes/operations/` | Operations workspace composition. |
| `processes/workspace/` | Workspace composition and existing mixed workspace API. |
| `features/operating-context/` | Operating scope capability. |
| `features/facility-symbols/` | Cross-cutting facility symbol rendering, catalog UI and adapter. |
| `components/feedback/` | Reusable dialog presentation. |
| `shared/` | Localization, presentation formatting and shared read hooks. |
| `design-system/` | Existing stylesheet, unchanged. |
| `demo/` | Explicit bundled synthetic demo fixtures. |

## Dependency direction

New source should follow app/shell → processes → modules/features → API/shared/components/design-system. Business-specific UI and adapters belong with their owning module; processes compose capabilities rather than assuming domain authority. Shared code must remain reusable, not a second business owner. Preserve explicit demo/API separation, API-controlled authorization and existing operating scope boundaries.

This initial reorganization preserves the existing dependency graph, rather than enforcing a new graph retrospectively. Transitional exceptions include shell/process cross-imports (including Navigation and ApiCompanyMap), shared and identity adapter dependencies, topology and workspace composition dependencies, feature/module cross-imports, and the mixed `processes/workspace/workspaceApi.ts` adapter. Existing cycles and cross-layer imports are retained, not endorsed as the target. Resolve these only through separately registered remediation; do not introduce new violations. No exhaustive dependency-direction enforcement is claimed.

## Change control

WEB-ARCH-01 moves files whole and corrects mechanically necessary relative import specifiers only. Preserve public exports, routes, navigation, state, effects, subscriptions, authorization, API request/response behavior, localization, styling, assets, demo behavior and test assertions. Do not add barrels, path aliases, new packages or frameworks, or split pages in this scope. New work must respect these boundaries and the repository's [agent instructions](../AGENTS.md) and [registered roadmap details](WEB_Roadmap_Details.md). Regression acceptance requires the existing full build and controlled browser checks plus all four live Identity lanes against the preserved API pin; it does not establish visual, SITE or production acceptance.


## Common asset workspace standard

Follow [WORKSPACE_STANDARD.md](WORKSPACE_STANDARD.md) for shared visual and interaction rules, canonical workspace identity, reuse and acceptance. Existing module boundaries and dependency direction remain authoritative.
