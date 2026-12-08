# R07.3.7 integrated GIS handover

**Status on 7 December 2026:** Synthetic development verification package. The exact implementation-SHA workflow and operator feedback remain acceptance gates. The [first usable GIS milestone](WEB_Roadmap_Details.md#r0733-acceptance--2026-12-07) retains its original evidence.

## Sources and verification

- WEB registration and application source baseline `c8878c0ce2312efda55047db3f4a86d860759719`. The local measurement and live verification used the unchanged application and fixture blobs from that baseline with `tests/identity.live.spec.ts` at Git blob `b27e1773524d5e7bfe940179a0c17941aeb01621`. The commit containing this handover identifies the exact WEB verification package. [Registration Build #54](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47804617100)
- API runtime `74ce20a3c145fdd65cd05870da660643ed25a0a6`. The pinned run passed unit and packaging, three fresh-MySQL integration shards, and aggregate verification. The local runner used the published JAR from artifact `16048234018`. Artifact SHA-256 `521cbd32fd5ec120b16cd66bbdc425401ede5a6cd57525d5bc6003121b213050`, extracted JAR SHA-256 `f7acae08afa804b7443b074653bfcf1eaeab8095365c3b48bca611261e5e77ee`. [API Build #214](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47793991596)
- Local verification passed the production build, 32 regular browser cases, 4 live Identity cases and one live GIS case. The build also succeeded in API mode. The pinned CI workflow selects full verification for a test change and records exact WEB and API checkouts. [Workflow](../.github/workflows/build.yml)

| Evidence | Coverage |
|---|---|
| Live synthetic GIS | R07 Alpha displayed two distinct authorized routes together in the explicitly enabled approximate preview. Both were selected directly on the map and opened their own elevation context. Both located markers opened their respective scoped inspector details with the recorded API identities. One terminal without a location was omitted. Code search, legend, route, facility and label visibility, metric scale, and both fit actions ran in the journey. |
| Live scope switch | R07 Beta served one successful empty pipeline list and one successful empty asset list in the final Map switch. The previous map, labels, selector, search and elevation view cleared. An earlier switch from the open station inspector cleared the inspector and returned to the empty schematic. Two marker detail reads in Alpha and four protected denial checks after the final switch were measured separately from the map trials. |
| Live protected existence | A signed-in request restricted to R07 Beta received HTTP 403 `ACCESS_DENIED` with `no-store` for an Alpha route and facility and for valid-shaped absent IDs. The problem summaries matched without disclosing protected scope, revision, facility or geometry fields. |
| Pinned API integration | `IdentityAuthorizationIT.readsScopedNetworkGraphAndFacilityDetails` and `readsScopedPipelineGeometryAndElevation` cover protected existence and revision context, facility coordinates, scope and permission denial, bounded/current-record geometry and sparse segments. The pinned integration suite ran on fresh MySQL. |
| Controlled WEB regressions | `workspace.spec.ts` covers stale geometry and facility responses across scope/session changes, partial and bounded overlays, independent basemap failure and retry with external requests blocked, local plot fallback, unsupported reference, denied inspection, schematic and elevation. The operator controls cases cover narrow and desktop viewports, keyboard operation, English, French and Arabic, and RTL. |

## Observed map workload

The measurement uses Chromium 149.0.7827.0 in headless mode with the Playwright default desktop viewport, Node 24.22.3, Corretto 25.0.5.1, disposable MySQL Community Server 8.4.13, and Debian 13 x86-64. WEB, the API proxy, API and database ran on loopback. The first Map visit followed sign-in and R07 Alpha selection in a fresh browser context. The three repeats returned to the schematic between Map visits in the same tab and left normal browser caching enabled. All four observations use the same running API and fixture.

The browser clock starts immediately before Playwright activates Map with Alpha already selected. It includes the explicit approximate-preview action. The test detects both routes, both markers, legend, scale and an enabled system fit, then observes the next rendered frame using two animation callbacks. The timing includes Playwright interaction and observation overhead. Request counts use Playwright GET events through the observation, including overlapping basemap loads. Chromium Resource Timing reports geometry `encodedBodySize` only for responses with a nonzero `transferSize`. This measures response body bytes excluding headers. `decodedBodySize` is recorded for comparison. Zero-transfer responses are counted separately. Browser asset and inspector payload bytes are outside the geometry column.

| Trial | Pipeline list | Geometry | Asset list | Basemap | Encoded geometry bytes | Decoded geometry bytes | Zero-transfer geometry | Compressed geometry | Usable map (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| First visit | 1 | 2 | 1 | 4 | 1849 | 1849 | 0 | 0 | 858 |
| Warm 1 | 1 | 2 | 1 | 4 | 1849 | 1849 | 0 | 0 | 643 |
| Warm 2 | 1 | 2 | 1 | 4 | 1849 | 1849 | 0 | 0 | 615 |
| Warm 3 | 1 | 2 | 1 | 4 | 1849 | 1849 | 0 | 0 | 600 |

Warm median was 615 ms. Expected and observed coverage was two of two routes and two of two located facilities. One unlocated terminal was omitted, and the main pipeline's unsurveyed segment remained a gap. No route was omitted after the explicit preview, and no measured geometry read failed. The initial Map observations use the existing one-page pipeline list and two geometry reads for this fixture. The separate controlled large-scope case verifies two initial pages, at most 51 initial geometry requests, four concurrent reads and the 20,000-point render budget. The [R07.3.2 API benchmark](https://github.com/CHOUABBIA-AMINE/HyFloAPI/blob/57992fb539bb7912b32c6ea127412c7c9ae713da/docs/R07_3_2_GEOMETRY_CONTRACT.md) measures API reads separately from browser readiness. These synthetic timings confer no production performance target.

## Reproduce

Check out this WEB verification package and the pinned API SHA in clean working copies. Use Node 24, Java 25, Docker and Playwright Chromium. Run from the WEB root with the API checkout as a sibling. The live runner creates and disposes MySQL, provisions the synthetic account, and uses the [existing Network fixture](../.github/ci/r07-live-network-fixture.sql).

```sh
npm ci
npx playwright install --with-deps chromium
npm run build
npm test
bash .github/ci/run-live-identity.sh ../HyFloAPI 74ce20a3c145fdd65cd05870da660643ed25a0a6
```

The `R07.3.7 map workload` line contains the browser version and four observations. The `R07.3.7 gated reads` line records the separately verified operation counts. Run the same commands on the exact WEB SHA to record hosted verification in the acceptance stage. Local evidence here used the CI-built API JAR and native disposable MySQL rather than rebuilding the JAR and starting MySQL in Docker.

## Operator walkthrough and feedback

1. Open Map in R07 Alpha and review the approximate preview and legend.
2. Search by pipeline code or label, select each route from the map, fit and review its elevation.
3. Open the station and terminal from their markers. Toggle routes, facilities and labels to check the visibility controls and retained selection.
4. Switch to R07 Beta and confirm the previous scope and inspector are cleared. Review the independent basemap recovery behavior in the controlled case.

The automated walkthrough ran on 7 December 2026. Operator participant role, session date, observed tasks, feedback and disposition are pending. Record any fullscreen or alternative basemap request with its disposition after the walkthrough. No operator response is recorded in this package.

The local geographic backdrop is [Natural Earth with local attribution](GIS_BASEMAP.md). Facility markers use recorded coordinates in the WGS 84 display convention. The synthetic route preview uses an explicit WGS 84 assumption for unknown horizontal reference and retains the local plot and partial elevation coverage. Pipeline product remains unknown without an authoritative assignment. This handover covers development display and scoped access. Industrial coordinate qualification, deployment and SITE acceptance require their own evidence.

After exact-SHA WEB CI and operator feedback, record final R07.3.7 acceptance and the R07.3 parent disposition in the synchronized roadmaps.

## Owner walkthrough findings — 7 December 2026

**Disposition.** Owner feedback received on 7 December 2026. The review covered the map display, system-level pipeline coverage, facility interactions, basemap choices and pipeline navigation. The owner reported the observations below. The browser build, selected scope and data used in that review were unspecified. R07.3.7 and parent R07.3 remain open for correction and owner review.

**Hosted technical evidence.** [HyFloWEB Build #55](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47805866577) passed on WEB `6776c1495a29e8631d8723aaf6050530a3ea15f7`. The [verification job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47805866577/job/146583573116) built the application and passed 32 regular browser cases. The [live job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/47805866577/job/146583572966) passed four Identity cases and the GIS journey on pinned HyFloAPI `74ce20a3c145fdd65cd05870da660643ed25a0a6` with disposable MySQL 8.4. Chromium 149.0.7827.55 observed 761 ms for the first synthetic map load and 536, 580 and 557 ms for the three warm loads, with a 557 ms warm median. Each trial used two geometry reads totaling 1,849 encoded body bytes. The two-route synthetic fixture establishes the tested workflow. The owner findings concern the reviewed system map.

| Owner observation | Current source and proposed correction |
|---|---|
| The local plot still appears after the decision to use WGS 84. | The Map view also renders the selected route with the `localOnly` plot, and the system layer asks for an approximate preview when horizontal reference is unspecified. Use one WGS 84 geographic Map view (longitude then latitude). Remove the automatic local plot from this view. Confirm the coordinate convention for the scoped API route read. Keep missing or unusable geometry explicit. |
| The selected pipeline system cannot show all its pipelines at once. | The overview follows one additional list page, initially batches at most 51 routes, and enforces a 20,000-point rendering budget. A pipeline beyond the batch can be opened individually. Verify full simultaneous display across authorized pages in a representative larger system, with appropriate overview geometry and visible accounting for undrawable routes. Measure request and rendering costs before choosing a contract change. |
| Station and terminal layers and interactions were unavailable during the review. | The source draws markers only for authorized assets returned by the scoped list with supported type and usable coordinates. Existing markers open the asset inspector. Verify the reviewed data, returned types, coordinates, continuation, scope and permissions. Provide visible station and terminal layers, clear empty or partial states, and verify both marker-to-inspector actions with representative data. |
| The map needs selectable displays such as standard and satellite. | The only configured style uses locally served Natural Earth vectors. Register standard and satellite as the requested choices. Selection must preserve viewport, scoped overlays and layer state. Choose a permitted satellite source and hosting arrangement with attribution and the existing protection for operational overlays and viewed areas. |
| Selecting a pipeline should lead to information, telemetry or related views. | A map click changes selection in the existing Map and Elevation workspace. There is no pipeline-specific navigation route. Provide a scoped pipeline information destination, with telemetry and related views enabled when their authorized contracts are available. The recorded R08/R09 observation work remains planned. |

The proposed corrections define the outcomes to verify in the corrective envelope. Use a representative pipeline system and a second authorized scope to exercise all five findings before requesting final owner acceptance.



## Post-correction verification — 8 December 2026

**Development CI passed. Owner acceptance remains open.** [HyFloWEB Build #73](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/48029511245) passed on WEB `cfb9896ee29c6920ba2988ef2d003220b5531c3f`, parent `6ecc10a3989f6f8cbe27cb2b7503c8951a7e7b3c`, tree `eb470b541e11f90e410584a2f094b83399f3bea8`. The live job used HyFloAPI `74ce20a3c145fdd65cd05870da660643ed25a0a6` ([API Build #214](https://github.com/CHOUABBIA-AMINE/HyFloAPI/actions/runs/47793991596)) and fresh disposable MySQL 8.4.

| Check | Observed result |
|---|---|
| Production build and controlled browser suite | Passed, 44 Playwright cases. The six-route fixture displayed the three drawable unknown-reference routes automatically and accounted for the three omissions in Map details. The larger synthetic case displayed 102 routes after one recovery on 3 list requests and 103 geometry attempts, with peak geometry concurrency 4, 61,491 successful geometry response body bytes and 1,682 ms to usable map. [Verification job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/48029511245/job/147350731295) |
| Live Identity and GIS | Four Identity cases and one GIS journey passed with scoped API data. The GIS log records two facility inspector reads, one pipeline and one asset list for the empty scope, and four protected denials. The live route profile, pipeline information, and scope switching ran as part of the same journey. [Live job](https://github.com/CHOUABBIA-AMINE/HyFloWEB/actions/runs/48029511245/job/147350731282) |
| Basemap switching | Controlled tests exercised intercepted tiles, local unavailability and recovery, and explicit Online confirmation. The live case checked local unavailability and cancellation of the Online prompt with zero provider traffic. The real imagery checks below remain required. |

Chromium 149.0.7827.55 measured the synthetic Alpha map at **1,041 ms on first visit** and **475, 442 and 444 ms on warm visits** (444 ms median). Each trial used one pipeline list, two geometry reads, one asset list and two basemap reads. Both geometry bodies totaled 1,849 encoded bytes per trial, with zero inspector reads during measurement. The current timing begins at Map activation with automatic approximate routes. The historical trials above included a preview click, so the observations use different interaction sequences.

### Remaining owner walkthrough

Use a development WEB build of the verified source and a synthetic or approved non-sensitive scope. Record the WEB revision, scope, date and pass or fail per check.

1. Open Map with Standard selected. Verify that drawable routes with unspecified reference appear automatically, carry the approximate label, and show the display assumption in Map details. Verify that the omitted-route count matches the visible coverage and that selecting a route opens its pipeline information and elevation.
2. Select **Satellite (Local)** on a host with provisioned imagery. Confirm that real imagery renders with attribution and that the selected pipeline, facilities and camera stay available. If Local is unavailable, record the displayed message and whether the same-origin manifest and a covered tile were served successfully.
3. Select **Satellite (Online)** and confirm the provider request after reviewing the notice. Confirm that real imagery and attribution appear, then return to Standard. If Online is unavailable, record the displayed message and the first failed provider request status or browser error.
4. Switch to a different authorized scope. Confirm that the previous route, markers and imagery choice clear. Record the owner disposition for the GIS corrections.

Keep R07.3.7 and R07.3 open until the walkthrough is recorded. R07.4.1 follows the R07.3 delivery gate.
