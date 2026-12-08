# PlyFinity fabrication engine

This standalone GPL-3.0-or-later service accepts Gridfinity version 1 and wallboard versions 1 and 2 YAML jobs. It returns one SVG or DXF per stock sheet with a JSON manifest. The SVG sheets use millimetres at 1:1. DXF uses millimetre polylines on CUT and ETCH layers, with curves flattened to 0.02 mm.

Build with `docker build -t plyfinity-engine .` from this directory. The Dockerfile checks out the upstream Boxes.py commit in `BOXES_REVISION`, applies the included patches, and installs the dependencies in `requirements.txt`. The server runs at port 8080. Expose it through a trusted internal network or an authenticated Cloud Run service.

From a Python 3.12 environment, install the requirements and the patched revision of [Boxes.py](https://github.com/florianfesti/boxes). From this directory, run `python -m plyengine fixtures/mixed-drawers.yaml mixed-drawers.zip` or `python -m plyengine fixtures/wallboard.yaml wallboard.zip`. With pytest installed, run `python -m pytest` to verify split bases, wallboard joinery and hook geometry, packing, and output layers.

The Boxes.py generator is also available directly as `python -m boxes.scripts.boxes_main NeatFrenchCleatWallboard --x 150 --y 282 --thickness 3 --cleat_count 1 --output wallboard.svg`. Add `--shelf_count 2 --shelf_depth 100` for a double shelf and `--shelf_support_style slim` for the reduced-area support profile. The slim profile uses tangent, kerf-compensated curves around the ribs. Closed mortises capture the upper shelves during assembly. The bottom shelf presses up into the two supports using Boxes.py's 6 mm finger joints along the full depth. Seat the assembled supports and shelf in the back panel, then glue after dry-fitting. Use the PlyFinity engine to pack the parts onto particular stock dimensions. Run `python -m plyengine fixtures/shelf-wallboards.yaml shelf-wallboards.zip` for a slim double shelf and a standard tall single shelf in one job.

Run `python -m plyengine fixtures/gridfinity-shelves.yaml gridfinity-shelves.zip` for a board with Gridfinity cutouts on its top and bottom shelves. With the standalone Boxes.py generator, pass `--shelf_count 3 --shelf_gridfinity 1,3` to select the same levels.

`GET /v1/health` returns engine and upstream revisions. `POST /v1/cut-jobs?format=svg` accepts `application/yaml` and produces `application/zip`. Use `format=dxf` for DXF. The caller handles user authentication and product entitlements. Request schema and examples are in `contract/` and `fixtures/`.

## Source and distribution

The engine is licensed under GPL-3.0-or-later. Preserve this license and the upstream Boxes.py notices. The first patch changes odd-millimetre grid offsets and exposes deterministic placements from the existing Boxes.py rectangular packer. The second adds the original parametric Neat French Cleat wallboard generator. Both patches are applied during the build and included with the engine source.

When distributing an engine image, provide the corresponding source for that exact image release, including the patched Boxes.py tree, engine sources, build instructions, and the applicable dependency license notices. The application repository can create an engine-only Git branch with `git subtree split --prefix=engine -b codex/fabrication-engine`. Publish it to an independent source repository after reviewing the integration. Keep the upstream pin and engine release revision with the published source.
