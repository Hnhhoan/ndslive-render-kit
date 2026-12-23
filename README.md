# ndslive-render-kit

One shared copy of the code that turns an NDS.Live tile into the 3D road scene, so every viewer draws a tile the
same way:

| Package | Where | What |
| --- | --- | --- |
| `@hiveintel/ndslive-tile-scene` (npm) | repository root, files in `src/` | three.js scene of a tile: lane surfaces with asphalt, boundaries and markings, road surfaces, crosswalk stripes, lane guidance arrows, centerlines with orbs, bicycle lane icons, intersection guides, centerline visibility |
| `ndslive-gateway-convert` (pip) | `python/` | encoded tile → `geometry.glb`, `metadata.json` and extras, exactly as the NDS.Live lane gateway serves them, plus `preview.render_tile` for one-call previews |

```mermaid
flowchart LR
  tile["Encoded NDS.Live tile<br/>(.bin + YAML profile)"] --> py["ndslive-gateway-convert<br/>convert_tile + tile_extras"]
  py --> files["geometry.glb<br/>metadata.json<br/>extras"]
  files --> js["@hiveintel/ndslive-tile-scene<br/>three.js tile scene"]
  js --> r1["ndslive-hd-map-render"]
  js --> r2["rdf-hd-map-render"]
  js --> tm["Tile Manager preview"]
  js --> ts["Tile Selector preview"]
  py --> gw["lane gateway"]
  py --> tsrv["tile-server preview"]
  py --> conv["Tile Selector nds-converter"]
```

## Use it

Both packages are installed straight from this repository at a release tag; there is no registry.

**npm** (`three` 0.173 is a peer dependency):

```json
"dependencies": {
  "@hiveintel/ndslive-tile-scene": "github:Hnhhoan/ndslive-render-kit#v1.0.2",
  "three": "^0.173.0"
}
```

Import the files by their full name; the package exports `src/*` as is:

```js
import { tagLaneMeshes, TILE_SCENE_FILES } from '@hiveintel/ndslive-tile-scene/tile-scene.js';
import { intersectionGuidesShown } from '@hiveintel/ndslive-tile-scene/intersection-guides.mjs';
```

The `.js` files import their siblings without an extension (`./road-material`), as the renders always did, so the
package has no `"type": "module"`; webpack (the renders, Tile Manager, Tile Selector) resolves them.

**pip**, into an image that already has the NDS.Live SDK (`ndslive`, `zserio`; licensed by NDS e.V., not on PyPI,
so the package does not list it):

```
ndslive-gateway-convert @ git+https://github.com/Hnhhoan/ndslive-render-kit@v1.0.2#subdirectory=python
```

In a Docker image without `git`, install the tag archive from codeload instead (the `github.com/.../archive/...`
address may answer pip with an HTML page, which fails as "not a gzip file"):

```
ndslive-gateway-convert @ https://codeload.github.com/Hnhhoan/ndslive-render-kit/tar.gz/refs/tags/v1.0.2#subdirectory=python
```

```python
from ndslive_gateway_convert.preview import render_tile_json

result = render_tile_json(tile_bytes, profile)   # profile: the tile's YAML profile as a dict
# {tileId, converterRevision, renderSupported, reason, glbBase64, metadata (metadata["extras"]), stats}
```

`convert_tile`, `decode_tile` and `tile_extras` keep the gateway's module layout (`from .decode_tile import ...`),
so code that used `gateway_convert.convert_tile` only changes its import to `ndslive_gateway_convert.convert_tile`.

## Change it

1. Change the files here, not in a consumer. When `convert_tile.py` draws something differently, bump
   `CONVERTER_REVISION` in `python/ndslive_gateway_convert/__init__.py`; for `tile_extras.py` bump
   `EXTRAS_REVISION`. Caches keyed on them are rebuilt.
2. Run the tests: `npm test` and `cd python && python -m unittest discover -s tests -v`. The tests that need no SDK
   run anywhere; the converter itself is tested in the consumers that have the SDK.
3. Bump `version` in `package.json` and `python/pyproject.toml` together, commit, tag `vX.Y.Z`, push the tag.
4. Point the consumers at the new tag.

Until every consumer has moved to the packages, the ones that still hold copies can be compared with the kit:

```
node tools/check-copies.mjs <folder> [<folder> ...]
```

It lists each kit file found in the folders as `same` or `DIFFERENT` and exits with 1 when any differs.

## Releases

| Tag | Change |
| --- | --- |
| v1.0.2 | `convert_tile`: a crosswalk that is not four-cornered (e.g. clipped at a tile border) gets no stripes instead of failing the tile; lane rules other than speed limit and prohibited passage are listed as `{"type": "other", "attribute": ...}` instead of failing it (`CONVERTER_REVISION` `crosswalk-shapes-v4`) |
| v1.0.1 | `convert_tile`: rule conditions FREQUENTLY_USED_VEHICLE_TYPES, SLOW_ROAD_USERS and OCCUPANCY are read; any other condition is listed in `conditions.unsupported` instead of failing the tile (`CONVERTER_REVISION` `rule-conditions-v3`) |
| v1.0.0 | First release, byte-identical with NDS.Live.CQELS (see Origin) |

## Origin

Version 1.0.0 is byte-identical with NDS.Live.CQELS (branch `cqels-hdmap-kg`, 2026-12-23): the renders'
`raycast-vehicle` tile scene files and `gateway/app/{convert_tile,decode_tile,tile_extras}.py`, which were already
kept identical in hdmap-builder's Tile Manager (`manager-web/src/tile-scene`) and tile-server
(`admin_api/gateway_convert`). The JavaScript tests come from `rdf-hd-map-render/tests` with their import paths
changed; `python/tests/test_lane_strips.py` comes from `gateway/tests`.
