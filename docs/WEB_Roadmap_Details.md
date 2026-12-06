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
