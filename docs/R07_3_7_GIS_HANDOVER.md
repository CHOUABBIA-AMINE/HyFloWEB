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
