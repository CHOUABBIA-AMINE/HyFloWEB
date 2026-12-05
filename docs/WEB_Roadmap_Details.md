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
