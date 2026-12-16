# Development GIS basemap

The Network map uses MapLibre GL JS 6.21.0 (BSD-3-Clause) and public-domain Natural Earth 1:50m vectors served by HyFloWEB. The map style, worker and geographic assets load locally. Populated places use bounded browser labels without a glyph service. Visible attribution reads “Natural Earth · Generalized basemap.”

| Asset | Version | Source archive SHA-256 | Delivered GeoJSON SHA-256 |
|---|---|---|---|
| [Admin 0 Countries](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/) | 5.1.1 | `5fed433373581fa648920435f937d95f2d3c0200e067409c6478dcdf1b853139` | `0f7232b7df85614a74044d19638a03518acde00ce7fb36039501b3c4e2bbcef5` |
| [Populated Places](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-populated-places/) | 5.1.2 | `9022c3be867be79c44bd6fc6ff4dcc210e85ffee13b033bf4d1d87d83c9ee6b4` | `a77cff384c84450810eb7474b23996774971a1d5d90925bd3b35ecb415a5e364` |

[Terms of use](https://www.naturalearthdata.com/about/terms-of-use/) · [MapLibre release](https://github.com/maplibre/maplibre-gl-js/releases/tag/v6.21.0)

The public vectors cover the world, with 242 country features and 1,251 populated places. Natural Earth uses de facto country boundaries. The simplified polygons and selective place labels provide generalized context and carry no survey or jurisdictional authority.

## Reproduction

Download the archives and run the conversion in an empty directory. Verify the archive versions and hashes above. The recorded conversion used GDAL 3.10.3 and Python 3.

```sh
curl -fL https://naturalearth.s3.amazonaws.com/50m_cultural/ne_50m_admin_0_countries.zip -o countries.zip
curl -fL https://naturalearth.s3.amazonaws.com/50m_cultural/ne_50m_populated_places.zip -o places.zip
unzip countries.zip
unzip places.zip
ogr2ogr -f GeoJSON -lco RFC7946=YES -lco COORDINATE_PRECISION=3 -makevalid -simplify 0.06 -select ADM0_A3 countries.geojson ne_50m_admin_0_countries.shp
ogr2ogr -f GeoJSON -lco RFC7946=YES -lco COORDINATE_PRECISION=4 -select NAME,SCALERANK,ADM0CAP places.geojson ne_50m_populated_places.shp
python3 - <<'PY'
import json
from pathlib import Path

countries = Path('countries.geojson')
places = Path('places.geojson')
for path in (countries, places):
    data = json.loads(path.read_text(encoding='utf-8'))
    compact = {'type': data['type'], 'features': data['features']}
    path.write_text(json.dumps(compact, ensure_ascii=path == countries, separators=(',', ':')) + '\n', encoding='utf-8')
PY
sha256sum countries.zip places.zip countries.geojson places.geojson
```

The country conversion printed two source ring warnings. All 242 country features were retained. The delivered rings were checked for closure and minimum ring length. Route data remains separate from the public assets. A missing route reference permits an explicit, temporary approximate preview. A known unsupported reference, out-of-range latitude or unsupported route extent is reported as unavailable in the geographic workspace; no automatic local plot is shown.


## Optional local Satellite backdrop (R07.3.7)

Standard remains the default and requires no satellite files. The Satellite selection uses historical NASA Earth Observatory MODIS Blue Marble (August 2004), layer identifier `BlueMarble_ShadedRelief_Bathymetry`. This generalized imagery is not current, survey-grade, or sufficient to inspect individual stations. Consult [NASA Worldview](https://worldview.earthdata.nasa.gov/) and [NASA media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) and verify the actual downloaded product terms before local redistribution. Keep the source credit, do not use the NASA logo or imply endorsement.

Satellite (Local) uses only the HyFloWEB origin. Provision a generic public imagery coverage area offline, independently of private operating scopes or asset extents. Obtain a licensed copy of the selected dataset from the official distribution; record exact source URL/version, acquisition date, source SHA-256, product terms, coverage and native resolution. Prepare an EPSG:3857 256-pixel JPEG XYZ tile pyramid using a verified GDAL version and documented reprojection and resampling commands. Choose integer zoom bounds justified by the source resolution, with no claim of increased native detail from overzoom. For example, for a suitably licensed georeferenced Blue Marble source raster, use GDAL 3.9 or later with `gdal2tiles.py --xyz --profile=mercator --tilesize=256 --tiledriver=JPEG --zoom=0-5 <source.tif> <staging>/tiles` (confirm options against installed GDAL; adapt the zoom and coverage to the actual source). Check tile dimensions, ordering, bounds, missing tiles and image quality; record output hashes and exact tool versions. This example is a provisioning instruction, not an executed download or conversion.

Serve the prepared directory from the HyFloWEB origin: place it under `public/maps/satellite/` in a local development checkout before building, or provision equivalent static paths in the WEB host. Do not commit a large pyramid. Serve the manifest and tiles without authentication redirects, external forwarding, credential requirements or external URLs. Keep imagery access logs within the company boundary. Browser requests use the fixed manifest and tile paths with credentials omitted, redirects rejected and no referrer; only public XYZ indices are sent to the local static host. The map never forwards operational geometry or scope IDs. The manifest must contain exactly the following six properties; the sample is an illustrative global coverage declaration, not evidence of provisioned tiles.

```json
{
  "source": "BlueMarble_ShadedRelief_Bathymetry",
  "date": "2004-08",
  "attribution": "NASA Earth Observatory · MODIS Blue Marble",
  "minZoom": 0,
  "maxZoom": 5,
  "bounds": [-180, -85.05112878, 180, 85.05112878]
}
```

Paths: `maps/satellite/manifest.json` and `maps/satellite/tiles/{z}/{x}/{y}.jpg`, relative to the application base. Bounds are [west, south, east, north] in WGS 84 degrees, non-crossing and within the Web Mercator latitude range. Min/max zoom are integer 0–18, min <= max. Use the actual coverage, not the example bounds for a regional dataset. Reject extra properties, arbitrary attribution, wrong dataset/date, nonfinite/invalid bounds, unsupported zoom, redirects and unavailable manifest. The manifest read is capped at 16 KiB and each tile at 2 MiB; both are time bounded. Only valid 256×256 JPEG tiles are admitted.

Use the Basemap controls on the existing map. Satellite (Local) is checked on demand; unavailable or outside-view imagery leaves Standard usable and offers a retry. Partial coverage or tile failure retains the Standard background, authorized overlays and a Restore Standard action. Switching does not replace the map instance or alter its viewport, selected pipeline or layer preferences. The selection is ephemeral and resets with scope/session changes. Historical imagery credit is displayed while Satellite is active; no source-data verification is implied by a screenshot.

CI uses generated uniform synthetic JPEG tiles intercepted within browser tests. These are not NASA imagery. Local real-image acceptance requires the above source, terms, coverage, hashes and provisioning evidence and a representative owner walkthrough. High-resolution current imagery and production hosting remain separate decisions.

## Online Satellite for development (R07.3.7)

Standard starts selected. In the development map, signed-in users can choose **Satellite (Local)** or **Satellite (Online)** directly from the Basemap controls. Local uses the tiles provisioned by the site. If Local is unavailable, use its retry action, return to Standard, or explicitly choose Online. The app contacts the online provider only after operator confirmation.

Select **Satellite (Online)** and confirm **Load online imagery** after reviewing the notice. Use synthetic or approved non-sensitive development views. NASA GIBS receives the public tile indices and client network metadata, which can reveal the area viewed. The application uses an exact HTTPS endpoint with no credentials, referrer, redirects, query strings, operational geometries, identifiers or scope data. Switching or changing scope cancels inactive imagery work. Scope and session changes reset to Standard. Internal hosting remains the industrial target.

The fixed template below uses Web Mercator WMTS, 256×256 JPEG and native levels 0–8. Higher zooms reuse level-8 imagery. GIBS expects `{z}/{y}/{x}` (row before column), while the local XYZ path uses `{z}/{x}/{y}`. Operational overlays keep their WGS 84 display convention. Visible attribution is NASA Earth Observatory · MODIS Blue Marble · NASA GIBS. The imagery is generalized historical Blue Marble shaded relief and bathymetry from August 2004. [GIBS access basics](https://nasa-gibs.github.io/gibs-api-docs/access-basics/) · [GIBS map-library guidance](https://nasa-gibs.github.io/gibs-api-docs/map-library-usage/)

```text
https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg
```

The browser limits tile requests to ten seconds and 2 MiB and validates JPEG signature, successful decode and 256×256 dimensions. A missing or invalid tile leaves the Standard context and operational overlays available. The operator can retry Online or restore Standard. Viewport, selection, layer visibility and facilities persist through basemap changes.

A generic public level-0 tile at `0/0/0.jpeg` returned HTTP 200, `Content-Type: image/jpeg` and `Access-Control-Allow-Origin: *` when requested with a loopback Origin on 7 December 2026. Its JPEG dimensions were 256×256 and its SHA-256 was `7579ea34c626c2b3ecf4adca28aa5b076882170fa13ecf3387e74f75b763e90a`. This smoke check used public tile indices alone. The direct Chromium check in the execution environment encountered its proxy certificate trust chain (ERR_CERT_AUTHORITY_INVALID). The controlled browser suite intercepts the provider with generated synthetic JPEGs. A representative owner walkthrough with actual Online imagery remains the acceptance gate. Locally provisioned real imagery requires separate verification when used.

## Company map Basemap control (P1-03)

Open **Basemap** beside **Map layers** on the company map. **Standard** is the default. Choose **Satellite (Local)** for the same-origin manifest and XYZ tiles documented above. The panel shows the NASA GIBS disclosure. Selecting **Satellite (Online)** starts the fixed historical imagery request directly. The scoped GIS settings continue to use **Load online imagery**.

Switching preserves the viewport, facility and pipeline overlays, and Layers selections. Standard stays beneath the imagery, so missing or partial coverage leaves a usable view. Use the imagery notice to retry or restore Standard. Leaving the map or losing authorization cancels imagery requests. Live provider reachability and provisioned local coverage are part of P1-07 integrated acceptance.

## Regional camera boundary (R07.5.1)

The default display region is `[-20, 14, 36, 49]` in west, south, east, north order, in WGS 84 degrees. To override the bounds, set the WEB build setting `VITE_HYFLO_MAP_REGION` to a JSON array of four finite numbers. Specify increasing axes, no antimeridian wrapping, and coordinates within the Web Mercator projection limits. The region must be wide and tall enough to fit a 4096-pixel viewport at zoom 18. A missing value uses the default. An invalid setting uses the default and reports a configuration diagnostic in the map.

The camera uses the region for dragging, zooming and fitting all supported views. The nominal zoom range is 2–18. The minimum zoom increases with viewport size as needed to contain the visible rectangle. Scoped fit actions use only the route intersections and facility positions inside the region. Fit with no in-region data returns to a regional overview. Map details distinguishes outside and boundary-crossing routes from unsupported geometry and render limits. Original route records, details and authorization are unaffected. Satellite coverage, attribution and Online consent continue to follow the selected imagery source.

## Company map cartographic presentation (P1-04A)

The populated places file retains all 1,251 previously delivered geometries and adds 200 national capital flags (`ADM0CAP=1`). The registered GDAL 3.10.3 trial output hash matches the delivered bytes. For this implementation the flags were copied from the [Natural Earth v5.1.2 GeoJSON](https://github.com/nvkelso/natural-earth-vector/blob/f1890d9f152c896d250a77557a5751a93d494776/geojson/ne_50m_populated_places.geojson) after checking every ordered name, scale rank and coordinate against the previous delivered asset; the resulting SHA-256 matches the registered conversion exactly. The archive was not independently downloaded or converted again in this environment. Capitals are prioritized with star symbols; other places use dots and scale ranks up to 3 below zoom 5, 5 below zoom 7, and 10 thereafter. A maximum of 18 collision-checked place labels is shown. Generalized country outlines sit above either satellite raster and below operational route layers; the land fill remains beneath imagery. These public layers carry no operational data or legal boundary authority.

## P1-04C — Cartographic presentation and Western Sahara territorial outline

The previous country asset and its original SHA-256 in the table above remain historical evidence. This revision keeps the Natural Earth 1:50m generalized basemap (not an authoritative survey or sovereignty determination), represents Western Sahara as a distinct territorial outline, and distinguishes the disputed territorial limit with a dashed line. It removes the former de facto internal control-line depiction from the ordinary border layer. This is a presentation-only cartographic policy; no operational route, authorization, or asset record changes. Natural Earth [disputed boundaries policy](https://www.naturalearthdata.com/about/disputed-boundaries-policy/) and [public-domain terms](https://www.naturalearthdata.com/about/terms-of-use/) apply. The source UN map PDF was unavailable; no UN geometry or UN validation is claimed.

| Pinned input or output | Identifier |
|---|---|
| Original delivered countries.geojson Git blob | `ae01fffa6229e52dae2a6f3466658371b3d4119c` |
| Natural Earth [v5.1.1 countries](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.1/geojson/ne_50m_admin_0_countries.geojson) | Git blob `9d99f26dc470fcdbd08b062c813005acbdf73ccb` |
| Natural Earth [v5.1.1 disputed areas](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.1/geojson/ne_50m_admin_0_breakaway_disputed_areas.geojson), B19 NE_ID 1159321037 | Git blob `2a7107352af9dc9552fa13fb6c40ae9a5c9e513c` |
| Natural Earth [v5.1.2 disputed boundary lines](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_admin_0_boundary_lines_disputed_areas.geojson), B19 NE_ID 1746705527 | Git blob `6dadc77e401efeba7513e90a3cbd0d2f7b524be6` |
| Corrected countries.geojson | Git blob `17ef619eb9ad2a31f9b61b0d05a3b199e697a480`; SHA-256 `d84d6c7fb1f076bed491d3049daf3403b573fc3ec02ecd45fbd65db61ce8ea50` |
| Unchanged places.geojson | Git blob `2e463e02d7c0332b36496e4a8a9994a012560c8e` |

Reproduce using the original delivered country asset (not by rerunning an unpinned upstream conversion). Parse the JSON; find the single MAR and SAH Polygon features. Use the exact existing vertices A=[-13.176,27.656], B=[-8.818,27.656], C=[-17.003,21.421]. Let M and S be their original exterior coordinate arrays, with the closing coordinate included; a, b, c are the zero-based indices of A, B, C in M and sc is the index of C in S. Verify the indices are unique, a < c < b, S starts and ends at B, and M.slice(c,b+1) equals the reverse of S.slice(0,sc+1). In the following JavaScript array expressions, preserve the original property order and values, existing feature order and all other coordinates.

```js
const newMAR = [...M.slice(0, a + 1), ...M.slice(b)];
const newSAH = [B, ...M.slice(a, c + 1), ...S.slice(sc + 1)];
// Replace the two exterior rings only. Append the outline feature followed by the disputed line.
const regionalOutline = {
  type: 'Feature', properties: { BOUNDARY_KIND: 'REGIONAL_OUTLINE' },
  geometry: { type: 'MultiLineString', coordinates: [
    [...M.slice(b), ...M.slice(1, a + 1)], newSAH.slice(1),
  ] },
};
const disputedLimit = {
  type: 'Feature', properties: { BOUNDARY_KIND: 'DISPUTED_TERRITORIAL_LIMIT' },
  geometry: { type: 'LineString', coordinates: [A, B] },
};
```

Set the MAR and SAH geometry.coordinates to [newMAR] and [newSAH], respectively, then append regionalOutline and disputedLimit in that order. Write JSON.stringify(collection) followed by a single LF. The implementation used ECMAScript JSON serialization in the connector execution environment (V8; engine version not exposed), with SHA-256 checked against the original published SHA-256 and the standard abc digest. The actual candidate bytes were stored as a Git blob. Checked 242 Polygon/MultiPolygon features plus exactly two classified line features, 240 other features equal to the original by JSON comparison, and 1,632 polygon rings closed with finite coordinates and at least four positions. The two changed exteriors retain winding and are valid. No global replacement, new external fetch, runtime geometry dependency, or place-label change.

Offline verification used Shapely 2.1.2 / GEOS 3.13.1 on the original, corrected and pinned source rings extracted from the exact Git blobs, and on the complete candidate neighboring polygon components. Planar longitude/latitude geometry is used solely for generalized cartographic agreement, not engineering area. With the B19 polygon simplified topology-preservingly at 0.06 degrees before the subtraction, the independently approved comparisons pass:

| Check | Observed | Gate |
|---|---:|---:|
| Corrected SAH vs full B19 IoU | 0.9984225822948034 | >= 0.95 |
| Transferred portion vs B19 minus old SAH IoU | 0.9978004430245523 | >= 0.95 |
| Chord Hausdorff distance to source B19 line (degrees) | 0.0007813456341471956 | <= 0.002 |
| Combined old/new MAR–SAH footprint symmetric difference (square degrees) | 0 | 0 |
| Corrected MAR–SAH interior overlap (square degrees) | 0 | 0 |
| Transfer intersection with MRT and MLI (square degrees, each) | 0 | 0 |

The transfer bounding box [-17.003,21.421,-8.818,27.656] was compared against each polygon component of all other country features. Only the extracted MRT and MLI components intersected that bounding box; the actual transferred polygon has zero intersection area with both. The unchanged combined footprint and absence of transfer overlap preserve neighboring-country baseline geometry. Representative points [-13,26] and [-9,26.5] lie in corrected SAH but not MAR; [-10,28] lies in corrected MAR but not SAH. The old transfer/full-B19 IoU (0.6641519001972678) is retained as historical diagnosis, not a comparable-area acceptance check. No claim of surveying accuracy or global topology repair is made.

The renderer uses polygon-only land fill, ordinary boundary strokes excluding MAR/SAH polygon outlines, and a classified regional outline with the disputed shared chord omitted. A separate dashed disputed line has no solid ordinary-border underlay. Both boundary layers are above local/online imagery and below operational routes, regardless of layer load order. The three localized interface messages describe the generalized disputed limit without claiming sovereignty determination. Normal pipeline width is 2 CSS pixels, selected scoped pipeline width 3 CSS pixels; landing product colors/status patterns and scoped palette are retained. Approximation styling/notice removed; unverified datum metadata, invalid/unsupported geometry rejection and actual gaps remain. Satellite contrast casing is neutral for every route and reduced to 4 pixels (5 selected). Loading, failure, denial and retry feedback uses the normal-flow area outside the map frame; a healthy map has no persistent feedback strip. Existing attribution and functional hover/focus/toolbar controls remain.

Controlled tests include the delivered asset hash and feature classification, pixel-level width, status/approximation equivalence, gap and dashed territorial-limit rendering across Standard and synthetic satellite modes, and non-floating feedback assertions. The existing live API pin and 17 live browser execution groups are preserved. Exact-SHA CI is required before development acceptance; no local full browser or live MySQL result, native Windows, real satellite imagery, operational or legal acceptance is claimed by this source change.

## W2 · Geographic labels on the company landing map

Standard, Satellite Online and Satellite Local use the same place layout. The local Natural Earth assets and the solid and disputed boundary layers retain their existing sources and styles. The only additional place source remains the admitted public map projection. The display never treats a facility location as a public locality.

| Minimum zoom | Newly eligible labels |
|---|---|
| Regional minimum | National capitals at any rank and public cities of scale rank 3 or lower |
| 4 | Remaining published CITY labels and static places through rank 5 |
| 6 | Static places through rank 8 |
| 7 | Published INTEREST_ZONE labels |
| 8 | Remaining static places through rank 10 |

A published city can use a nearby public feature’s capital status or rank. Matching uses the nearest normalized name within 5 km, including the existing Algiers and Oran aliases. The admitted label stays at its recorded position. Its public counterpart is suppressed only when the replacement fits. A distant namesake remains eligible. These presentation rules do not change geographic records.

The order favors capitals, major cities, other published cities, zones, then remaining static places. Published ties use descending priority and ascending decimal ID. Static ties use scale rank, name and coordinates. Each layout measures the glyph and localized text together, reserves three CSS pixels on each side and skips boxes that cross the viewport or collide. Long labels use an ellipsis. The trial marker ceiling is the viewport area in CSS pixels divided by 6,000, rounded down and clamped to 12–120. The visible count can be lower. Labels have transparent backgrounds and do not intercept asset interactions.

Only the public places list may follow up to 80 pages of 50 rows. A cursor remaining at the ceiling indicates limited coverage. A failed continuation preserves validated pages with partial feedback unless access was denied. Camera and layer controls reuse the loaded rows. Pipeline and facility lists retain their independent 20-page ceilings. These limits describe rendering and retrieval capacity. Actual coverage depends on published data. No wilaya-seat designation, verified national inventory or new imagery provider is included.

## W4A · Algeria label supplement

The landing map supplements Natural Earth with a local selection of 21 cities and three landmarks in src/algeriaMapPlaces.ts. Each row contains a name, Arabic label, longitude, latitude (decimal degrees), display rank and optional French landmark name. Coordinates are rounded geographic facts checked on 14 December 2026 against the coordinate headers of the following articles by Wikipedia contributors. No article text, artwork or tiles are bundled. The linked articles are available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Selection, localization, rounding and ranks are HyFlo presentation choices. These are approximate location labels, with no survey or asset authority.

- North and east — [Blida](https://en.wikipedia.org/wiki/Blida), [Bouïra](https://en.wikipedia.org/wiki/Bouïra), [Béjaïa](https://en.wikipedia.org/wiki/Béjaïa), [Sétif](https://en.wikipedia.org/wiki/Sétif), [Skikda](https://en.wikipedia.org/wiki/Skikda), [Batna](https://en.wikipedia.org/wiki/Batna,_Algeria), [Tizi Ouzou](https://en.wikipedia.org/wiki/Tizi_Ouzou), [Jijel](https://en.wikipedia.org/wiki/Jijel), [Tébessa](https://en.wikipedia.org/wiki/Tébessa).
- West and interior — [Tiaret](https://en.wikipedia.org/wiki/Tiaret), [M’Sila](https://en.wikipedia.org/wiki/M'Sila,_Algeria), [Chlef](https://en.wikipedia.org/wiki/Chlef), [Tlemcen](https://en.wikipedia.org/wiki/Tlemcen), [Arzew](https://en.wikipedia.org/wiki/Arzew), [Béni Saf](https://en.wikipedia.org/wiki/Béni_Saf).
- South — [Biskra](https://en.wikipedia.org/wiki/Biskra), [Ouargla](https://en.wikipedia.org/wiki/Ouargla), [Laghouat](https://en.wikipedia.org/wiki/Laghouat), [Hassi Messaoud](https://en.wikipedia.org/wiki/Hassi_Messaoud), [Hassi R'Mel](https://en.wikipedia.org/wiki/Hassi_R'Mel), [El Oued](https://en.wikipedia.org/wiki/El_Oued).
- Public landmarks — [Timgad](https://en.wikipedia.org/wiki/Timgad), [Djémila](https://en.wikipedia.org/wiki/Djémila), [Chréa National Park](https://en.wikipedia.org/wiki/Chréa_National_Park).

The W2 threshold for published zones changes to zoom 4 for priority 75 and above and zoom 6 otherwise. Both layers share the existing collision budget. Eligible zones receive an early placement opportunity. City and zone symbols stay anchored while the name can switch sides. Published matches take precedence over local labels within 5 km. All basemaps use the same placement and independent layer controls.


## P1-04E.03 · Landing visibility (trial presentation)

The company landing map uses actual MapLibre zoom, independent of filters and basemap. Pipelines remain eligible at every zoom. Production and Transformation facilities appear at all zooms; remaining recorded stations or terminals at zoom >= 6; other and unclassified facilities at zoom >= 9. Both ordinary user filters and admitted coordinates remain mandatory. Explicit admitted asset focus temporarily overrides ordinary industrial bands/filters; Clear filter restores the prior camera and ordinary choices. Search retains admitted unlocated and zoom-hidden records. The inventory strip/request is removed only from the landing map, not Overview or the API.

Geographic thresholds supersede the W2/W4A landing trial rank/zone bands: national capitals at all zooms; existing Natural Earth scale-rank <= 3 public major-city presentation at 4; explicitly verified wilaya capitals at 5 (none designated in the present datasets/contracts); curated public landmarks and published zones with priority >= 75 at 6; other known cities/localities at 8; remaining detailed published interest zones at 10. A matched published label can inherit only the existing public presentation class using normalized aliases and distance <= 5 km. Scale rank, labels, proximity and administrative hierarchy do not establish wilaya-seat designation. No new public dataset, private location, provider or license claim; retain the W2/W4A source attribution, collision-aware viewport placement, paging and deduplication. Verified administrative coverage remains a separate proposed task. Standard, local and online satellite use the same landing policy; scoped GIS is unchanged. Actual northern-map visual acceptance is deferred.
