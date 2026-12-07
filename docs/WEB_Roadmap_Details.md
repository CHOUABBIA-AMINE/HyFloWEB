# HyFloWEB Roadmap Details

[WEB_API_ROADMAP.md](WEB_API_ROADMAP.md) holds shared delivery status and dependencies. This file holds the implementation envelopes for WEB tasks. Add one envelope for each selected task before implementation. Use its shared roadmap ID and record any existing repository task ID as a cross-reference.

Use the API dependency and contract from its authoritative repository. A browser fixture can support development while that dependency is open. State explicitly whether acceptance requires the running backend.

## Required fields for each implementation envelope

| Field | What to record |
|---|---|
| Task and baseline | Shared roadmap ID and title, repository task ID if assigned, owner selection, target branch and exact starting commit. |
| Outcome and boundaries | Minimum usable result, intended user or caller, supported scope, what is configurable, and work deferred to another task. |
| Dependencies and contracts | Required task IDs, pinned source or contract revisions, interface or behavior changes, and known readiness gates. |
| File allowlist | Exact repository-relative files to create, update or delete, with a short purpose for each. Write `None` for empty groups. |
| Implementation | Affected routes and components, API calls and response handling, authorization-driven affordances, loading and failure states, and test fixtures. |
| Acceptance | Concrete positive and negative cases, existing checks to rerun, final evidence needed and known limitations. |
| Publication and result | Exact proposed commit message. After publication, record result commit, exact-SHA CI link and observed state, and acceptance evidence. |

## Current envelope register

No new task envelope is approved by the creation of this file. R02 has an existing session client and fixture-based tests. Define the live backend smoke-test scope and evidence before the next implementation stage.

## R02 — Verify the live Identity journey in HyFloWEB

