# Development GIS basemap

The Network map uses MapLibre GL JS 6.21.0 (BSD-3-Clause) and public-domain Natural Earth 1:50m vectors served by HyFloWEB. The map style, worker and geographic assets load locally. Populated places use bounded browser labels without a glyph service. Visible attribution reads “Natural Earth · Generalized basemap.”

| Asset | Version | Source archive SHA-256 | Delivered GeoJSON SHA-256 |
|---|---|---|---|
| [Admin 0 Countries](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/) | 5.1.1 | `5fed433373581fa648920435f937d95f2d3c0200e067409c6478dcdf1b853139` | `0f7232b7df85614a74044d19638a03518acde00ce7fb36039501b3c4e2bbcef5` |
| [Populated Places](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-populated-places/) | 5.1.2 | `9022c3be867be79c44bd6fc6ff4dcc210e85ffee13b033bf4d1d87d83c9ee6b4` | `6f423befb3f43023bacbd4e75e220b8df81e0ed4df1247abbdcc94204cd0aa50` |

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
ogr2ogr -f GeoJSON -lco RFC7946=YES -lco COORDINATE_PRECISION=4 -select NAME,SCALERANK places.geojson ne_50m_populated_places.shp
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

The country conversion printed two source ring warnings. All 242 country features were retained. The delivered rings were checked for closure and minimum ring length. Route data remains separate from the public assets. A missing route reference permits an explicit, temporary approximate preview. A known unsupported reference, out-of-range latitude or unsupported route extent uses the local plot.