**Selection.** Owner `Next`, 2026-12-03. Registration only. R02 remains `in_progress`. HyFloWEB baseline `4a920643dcb3aa91e8b23edf9c18f2e818045ff8`, parent `e4df375881b314220d70298314eb3a0de9d0e758`, tree `2592c19ad287dea439c26ed2e862bd12e4bdbc72`. [HyFloWEB Build #9](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47111635835) and [HyFloAPI Build #181](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47111639489) passed on the exact R01 acceptance heads.

**Outcome and boundaries.** Verify that the existing HyFloWEB API-mode browser session works through the Vite proxy with a running HyFloAPI and disposable MySQL. Preserve the existing demo and intercepted-API suites. Test only the Identity journey. Scope selection, operational data and production configuration belong to later work.

**Dependencies and contracts.** R01 is accepted on [HyFloAPI Build #180](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47110278606). Pin the live test backend to implementation SHA `405159b80e4f8df681c1d8441052a28890e3161f`. Reuse its public source, Java 25, MySQL 8.4 and existing disposable development startup. Provision an ephemeral synthetic first-use account via `POST /hyflo/api/v1/setup/initialize` before the browser run. This uses the running API's setup contract and does not re-import R01's test-only SQL. Exercise `POST /hyflo/api/v1/auth/login`, `POST /hyflo/api/v1/auth/refresh`, `GET /hyflo/api/v1/me/profile` and `POST /hyflo/api/v1/auth/logout` under the existing `/hyflo/api` proxy. Use the existing access and session lifetime configuration to make server-driven refresh and expiry observable.

### Implementation allowlist

| Operation | Exact path | Purpose |
|---|---|---|
| Create | `playwright.live.config.ts` | Dedicated Chromium live configuration using API-mode preview and the configured loopback API origin. |
| Create | `tests/identity.live.spec.ts` | Real browser Identity smoke cases covering success, refresh, logout and errors. |
| Create | `.github/ci/run-live-identity.sh` | Start isolated MySQL and the pinned API, provision the synthetic account, run the browser suite and clean up on exit. |
| Update | `.github/workflows/build.yml` | Add a dedicated live Identity job without weakening the current verification job. |
| Update | `README.md` | Document live CI and local execution, required inputs and what the suite proves. |
| Delete | None | Preserve existing client behavior and tests. |

**Implementation.** Check out the backend at the pinned SHA for the dedicated job and build its executable with the existing Maven wrapper. Run browser, API and MySQL on the isolated runner with loopback-bound API and database ports. Wait for actual API health, require setup success, and generate synthetic secrets per run. Keep authentication values out of committed files, logs and browser artifacts. Use the existing WEB API client and live responses for every success and error case. A separate API-mode preview targeting a confirmed unavailable loopback endpoint can exercise the genuine proxy failure. Keep all new coverage independently identifiable in CI.

**Acceptance.** The browser rejects an invalid login without entering the shell and shows a usable error for an unavailable backend. A valid login loads the real synthetic account's profile. The browser observes successful refresh with a new server-issued session token, and logout revokes the session and returns to sign-in. A separate session reaches its actual server-configured expiry and returns to sign-in with the existing notice. Assert visible behavior and real network responses without intercepting Identity requests. Verify the exact HyFloWEB implementation SHA and pinned API SHA with passing ordinary and live CI jobs. No fixture-only or skipped live run closes R02.

**Publication.** Registration commit `docs(roadmap): register R02 live identity smoke envelope` appends only to this file. After registration CI passes, the next owner `Next` selects implementation commit `test(identity): verify live browser sessions against HyFloAPI` within the allowlist above.

### R02 acceptance — 2026-12-03

**Result.** Accepted on HyFloWEB implementation commit [`fa13215f52cc6ced5496afb4b0bb9022a3e08dd0`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/fa13215f52cc6ced5496afb4b0bb9022a3e08dd0). [HyFloWEB Build #11](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47113431604) passed both jobs on that SHA. The normal verification job passed the build and all 9 existing browser cases. The [live Identity job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47113431604/job/144277956807) logged both exact source SHAs, built HyFloAPI `405159b80e4f8df681c1d8441052a28890e3161f`, provisioned the synthetic account through first-use setup, and passed all 4 live browser cases against disposable MySQL 8.4.

**Verified scenario.** Through the WEB proxy, a rejected login stayed outside the application, a valid login loaded the real synthetic profile and rotated the server-issued tokens, and logout returned to sign-in and revoked the bearer. A separate browser session returned to sign-in at server-configured expiry. A preview with an unavailable upstream showed the sign-in error. The live suite used no intercepted Identity responses.

**Boundary.** This is synthetic development acceptance for the Identity journey. The next delivery item is HyFloAPI R03 envelope registration for authorized operating scopes.

## WEB-CI-01 — Route documentation-only HyFloWEB pushes

**Selection.** Owner `Next` after the HyFloWEB full-suite routing finding, 2026-12-03. Registration only, in progress. HyFloWEB baseline `ae0f440644094622fb037063f18e2b4948768128`, parent `fa13215f52cc6ced5496afb4b0bb9022a3e08dd0`, tree `7117d148e828bc77bb6501983d463121ac27e694`. [HyFloWEB Build #12](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47114273913) passed, but the documentation-only acceptance commit ran both `verify` and `live-identity`. [HyFloAPI Build #182](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47114277575) used its documentation lane on the corresponding shared-roadmap update. This WEB maintenance stage precedes the next R03 delivery selection.

**Outcome and dependencies.** Use the existing HyFloWEB push and manual workflow. A push whose entire commit range changes only regular Markdown files under `docs/` or the root `README.md` runs Markdown validation and a final status check. All other changes run the existing full build. Manual dispatch, a first push, an unavailable or invalid base, a non-ancestor base or an uncertain diff fall back to full verification. Use the HyFloAPI router as the reference for changed-path classification and local Markdown link checks. No cross-repository runtime dependency is required.

### Implementation allowlist

| Operation | Exact path | Purpose |
|---|---|---|
| Create | `.github/ci/verify_docs.py` | Classify pushes from the complete Git diff and check changed Markdown for valid UTF-8, balanced fences and existing repository-relative link targets. |
| Create | `.github/ci/test_verify_docs.py` | Exercise real Git routing fixtures and Markdown validation with Python's standard library. |
| Update | `.github/workflows/build.yml` | Add route, documentation and final result jobs. Gate the existing `verify` and `live-identity` jobs on the full lane and retain their checks and API pin. |
| Delete | None | Preserve existing workflow behavior for code and mixed changes. |

**Implementation.** Check out the selected SHA with enough history for the before-to-head diff. A move across the Markdown boundary or a symlink change runs full verification. Deleted Markdown can be classified as documentation, with validation limited to files present at the new SHA. Keep the current `verify` and `live-identity` job names and test steps. Make the final status fail if routing fails or the expected job results disagree with the selected lane. A documentation-only run must not provision Node, a browser, Java, MySQL or HyFloAPI for its validation job.

**Acceptance.** Test documentation-only, mixed, code-only, cross-boundary rename, deletion, symlink, invalid before SHA, missing base, non-ancestor and manual-dispatch cases. Include valid Markdown and a failing repository-relative link or unclosed fence. Confirm the implementation SHA selects full verification because it changes workflow and script files, and that the existing ordinary and live jobs pass along with the routing fixtures and final status. On the next documentation-only push, verify the Markdown job and final status pass while both full jobs are skipped. Use that push as direct hosted evidence for the documentation lane.

**Publication.** Registration commit `docs(ci): register HyFloWEB documentation routing envelope` appends only to this file. After registration CI passes, the next owner `Next` selects implementation commit `ci(web): route documentation-only pushes to Markdown checks` within the allowlist above.

### WEB-CI-01 hosted documentation check — 2026-12-03

**Full route evidence.** [HyFloWEB Build #14](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47117179353) passed on implementation commit [`07d0b2502e7f3bf27547a1b0af1c445571eff726`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/07d0b2502e7f3bf27547a1b0af1c445571eff726). The route job passed all eight routing and Markdown tests and selected `full` for the workflow and script changes. The browser verification, live Identity and final result jobs passed. The documentation job was skipped for that run.

**Documentation route verification.** This commit updates only this Markdown file. Acceptance requires the exact-SHA workflow to select `docs`, pass the Markdown and final result jobs, and skip both `verify` and `live-identity`. Review that hosted run before closing WEB-CI-01. R03 remains the next delivery selection after this maintenance task.

### WEB-CI-01 acceptance — 2026-12-05

**Status.** Completed. [HyFloWEB Build #14](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47117179353) verified the full lane on implementation SHA `07d0b2502e7f3bf27547a1b0af1c445571eff726`. All eight routing fixtures, browser verification, live Identity and the final result passed.

**Documentation lane evidence.** [HyFloWEB Build #15](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47117877010) completed successfully on Markdown-only commit [`345c64696f88e901f0882a116469b94b87a28796`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/345c64696f88e901f0882a116469b94b87a28796). The route selected `docs`, the documentation job checked `docs/WEB_Roadmap_Details.md`, and the final result passed. Both `verify` and `live-identity` were skipped. The next delivery selection is HyFloAPI R03 envelope registration.

## R04 — Select an authorized operating scope

**Selection.** Owner `Next`, 2026-12-06. Register the implementation envelope in HyFloWEB. The WEB baseline is `057e54a8e2ed16dfafba368d0182a2830679e362`, parent `b6ca65042dbc36774a3eba2cd69b8fa634e21cad`, tree `ab36225397b2cef1dd50b03d9c6f5ad965f68e2d`. [HyFloWEB Build #17](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47630403466) and [HyFloAPI Build #186](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47630402061) passed their documentation lanes on the exact R03 closure heads. The API closure head is `6195e5164baf118e1f1d251ee9e05c5b9ea886d4`, parent `f69d56f4e25ce05d9d5955e6d2f091410de56698`, tree `ea95b61fd7b2779a09d65910ff7f190682fe9233`. R02 supplies the authenticated browser session. R03 supplies the operating-scope contract and passed [HyFloAPI Build #185](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47538695067) on `f69d56f4e25ce05d9d5955e6d2f091410de56698`.

**Outcome.** After sign-in in API mode, users can choose a pipeline system they are authorized to operate and review their available systems in the read-only scope register. Reuse the header picker and the existing `/administration` route for the register. Keep the API selection in memory for the current session. Select the only scope automatically when the complete list has one entry. When several scopes exist, ask the operator to choose. On a switch, replace the displayed scope context and remount the scoped outlet so prior workspace state clears. Provide the server-issued ID in the API workspace context for later operational reads. R05–R07 deliver the inventory, graph and asset calls. Preserve the independent demo picker, fixtures and browser preferences.

**API contract.** Use the existing same-origin proxy for authenticated `GET /hyflo/api/v1/me/operating-scopes` and pin live verification to `f69d56f4e25ce05d9d5955e6d2f091410de56698`. Consume `items[]` with string `scopeId` and `label`, plus nullable decimal-string `nextAfterId`. Keep IDs and cursors as strings. Send `afterId` only on continuation. Show the first page promptly and let users load additional pages from the register. Share the same options with the picker. Guard against repeated cursors, duplicate IDs and unusable responses. Use the existing in-memory session and token rotation for requests. Keep tokens inside the session hook and reuse the current single-flight refresh on an authentication failure when the session can still refresh. Limit a scope read to one retry after refresh.

**Workspace behavior.** Show localized loading, empty, denied and unavailable states, with a retry for a failed read. An empty list permits profile and logout. Reload the register from page one to recheck access. Clear any prior selection and pending scope state on session exit or replacement. Ignore late responses from an older session or superseded load, including continuation responses. If reload invalidates the selection, clear the affected workspace state and determine the selection from the new authorized results. HyFloAPI remains authoritative for grants and resource access. No browser-side grant editing, new backend endpoint, schema change, or demo substitution in API mode.

### R04 implementation allowlist

| Operation | Exact path | Purpose |
|---|---|---|
| Create | `src/useOperatingScopes.ts` | Own the API-mode page, request lifecycle and selection state. |
| Update | `src/identityApi.ts` | Read and validate the R03 response through the existing request path. |
| Update | `src/useApiSession.ts` | Supply a session-bound scope read with bounded refresh and stale-session protection. |
| Update | `src/App.tsx` | Pass live scope state into the shell and enable the API-mode read-only register. |
| Update | `src/Shell.tsx` | Render live picker options and reset the scoped outlet on a selection change. |
| Update | `src/Navigation.tsx` | Expose the read-only scope register in API mode. |
| Update | `src/Workspaces.tsx` | Render the current scope context and the live register, with reload and continuation. |
| Update | `src/i18n.ts` | Provide English, French and Arabic scope states and actions. |
| Update | `src/styles.css` | Fit the picker and register controls into the existing responsive shell. |
| Update | `tests/identity.spec.ts` | Cover picker, register, paging, failures and late responses using controlled browser fixtures. |
| Update | `tests/identity.live.spec.ts` | Verify the live empty-scope response through the Vite proxy after synthetic sign-in. |
| Update | `.github/workflows/build.yml` | Move the existing live backend pin to the accepted R03 API SHA. |
| Delete | None | |

**Acceptance.** The deterministic API-mode browser suite must cover initial loading, a sole scope, multiple scopes and switching, pagination using the returned cursor, an empty list, a failed load and retry, and rejection of stale results after reload or session exit. Verify the visible selected system changes and prior context is cleared. A delayed response must not restore the old state. Verify the live browser receives HTTP 200 with the empty R03 page from the pinned HyFloAPI and displays the empty state while keeping profile and logout usable. Reuse the existing disposable MySQL and first-use account. Multiple-scope UI coverage uses browser fixtures. Backend grant isolation and multiple authorized scopes are covered by R03's MySQL tests; operational result switching is verified when R07 wires the first live reads. Require `npm run build`, ordinary Playwright verification and the live Identity job to pass on the exact WEB implementation SHA.

**Publication.** Registration appends only to `docs/WEB_Roadmap_Details.md` with commit `docs(roadmap): register R04 operating scope selector envelope`. Verify the documentation lane before a subsequent owner `Next` selects implementation with commit `feat(workspace): select authorized operating scopes`.

### R04 acceptance — 2026-12-06

**Status.** Completed for development acceptance. [Implementation `72e68f9`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/72e68f922eb6e4454d3e8ef0dcc1480c05de87c1) delivered the operating scope picker and read-only register. [Build #19](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47632165293) passed regular browser verification. Its live job stopped at the checkout guard because the runner still expected the prior API revision. [Correction `64af5e9`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/64af5e93a6445e9b60d7451dd23f1015b06b1b5c) aligned the runner with the accepted R03 pin. [HyFloWEB Build #20](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47632490889) passed on exact WEB SHA `64af5e93a6445e9b60d7451dd23f1015b06b1b5c` against HyFloAPI `f69d56f4e25ce05d9d5955e6d2f091410de56698` and disposable MySQL 8.4.

**Browser evidence.** The regular job passed 13 Playwright tests. Controlled API responses covered initial loading, sole-scope selection, switching between multiple scopes, pagination using exact server-issued IDs and cursor strings, retry, denied access and a late continuation after reload. The live job passed all four Identity cases. The browser received HTTP 200 with an empty operating scope list through the Vite proxy and displayed the empty state. The same scenario verified the real profile, token rotation and logout.

**Scope.** R03 provides the underlying MySQL verification for grant isolation and multiple scopes. R05 and R06 supply the operational reads. R07 verifies switching when those live reads are connected. The next delivery stage is HyFloAPI R05 envelope registration for scoped Overview inventory counts.

## R07 — Connect the scoped Overview and Network workspace

**Selection.** Owner `Next`, 2026-12-06. Register the implementation envelope in HyFloWEB. WEB baseline `a32d2f7523db5623db6bbfe366b4d65edadf344f`, parent `d35fc94847da326260807850757611097df8d58d`, tree `3a1fe2ec1a7ba2f084ba6ecdeacccc89e66a1238`. [HyFloWEB Build #23](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47640112259) and [HyFloAPI Build #193](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47640109522) passed on the R06 closure heads. API closure `f8d843ac5c1d920bcb4f848b45d702b9f3df8ef6`, parent `9fa04b8246108b7a9c5ee004ef1f71010a2f4c43`, tree `e74cf91e1f4e8b7e6f4a7908b52c9ed6054fa413`. R04 supplies the scope picker and session behavior. R05 passed [Build #189](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47637836636). R06 passed [Build #192](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47639395466). Pin live WEB verification to the R06 implementation SHA `9fa04b8246108b7a9c5ee004ef1f71010a2f4c43`, which also contains R05.

**Outcome and routes.** In API mode, render the existing Overview inventory row from R05 on `/overview`. Display the pipeline-system count, distinct pipeline count, station count and inlet/outlet terminal counts, including verified zeros and the inventory date. On `/network`, show the current graph using server-supplied nodes and from/to connections. Keep orientation and stored direction visible, and allow opening an authorized linked facility. Use native links and a readable text or card layout for directed connections because the contract supplies no layout coordinates. On `/network/assets`, support literal search, incremental pagination and opening facility detail at `/network/assets/:id`. Use the same read-only facility register on `/engineering`. The detail view shows label, code and facility type and links back to the workspace. Label the latest published reference as system context and display the revision number and date when available. Unpublished systems display the absence of a published reference. Keep current topology distinct from historical revision content. Preserve the existing demo routes and separate fixture mode. R07 covers Overview row 1 only. Transported volumes, personal alarms and tasks require their own API contracts.

**API integration.** Use the selected server-issued `scopeId` unchanged and call the existing same-origin `/hyflo/api/v1` routes. Read `GET /overview/inventory`, `GET /network/graph`, `GET /network/assets` with optional `q` and `afterId`, and `GET /network/assets/{assetId}`. Preserve asset, node, connection, revision and cursor IDs as strings. Validate the response scope and minimum shape before use. Encode route IDs and query values once. Keep access tokens in the session hook. Reuse the current authenticated read and single-flight refresh rules, with at most one retry after a 401. The client uses a 403 to display a permission or record-unavailable state. It shows 503 or a failed request as unavailable with retry. It only shows an empty state after a successful empty response. Do not request these reads until there is a selected scope.

**Scope and request lifecycle.** Use the existing keyed outlet to clear old workspace state when the selection changes. Cancel in-flight reads on scope change, query replacement, navigation and sign-out. Discard settled responses from the older scope, query or session before committing UI state. On a scope switch from a facility detail route, return to the Network view and never carry the old asset ID into a new-scope request. Asset search starts from page one on a query change, preserves order and appends only unique IDs from the current query. Treat repeated cursors as a failed page. Preserve the user's ability to retry a failed continuation. Localize all new visible labels and states in English, French and Arabic. Keep the read-only registration, loading, empty and unavailable states accessible by keyboard and screen reader.

### R07 implementation allowlist

| Operation | Exact path | Purpose |
|---|---|---|
| Create | `src/workspaceApi.ts` | Define and validate the R05 and R06 wire responses. |
| Create | `src/useScopedRead.ts` | Manage cancellable scope and request-bound reads with retry. |
| Create | `src/ApiWorkspaces.tsx` | Render live Overview, graph, facility register and detail. |
| Create | `tests/workspace.spec.ts` | Verify scope switching, permitted navigation and API edge states with controlled browser responses. |
| Create | `.github/ci/r07-live-network-fixture.sql` | Provision synthetic Network and inventory data for the isolated live R07 scenario. |
| Update | `src/identityApi.ts` | Reuse the shared same-origin JSON request for authenticated workspace reads. |
| Update | `src/useApiSession.ts` | Expose a stable session-bound read without exposing tokens to workspace code. |
| Update | `src/App.tsx` | Wire live routes and return from stale facility details when scope changes. |
| Update | `src/Shell.tsx` | Expose the live request context through the existing keyed workspace outlet. |
| Update | `src/Navigation.tsx` | Offer Network and Engineering in API mode using the existing navigation. |
| Update | `src/Workspaces.tsx` | Reuse existing inventory presentation and operating-scope state where applicable. |
| Update | `src/i18n.ts` | Localize workspace labels, empty states and actions. |
| Update | `src/styles.css` | Fit graph, register and inspector content in the existing responsive workspace. |
| Update | `playwright.config.ts` | Include the dedicated workspace spec in the existing API-mode project. |
| Update | `tests/identity.live.spec.ts` | Add the R07 live journey with real workspace responses. |
| Update | `.github/workflows/build.yml` | Pin the live API checkout to R06 and pass the same expected SHA to the runner. |
| Update | `.github/ci/run-live-identity.sh` | Preserve the unseeded Identity cases, then load the R07 fixture and run the live workspace test. |
| Delete | None | |

**Live fixture.** Use the existing Java 25 and disposable MySQL 8.4 job, Vite proxy and synthetic first-use company. Before seeding, run the four existing live Identity tests, including the empty-scope proof. Afterward load fixture rows in a transaction with foreign-key checks enabled, only into the job-owned MySQL container. Resolve the synthetic company and existing company grant for the setup account from their unique keys. Link only `operating-scope.read`, `overview-inventory.read` and `network.read` from the existing capability catalog to that grant's company role. Add two systems under that company. Seed one system with one pipeline, one station, one outlet terminal, a two-node directed connection and a separate published system revision reference. The second system has zero inventory beyond its own system count, an empty graph and no publication. The fixture adds no production or development migration. Verify both CI checkout pin and runner guard against the same expected SHA.

**Acceptance.** In the deterministic browser suite, cover exact same-origin scoped requests, inventory zeros versus failures, visible direction and publication context, graph-linked detail, search and second page, Engineering register parity, 403 and 503 handling, and the absence of data returned late from a previous scope or query. In the live browser use the synthetic account to sign in, select the populated system, verify counts `1 / 1 / 1 / 0 / 1` in API responses and on screen, open a facility from the graph, and check its displayed system revision. Switch to the second scope while the detail is open, verify return to Network, empty topology and `1 / 0 / 0 / 0 / 0` inventory counts. Verify no facility from the old scope remains visible. Keep real responses in the live journey without Playwright route substitution. Require the ordinary TypeScript and Playwright checks, the four existing live Identity cases and the new live workspace scenario on the exact R07 implementation SHA. Backend authorization coverage remains in R03, R05 and R06.

**Publication.** Registration appends only to `docs/WEB_Roadmap_Details.md` with commit `docs(roadmap): register R07 scoped Overview and Network envelope`. Once documentation CI passes, the next owner `Next` selects implementation commit `feat(workspace): connect scoped Overview and Network reads` within the allowlist.

### R07 acceptance — 2026-12-06

**Status.** Completed for development acceptance. [HyFloWEB Build #25](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47641028698) passed on WEB SHA `06bf4a4cf89ab90bb43196b4b41995b2d6475dfb` against pinned HyFloAPI `9fa04b8246108b7a9c5ee004ef1f71010a2f4c43` and disposable MySQL 8.4.

**Browser evidence.** The regular job passed 16 Playwright tests. The four existing live Identity cases passed before seeding. The R07 live workspace case then signed in, chose the populated system, confirmed one system, one pipeline, one station, zero inlet terminals and one outlet terminal in the API and Overview, and opened a graph-linked facility with its system publication reference. Switching from that detail to the second scope returned the operator to Network, cleared the previous facility, displayed an empty graph and showed one system with zero pipelines, stations and terminals.

**Scope.** Synthetic browser fixtures covered paginated search, Engineering register, denied and unavailable responses, and delayed results from a superseded scope or search. Live verification covered Overview row 1, the current graph and the facility inspector. R08 is the next delivery stage for the scoped manual observation API. Transported volumes and personal alarms and tasks have separate roadmap tasks.

## R07.1 — Live 1D Network schematic

**Selection.** Owner `Next`, 2026-12-06, after selecting the nearest Network representation. Register one WEB implementation stage immediately after R07 and before R08. WEB baseline `4ddb966757109ebda46dba5663297dfe66e7a6cd`, parent `06bf4a4cf89ab90bb43196b4b41995b2d6475dfb`, tree `e9756f4d32e481d5c4d5e4b90c256ee38c2d47cc`. [HyFloWEB Build #26](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47641428332) and [HyFloAPI Build #194](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47641430866) passed on the exact R07 closure heads. API closure `3e397e5d6b0cce7183b8883bbb0dc4c8c55e3163`, parent `f8d843ac5c1d920bcb4f848b45d702b9f3df8ef6`, tree `0d3d89faa69b072417be4fbe5fe8d346a10c4671`. [Build #25](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47641028698) already verified the live R07 journey with the R06 API pin `9fa04b8246108b7a9c5ee004ef1f71010a2f4c43`, disposable MySQL 8.4 and two synthetic scopes.

**Outcome.** Add a readable, horizontal schematic to the API-mode `/network` workspace. The same live R06 graph drives the schematic and the existing connection list. Use the earlier [linear demo layout](https://github.com/CHOUABBIA-AMINE/HyFloWEB/blob/b68a077a2d7bb0bc3ec3cffa1a6f0d7f4dfc6e83/src/Workspaces.tsx#L55) as a visual reference. Preserve the recorded from/to direction and display the stored flow-direction code. Use stable server IDs and node labels. A node with a server-supplied facility ID links to the existing facility inspector. Standalone nodes remain readable. Facility-specific categories beyond the supplied node labels can be seen in the inspector. Label the schematic **Not to scale**. It represents current topology and retains the separate latest-published-system reference. Map geometry, elevations and historical graph reconstruction are separate work.

### Nested work

| ID | Deliverable |
|---|---|
| R07.1.1 | Render nodes and connections in horizontal lanes. Use a deterministic order for disconnected components, branches, cycles and parallel connections. Draw direction from the graph endpoints. Keep each node discoverable once per diagram, and represent return or cross-lane connections with labeled directed links where a continuous connector would clutter the layout. Use the existing operational scope and graph response for every system. |
| R07.1.2 | Connect the diagram to the existing facility detail route through native links. Preserve the companion connection list, loading, empty, unavailable and retry behavior. Keep labels localized in English, French and Arabic. On narrow screens, keep the diagram scrollable, keyboard reachable and readable. |
| R07.1.3 | Extend mocked browser coverage with a branched or cyclic graph, stable order, and stale responses. Extend the pinned live R07 journey to open a facility from the schematic and switch to the existing empty scope. |

**Implementation.** Reuse the scoped read, validated graph DTO, keyed workspace and asset detail navigation. One successful graph load supplies both representations. Use layout ranks for the horizontal axis, branch lanes for paths and stable IDs for ties. Preserve connection labels and directions when a branch rejoins or a cycle closes. Keep SVG or CSS connectors presentational and use semantic DOM content for node links and accessible connection text. No additional API request, package dependency, schema, fixture SQL or product route is required. The existing scope switch cancels old reads and leaves a facility detail route before opening the new graph.

### R07.1 implementation allowlist

| Operation | Exact path | Purpose |
|---|---|---|
| Create | `src/NetworkSchematic.tsx` | Render the deterministic schematic and linked facilities from the validated R06 graph. |
| Update | `src/ApiWorkspaces.tsx` | Insert the schematic in the current Network workspace and reuse the shared graph and inspector links. |
| Update | `src/styles.css` | Style responsive lanes, directed connections and visible focus. |
| Update | `src/i18n.ts` | Localize the schematic heading, direction and scale labels. |
| Update | `tests/workspace.spec.ts` | Exercise the diagram, its branch and cycle behavior, scope switching and a delayed former-scope graph. |
| Update | `tests/identity.live.spec.ts` | Verify live diagram navigation and the empty-scope transition in the existing R07 journey. |
| Delete | None | |

**Acceptance.** A browser using the pinned API and disposable MySQL signs in, selects the populated system, reads its schematic, opens a linked facility directly from it and switches to the empty system. The old facility and schematic are cleared, the Network route returns to its empty state, and no diagram is shown until a current graph is available. Controlled browser responses additionally verify branch or cycle readability, directions, keyboard activation, and rejection of stale graph results after a switch. A failed graph request shows the existing unavailable state and retry. Require the production build, ordinary Playwright suite, four live Identity cases and live workspace case to pass on the exact WEB implementation SHA.

**Publication.** Registration commit `docs(roadmap): register R07.1 live Network schematic` appends this envelope and updates the HyFloWEB shared roadmap copy. The HyFloAPI mirror uses `docs(roadmap): synchronize R07.1 schematic planning`. After both documentation checks pass, a subsequent owner `Next` selects `feat(network): draw the live schematic` within the WEB allowlist. R08 follows this work in the delivery sequence.

### R07.1 acceptance — 2026-12-06

**Status.** Completed for development acceptance. [HyFloWEB Build #28](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47651225818) passed on HyFloWEB implementation SHA [`cd002b6624b2cb8dd539403eca59b458e84d0d59`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/cd002b6624b2cb8dd539403eca59b458e84d0d59) with the pinned HyFloAPI [`9fa04b8246108b7a9c5ee004ef1f71010a2f4c43`](https://github.com/CHOUABBIA-AMINE/HyFloAPI/commit/9fa04b8246108b7a9c5ee004ef1f71010a2f4c43) and disposable MySQL 8.4.

**Browser evidence.** The production build and all 18 regular Playwright cases passed. Controlled browser responses covered branches, cycles, parallel connections, deterministic ordering, keyboard navigation, retry and stale graph responses. The [live browser job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47651225818/job/146087545058) passed four Identity cases and the Network journey. The live browser displayed the schematic for the populated synthetic system, opened its linked station directly from the diagram and switched to the empty scope. The previous diagram and facility cleared and the Network empty state appeared.

**Scope and next stage.** R07.1 delivers the scoped, not-to-scale schematic. Geographic mapping and elevation remain future work. The next delivery selection is HyFloAPI R08 envelope registration for a scoped manual observation, subject to the documentation checks for this closure.

## R07.2.2 — Show a geographic Network map

**Selection.** Owner `Next`, 2026-12-06. Register the WEB envelope for R07.2.2, formerly proposed as R39.3. HyFloWEB baseline `e7557bcded2aeee069cbb4a35d4802af6476181d`, parent `33f877228368fea22ba854e6fc902be565bb10ed`, tree `0b4ff522a4c83318d579c251cdfd0c3be80a36d9`. [HyFloWEB Build #31](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47655484757) and [HyFloAPI Build #200](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47655481509) passed on the acceptance documentation heads. R07 supplies the existing scoped workspace and R07.2.1 supplies the route contract. Pin the live checks to [HyFloAPI `bb283d776aad0a9b26cc46c24cb61b97945ed842`](https://github.com/CHOUABBIA-AMINE/HyFloAPI/commit/bb283d776aad0a9b26cc46c24cb61b97945ed842), accepted on [Build #199](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47654038781).

**Workspace and selection.** Add a Map view at `/network?view=map` inside the existing API-mode Network workspace. Keep the schematic as the default at `/network`. Use native links for view navigation and keep the existing asset register and inspector available. In Map, load the authorized pipeline page using the active operating scope, show a keyboard-accessible pipeline picker, and load additional pages using the server cursor. Auto-select one pipeline only when the first page establishes that it is the sole result. Otherwise let the operator select a pipeline. Reuse the existing API session, workspace read hook and scope outlet. Clear old geometry immediately when the scope or pipeline changes and abort or discard stale responses. Keep map-related reads lazy until the Map view is active.

**Pinned contract.** Use `GET /hyflo/api/v1/network/pipelines?scopeId=…` with optional `afterId`, then `GET /hyflo/api/v1/network/pipelines/{pipelineId}/geometry?scopeId=…`. Keep IDs as strings. Validate scope, requested pipeline, current-records source, response bounds and finite coordinate ranges before rendering. Reject a repeated or regressing cursor and deduplicate appended entries. Preserve response segment and sample order. Reuse the loading, retry, denied and unavailable displays. A valid scope with no pipelines and a valid pipeline with insufficient route coverage each receive a distinct empty state. Keep labels and states available in English, French and Arabic.

**Map behavior.** Render a north-up route map using the recorded latitude and longitude, with automatic fit to the selected route, a geographic reference label and a readable segment summary. Render each segment as its own line when it has at least two distinct locations. Preserve gaps across segment boundaries and report segments with insufficient samples. Keep the plot responsive and orientation consistent in all languages. The first view uses a local geographic plot without an external basemap or a new package. Show an unspecified datum when the API provides none. The pinned geometry contract supplies no facility IDs. Keep facility navigation in the existing schematic and register for this stage. Leave the elevation profile to R07.2.3.

### R07.2.2 implementation allowlist

| Operation | Exact path | Purpose |
|---|---|---|
| Create | `src/NetworkMap.tsx` | Render the fitted geographic plot and labeled coverage summary from validated samples. |
| Update | `src/ApiWorkspaces.tsx` | Add Map navigation, scoped pipeline selection and state handling. |
| Update | `src/workspaceApi.ts` | Decode and page authorized pipelines and validate scoped geometry. |
| Update | `src/i18n.ts` | Add English, French and Arabic map labels and statuses. |
| Update | `src/styles.css` | Style responsive view navigation, picker and plot. |
| Update | `tests/workspace.spec.ts` | Verify controlled browser states, ordered segments, missing coverage and stale responses. |
| Update | `tests/identity.live.spec.ts` | Extend the existing live Network journey with the real pipeline and geometry reads. |
| Update | `.github/ci/r07-live-network-fixture.sql` | Add synthetic segment and coordinate rows to the existing R07 pipeline while preserving the inventory counts. |
| Update | `.github/workflows/build.yml` | Pin the existing live browser job to the accepted R07.2.1 API SHA. |

**Acceptance.** Controlled browser responses prove that the schematic stays the default and Map loads its own protected reads. Verify pipeline pagination, selection by returned ID, correct scope and pipeline on the geometry request, separate drawable segments, a coverage gap, and rejection of delayed former-scope or former-pipeline data. Verify empty, denied and unavailable states and retry. The live Playwright journey must keep the existing R07 assertions and use actual API responses to open Map for R07 Alpha, verify the route samples and visible map, then switch to R07 Beta and confirm that the previous pipeline and route clear. Reuse the disposable MySQL browser job and the existing synthetic scope fixture. Require the production build, regular browser suite, four live Identity cases and the extended live Network journey on the exact WEB SHA.

**Publication.** Registration commit `docs(roadmap): register R07.2.2 Network map envelope` appends only to `docs/WEB_Roadmap_Details.md`. After documentation CI passes, the next owner `Next` selects implementation commit `feat(network): show the scoped geographic map` within the allowlist.

### R07.2.2 acceptance — 2026-12-06

**Status.** Completed for development acceptance. [HyFloWEB Build #33](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47656543574) passed on HyFloWEB [`eb08781f0dbca62e155a9bf4fd66ff2c0c7a5905`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/eb08781f0dbca62e155a9bf4fd66ff2c0c7a5905). The production build and all 21 regular Playwright cases passed. The [live browser job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47656543574/job/146104211111) confirmed both exact source SHAs, ran against [HyFloAPI `bb283d776aad0a9b26cc46c24cb61b97945ed842`](https://github.com/CHOUABBIA-AMINE/HyFloAPI/commit/bb283d776aad0a9b26cc46c24cb61b97945ed842) and disposable MySQL 8.4, and passed four Identity cases and the extended Network journey.

**Verified map behavior.** Controlled browser cases checked lazy reads, cursor paging and retry, pipeline selection, separate line segments across a coverage gap, denied and unavailable responses, insufficient geometry, and rejection of stale pipeline and scope results. In the live browser, R07 Alpha returned its pipeline and the recorded coordinates for two drawable segments separated by an unsurveyed segment. The map displayed the route and the coverage gap. Switching to R07 Beta returned an empty pipeline page and cleared the previous pipeline, route and segment summary. The live journey also retained the R07 inventory, schematic and facility checks.

**Scope and next stage.** The map plots recorded coordinates locally and identifies unspecified horizontal reference when the source provides none. Facility inspection remains available through the schematic and register. The next Network stage is R07.2.3 elevation profile envelope registration after both acceptance documentation checks pass. It uses the same accepted HyFloAPI contract.

## R07.2.3 — Show a longitudinal elevation profile

**Selection.** Owner `Next`, 2026-12-06. Register the WEB envelope for R07.2.3, formerly proposed as R39.4. HyFloWEB baseline `58575903236d7708d27ba7228801c5501a0af047`, parent `eb08781f0dbca62e155a9bf4fd66ff2c0c7a5905`, tree `a489bd0eace333f88177b5990a57ee1019a54acd`. [HyFloWEB Build #34](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47657527319) and [HyFloAPI Build #201](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47657530040) passed on the map acceptance documentation heads. API documentation head `683c84672ee0acaad5fa02fa77c0670430e4fe46`. The live browser job keeps the accepted R07.2.1 pin [`bb283d776aad0a9b26cc46c24cb61b97945ed842`](https://github.com/CHOUABBIA-AMINE/HyFloAPI/commit/bb283d776aad0a9b26cc46c24cb61b97945ed842), verified on [Build #199](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47654038781).

**Workspace and data.** Add an Elevation view at `/network?view=elevation` alongside the schematic and Map. Reuse the existing authorized pipeline picker, pagination, geometry decoder and scoped reads. Keep the picker and accepted route data mounted when moving between Map and Elevation so the selected pipeline stays the same within that scope. Direct entry into Elevation uses the existing auto-selection rule for a sole pipeline and the picker for multiple pipelines. The schematic stays the default. Reuse the pinned `/hyflo/api/v1/network/pipelines` list and `/hyflo/api/v1/network/pipelines/{pipelineId}/geometry` response. The existing lifecycle must clear prior data on scope or pipeline change, discard late responses and provide the same loading, denial, unavailable, retry and empty-scope behavior.

**Profile.** Show the recorded `chainageKm` on the horizontal axis in kilometres and `elevationM` on the vertical axis in metres. Plot complete recorded pairs as sample points and draw lines only through contiguous samples within one segment in source order. Break the line when either field is missing, the segment changes, or chainage stops increasing. Keep isolated complete samples visible. Show an explicit empty profile when no complete pairs exist and distinguish partial coverage with an accessible segment summary. Display the API elevation reference or label it unspecified when the source provides none. Keep axes and the summary readable in English, French and Arabic, including in the right-to-left layout. Use the existing frontend stack and live fixture. Scope is a read-only elevation profile from recorded samples.

### R07.2.3 implementation allowlist

| Operation | Exact path | Purpose |
|---|---|---|
| Create | `src/NetworkElevationProfile.tsx` | Render recorded samples, labeled axes, coverage gaps and the accessible segment summary. |
| Update | `src/ApiWorkspaces.tsx` | Add Elevation navigation and share the existing pipeline picker and geometry read with Map. |
| Update | `src/i18n.ts` | Add localized profile labels, coverage states and reference text. |
| Update | `src/styles.css` | Style the responsive profile, axes and summary. |
| Update | `tests/workspace.spec.ts` | Verify values, gaps, coverage and scoped browser behavior with controlled responses. |
| Update | `tests/identity.live.spec.ts` | Extend the live R07 journey to verify elevations and gaps from the existing MySQL fixture. |

**Acceptance.** Controlled Playwright tests must verify position and units for known pairs, including zero or negative elevation, gaps for each nullable field and between segments, partial coverage, insufficient data, reference text and clearing of superseded requests. Verify that Map and Elevation retain the selected pipeline and route data when switching views. In the live R07 journey, use the actual pipeline and geometry responses for R07 Alpha to verify the recorded pairs, the unsurveyed segment and the unspecified elevation reference. Switch to R07 Beta and verify the previous pipeline and profile disappear. Preserve the accepted Map and schematic checks. Require the production build, regular browser suite, four live Identity cases and extended Network journey on the exact WEB implementation SHA.

**Publication.** Registration commit `docs(roadmap): register R07.2.3 elevation profile envelope` appends only to `docs/WEB_Roadmap_Details.md`. After documentation CI passes, a subsequent owner `Next` selects implementation commit `feat(network): show the scoped elevation profile` within the allowlist.

### R07.2.3 acceptance — 2026-12-06

**Status.** Completed for development acceptance. [HyFloWEB Build #36](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47658616291) passed on HyFloWEB [`ed1fdf26412f2f77be6657333cd0950d15ca8927`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/ed1fdf26412f2f77be6657333cd0950d15ca8927). The production build and all 23 regular Playwright cases passed. The [live browser job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47658616291/job/146110805795) confirmed both exact source SHAs and passed four Identity cases and the extended Network journey against [HyFloAPI `bb283d776aad0a9b26cc46c24cb61b97945ed842`](https://github.com/CHOUABBIA-AMINE/HyFloAPI/commit/bb283d776aad0a9b26cc46c24cb61b97945ed842) and disposable MySQL 8.4.

**Verified elevation behavior.** The controlled browser tests covered plotted zero and negative elevations, breaks for missing samples and segment boundaries, partial and empty coverage, reusable selection when switching between Map and Elevation, and clearing a superseded route. The live journey verified the recorded pairs in the R07 Alpha API response, the isolated west sample, the unsurveyed segment, the two usable east samples and the unspecified elevation reference. It confirmed that switching to R07 Beta cleared the previous pipeline and profile. The live schematic, map and inventory assertions passed in the same journey.

**Scope and next stage.** The profile uses recorded chainage in kilometres and elevation in metres. Acceptance covers the synthetic development fixture and retained API pin. The next delivery stage is HyFloAPI R08 envelope registration for a scoped manual observation after both acceptance documentation checks pass.


## R07.3.1 — Geographic basemap and single-route proof

**Selection.** Owner `Next`, 2026-12-06. Registration only; implementation requires a subsequent owner Next after exact-SHA registration CI passes. WEB baseline `82d16c2c17673790a68ddeac8826383b4e224869`, parent `3494a16ef167d6a2f31f8ae93cd5337d842320d8`, tree `a0e57c1478bc25f3b7dc13defe24f854b7c43a07`. [HyFloWEB Build #38](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47663369380) and [HyFloAPI Build #203](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47663364891) passed on synchronized roadmap heads. API main `6c1b46461a1a5ab94acfc15deca949d962ba3f55`, tree `21fda968b7e22ed2b95e41576c9077e0a5f6f382`. The [shared roadmap](WEB_API_ROADMAP.md#r073--interactive-gis-network-registered-2026-12-06) remains Planned until shared status reconciliation; this envelope records the owner-selected registration stage. R08 remains later in delivery order.

**Outcome and scope.** Replace the default local route plot experience with a real interactive geographic map in the existing `/network?view=map` workspace for one authorized pipeline. Preserve the local plot as an explicitly identified non-georeferenced fallback for absent reference, unavailable GIS or unsupported rendering. Keep pipeline selection, list paging, existing protected reads, schematic, asset register and elevation view. Show land, water, country outlines and populated places, plus the selected route as separately styled geographic line features. Provide pan, zoom, north-up orientation, fit-to-route and keyboard-accessible controls. This is the first GIS proof, not the complete infrastructure map; system-wide routes, facilities, classification, advanced layers and acceptance remain R07.3.2–7. No API, schema, authorization, production deployment or real survey change.

**Dependencies and immutable contract pin.** R07, R07.2.1 and R07.2.2 are accepted. Retain the live test backend at [API bb283d7](https://github.com/CHOUABBIA-AMINE/HyFloAPI/commit/bb283d776aad0a9b26cc46c24cb61b97945ed842), [Build #199](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47654038781). Reuse GET /hyflo/api/v1/network/pipelines?scopeId=… and GET /hyflo/api/v1/network/pipelines/{pipelineId}/geometry?scopeId=… with the accepted IDs, limits, sequence, current-records source and existing stale-response checks. The API explicitly returns null horizontalReference and elevationReference for the current schema; no verified CRS is available from that backend. Do not change response decoding to manufacture one.

**Coordinate safety.** Explicit WGS 84 / EPSG:4326 contract metadata permits the verified-reference rendering branch (not a survey-accuracy assertion). Use longitude, latitude order, Web Mercator display and finite/projectable geographic bounds; do not silently clamp coordinates beyond the supported projection range. Preserve independent segment lines, missing/insufficient samples and sequence, including antimeridian-aware fit or explicit unsupported display state. Unknown reference defaults to the local unreferenced plot with a clear warning. Offer an explicit per-route operator opt-in to a development-only approximate GIS preview assuming WGS 84, marked persistently as unverified and not suitable for engineering use; this is a presentation assumption, not stored metadata, authority or a transformed datum. Never use this opt-in for a known unsupported CRS. Clear the opt-in on scope, session or selected-pipeline change and do not persist it. Controlled synthetic WGS 84 responses explicitly declare EPSG:4326. Live tests use the real null-reference API response and exercise the warning and acknowledged approximate preview without rewriting responses. Authoritative live reference support remains R07.3.2; distinguish the two forms of evidence at acceptance.

**Renderer and basemap decision for this development increment.** Pin MapLibre GL JS `maplibre-gl@6.21.0` (BSD-3-Clause, [npm package](https://www.npmjs.com/package/maplibre-gl/v/6.21.0), [upstream releases](https://github.com/maplibre/maplibre-gl-js/releases)); generate the lockfile with the existing Node 24/npm toolchain, not by hand. Use only same-origin static geographic assets, no API keys, live public tile servers, CDN dependencies or external style, glyph or sprite requests. The initial basemap is Natural Earth public-domain [1:50m Admin 0 Countries v5.1.1](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/) and [1:50m populated places v5.1.2](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-populated-places/); [terms of use](https://www.naturalearthdata.com/about/terms-of-use/). This is a lightweight geographic development background with generalized boundaries, not a detailed road, satellite or survey map. Record exact upstream asset versions, download locations, conversion/field reduction commands, SHA-256 of original and delivered files, geographic coverage, dataset boundary convention and attribution in GIS_BASEMAP.md. Retain world coverage (no hardcoded pipeline geography); use only necessary public attributes. Show visible Natural Earth attribution and identify the generalized basemap. Use simple local style layers and bounded visible place labels rendered with local browser text (no remote glyphs); no sprite or glyph dependency is required for this scope. Public basemap files contain no protected infrastructure. A later detailed internal tile provider is separately selected. If the exact library or dataset acquisition/license or build is not verified, stop rather than substitute unregistered assets or versions.

**Implementation.** Keep the accepted plot and segment summary in NetworkMap; isolate MapLibre lifecycle and style/data conversion in NetworkGisMap. Key the route-bound view by authoritative scope and pipeline to prevent previous map state/preview reappearing. Use one map instance per mounted GIS view; cleanup on unmount, source and listener disposal, resize handling, route-fit controls and nonblocking error/retry UI. Draw GeoJSON LineString features independently for each drawable segment, with stable IDs, no synthetic joins, no interpolation and no protected data in URLs or third-party calls. Separate basemap fetch/style errors, renderer/WebGL errors and protected route HTTP errors; never show an old route on a new selection. Allow retry of map assets independently of route reads. Keep geometry summary and fallback usable even when map cannot render. Preserve accessible naming, trilingual messages and RTL layout. Retain default schematic and existing shared Map/Elevation selection, no new route API client or persistence.

### R07.3.1 implementation allowlist

| Operation | Exact path | Purpose |
|---|---|---|
| Create | `src/NetworkGisMap.tsx` | MapLibre lifecycle, local geographic layers, route GeoJSON, fitting, controls and map-specific errors. |
| Create | `public/maps/natural-earth/countries.geojson` | Versioned public geographic country polygons; reduced properties only. |
| Create | `public/maps/natural-earth/places.geojson` | Versioned public populated-place points and labels; reduced properties only. |
| Create | `docs/GIS_BASEMAP.md` | Source versions, checksums, conversion, license, attribution, boundary convention and limitations. |
| Update | `package.json` | Pin the single MapLibre dependency. |
| Update | `package-lock.json` | Tool-generated reproducible dependency resolution. |
| Update | `src/NetworkMap.tsx` | GIS/plot reference-aware selection, warning, preview opt-in, coverage summary and fallback. |
| Update | `src/ApiWorkspaces.tsx` | Route/scope keyed GIS lifecycle while preserving shared picker and elevation. |
| Update | `src/i18n.ts` | English/French/Arabic GIS controls, reference and failure states. |
| Update | `src/styles.css` | Responsive GIS viewport, controls, visible attribution and accessible status styles. |
| Update | `tests/workspace.spec.ts` | Controlled reference, rendering, races, local asset failure and offline-external-network tests. |
| Update | `tests/identity.live.spec.ts` | Extend actual pinned API journey with null-reference warning, approximate GIS preview and scope clearing. |

Delete: None. No API repository, workflow, fixture SQL or other files selected for implementation. Reuse existing Chromium configurations; software-WebGL launch configuration is not authorized implicitly. If required by hosted evidence, report the precise constraint before changing scope.

**Acceptance.** Run the existing production build and full regular Playwright suite plus the four live Identity cases and extended Network journey. Preserve existing route, schematic, elevation, inventory, authorization and stale-response checks; replace only representation-specific assertions where the new renderer changes the surface, retaining equivalent coverage and the local plot fallback test. Controlled browser cases must verify explicit EPSG:4326 synthetic endpoints at expected geographic coordinates using actual map projection/feature inspection, not merely canvas visibility; separate features across an unsurveyed segment, unsupported/unprojectable coordinates, unknown datum default plot and explicit preview/reset, fit/zoom/pan, localized controls and attribution, resize, separate route/basemap/rendering failure and retry, and late-response clearing. Exercise same-origin geographic assets with all external network requests denied; verify local land/water, country and place layers actually load. Verify no map request sends protected coordinates or token outside the application origin. Live pinned API journey must verify actual R07 Alpha geometry with null reference, explicitly acknowledged approximate GIS preview, recorded samples/gaps, switch to R07 Beta clearing all prior map context, and preserved elevation and schematic assertions. No intercepted API response in the live journey. Report controlled WGS 84 proof separately from real API null-reference preview. Require exact-SHA HyFloWEB Build success including verify and live-identity jobs, with basemap provenance and local build/test commands/results recorded. No industrial coordinate qualification, full-network GIS capacity, detailed basemap or SITE acceptance claimed.

**Publication.** Registration commit `docs(roadmap): register R07.3.1 geographic basemap envelope` appends only to `docs/WEB_Roadmap_Details.md`. Implementation commit `feat(network): render the scoped geographic basemap` is selected only by subsequent owner Next after registration CI succeeds. After implementation publish/verify exact SHA and observe CI startup, then stop; acceptance reconciliation and R07.3.2 selection are separate stages.

### R07.3.1 acceptance — 2026-12-06

**Status.** Completed for development acceptance. [HyFloWEB Build #40](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47700659687) passed on HyFloWEB [`6c0647c0f2f30784e323171dc0ba08f69c339a5c`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/6c0647c0f2f30784e323171dc0ba08f69c339a5c). The production build and all 25 regular Playwright cases passed. Locally, `npm run build` and the regular Playwright suite passed using the local Chromium executable. Basemap provenance, asset hashes, licensing and conversion are recorded in [GIS_BASEMAP.md](GIS_BASEMAP.md).

**Controlled evidence.** The browser placed referenced synthetic route endpoints on the geographic map and checked their placement relative to a known local place. The suite exercised fit, zoom, pan, resize, same-origin geographic assets with external requests blocked, basemap retry with route availability preserved, unsupported reference, renderer fallback and previous-scope clearing. The local plot regression retains the independent segment and gap assertions.

**Live evidence.** The [live browser job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47700659687/job/146243790882) confirmed both source SHAs and passed four Identity cases and the extended Network journey against [HyFloAPI `bb283d776aad0a9b26cc46c24cb61b97945ed842`](https://github.com/CHOUABBIA-AMINE/HyFloAPI/commit/bb283d776aad0a9b26cc46c24cb61b97945ed842) and disposable MySQL 8.4. The live geometry had an unspecified reference. The browser confirmed the local plot, explicitly enabled and reset the approximate GIS preview, retained the schematic and elevation checks, and cleared the map and selected pipeline when switching to the empty scope.

**Scope and next stage.** This acceptance covers the generalized local basemap and one scoped pipeline at a time. Authoritative live coordinate provenance and system-wide GIS remain subsequent work. The next stage is HyFloAPI R07.3.2 contract-assessment envelope registration after both acceptance documentation checks pass.

### R07.3.3 — System map and pipeline drill-down

**Selection and dependencies.** Owner `Next`, 2026-12-07. Register the WEB implementation envelope. [HyFloWEB Build #42](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47715354190) passed on WEB main `cb8bc665f79b675203cd5a78bdd20aa2d5350238`, parent `f0ba4e8734c7cb7ce310f68efb1d4976295058aa`, tree `eae354fb1bf99fbc811d33ffc7e70923192b14fd`. [HyFloAPI Build #207](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47715352003) passed on API main `46a88ad4f5f682b365f08c8cd889db5fe7a60ae4`, parent `57992fb539bb7912b32c6ea127412c7c9ae713da`, tree `249359f0aefb1020506147ac4c5ccdc45d389626`. The identical shared roadmap records R07.3.1 and R07.3.2 as completed. The [accepted geometry assessment](https://github.com/CHOUABBIA-AMINE/HyFloAPI/blob/57992fb539bb7912b32c6ea127412c7c9ae713da/docs/R07_3_2_GEOMETRY_CONTRACT.md) and the existing WEB workflow pin HyFloAPI `bb283d776aad0a9b26cc46c24cb61b97945ed842`.

**Operator workflow.** When Map opens, load eligible pipelines of the selected operating scope. Fit the drawable system routes, provide a keyboard-accessible route selector, and identify and highlight the selected pipeline from either the selector or the map. Keep the selection on switching between Map and Elevation within the current scope and session. Check that the selected ID is in the authorized list and use its own geometry for details. Preserve the selected-route local plot, segment coverage, schematic and register. Reset the selection, approval and visible route data when scope or session changes. Discard or abort outstanding results when their read context is superseded. Basemap visibility, route coverage, and partial load are independent states.

**API reuse and loading.** Use the session-protected `GET /hyflo/api/v1/network/pipelines` and `GET /hyflo/api/v1/network/pipelines/{pipelineId}/geometry` through existing workspace readers and decoders. Carry the same scope through the list, cursor and geometry calls and validate response scope and pipeline ID. Follow the opaque cursor for at most two list pages and request at most 51 distinct geometries during the initial overview, with at most four in flight. Begin with a 20,000-point aggregate render budget for the overview. Preserve route and segment boundaries when applying it, and show a localized partial result when the read or render budget is reached, a page or geometry fails, or routes lack usable geometry. Keep permitted pipelines reachable through the existing paged selector and selected-route read. Reuse already loaded geometry for selection in the active map so selection need not refetch it. Keep failure and empty-scope feedback distinct and provide retry. The assessment timings are development measurements with synthetic data.

**Coordinate reference.** Geographic layers can use supported explicit references by default. Offer an explicit, reversible approximate-preview choice for routes with unknown reference in the current scope. Keep a persistent warning and style or label approximate routes distinctly, including when shown with referenced routes. Keep known unsupported and unprojectable geometry out of the geographic overlay and retain the local plot for inspection. Preserve each segment and existing gap semantics. Use the checked-in basemap and prevent protected route data from being sent to an external service.

| Operation | Exact paths | Purpose |
|---|---|---|
| Create | `src/useScopedSystemGeometry.ts`, `src/NetworkSystemMap.tsx` | Bounded scoped loading and system map view with route selection and coverage feedback. |
| Update | `src/ApiWorkspaces.tsx`, `src/NetworkMap.tsx`, `src/NetworkGisMap.tsx` | Share the active pipeline selection, reuse route projection and local plot, render multiple selectable routes and fit their extent. |
| Update | `src/i18n.ts`, `src/styles.css` | Localized status, accessible controls and visible route selection and preview styles. |
| Update | `tests/workspace.spec.ts`, `tests/identity.live.spec.ts`, `.github/ci/r07-live-network-fixture.sql` | Controlled browser evidence and a second eligible drawable route in the disposable MySQL fixture. |
| Delete | None | Preserve existing views and tests. |

The stage uses the existing API, workflow, dependency set and basemap assets. Schema, coordinate provenance capture, facility markers and additional GIS layers are outside this stage.

**Acceptance.** Run the production build, regular Playwright suite and existing live Identity and Network workflow against pinned HyFloAPI with fresh disposable MySQL 8.4. Controlled coverage must prove multiple actual selectable map features and system fit, keyboard selection, selected-route highlight, mixed supported and unspecified references, explicit preview and reset, unsupported coordinates, segment gaps and no external data traffic. Assert the two-page, 51-request, four-worker and aggregate render bounds, duplicate handling and visible partial state for capped or failed loads. Hold an old-scope geometry response, switch to another authorized scope, then release the response and verify map features, labels, selection, preview consent and details remain isolated. Cover session reset and preserve the local plot, elevation, schematic and asset register regressions. In the live journey, show two synthetic unknown-reference routes at once only after opting into approximate preview, select each and reach its own elevation context, then switch to the authorized empty scope. The live acceptance requires actual pinned API responses. A separate acceptance record captures the first usable GIS milestone after successful exact-SHA CI.

**Publication.** Registration commit `docs(roadmap): register R07.3.3 system map envelope` appends only to `docs/WEB_Roadmap_Details.md`. After exact-SHA registration CI passes, a subsequent owner `Next` selects `feat(network): show the scoped system map and pipeline drill-down` within the implementation paths above.

### R07.3.3 acceptance — 2026-12-07

**Status.** Completed for development acceptance. [HyFloWEB Build #44](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47777900706) passed on implementation commit [`dfbde79c1bddc601750a09f9130a8ff45bf1f793`](https://github.com/CHOUABBIA-AMINE/HyFloWEB/commit/dfbde79c1bddc601750a09f9130a8ff45bf1f793). The [verification job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47777900706/job/146489548823) passed the production build and all 27 regular Playwright cases. The [live job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47777900706/job/146489548928) checked out the same WEB commit and pinned [HyFloAPI `bb283d776aad0a9b26cc46c24cb61b97945ed842`](https://github.com/CHOUABBIA-AMINE/HyFloAPI/commit/bb283d776aad0a9b26cc46c24cb61b97945ed842). Four live Identity cases and one Network journey passed against disposable MySQL 8.4.

**Controlled browser evidence.** The suite exercised system fit, selection from the geographic layer, keyboard selection, selected-route highlighting, and transfer of selection between Map and Elevation. It checked mixed coordinate references, explicit preview and reset, discard of delayed geometry after a scope change, and session reset. It also checked deduplication across two list pages, a maximum of 51 initial geometry reads with four in flight, the 20,000-point render budget, and visible partial results for capped or failed loads. Existing basemap, local plot, segment gap, elevation, schematic, inventory and asset-register cases passed in the same suite.

**Live synthetic evidence.** The R07 Alpha fixture returned two eligible pipelines from the protected list. The browser enabled the approximate WGS 84 preview explicitly, displayed both routes, and reached each pipeline's own elevation context. The switch to authorized empty R07 Beta cleared the previous route, picker, map and profile. The API contract reports current-record geometry with an unspecified horizontal reference and the latest published system revision as context. The approximate preview is a display assumption. Authoritative placement requires traceable coordinate provenance for the geometry.

**Milestone and next gate.** This records the first usable GIS milestone on synthetic development data. The next owner `Next` can select HyFloAPI R07.3.4 envelope registration for geolocated facilities and classification after both acceptance documentation checks pass. R07.3.5–R07.3.7 cover the expanded map and integrated operator walkthrough. R08 remains later in the current delivery order.
