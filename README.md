# PlyFinity

Plan Gridfinity drawers and arrange laser-cut trays, or lay out multiple Neat French Cleat wallboards on adjustable rails and cut them from 3 mm or 6 mm plywood. Use the PlyFinity menu to switch planners. Drafts save in the browser. The export ZIP includes one 1:1 SVG per sheet plus a manifest with placement, part ownership, and engine revision.

In the wallboard planner, **Upload YAML** reopens a wallboard cut job. Confirm the import to replace the boards and stock settings. The planner keeps the current rail dimensions and places imported boards where they fit.

## Run locally

With Docker Desktop using Linux containers, run `docker compose up --build` and open [the local editor](http://127.0.0.1:5173). The stack uses the real engine with local authentication adapters and needs no cloud credentials. Stop it with `docker compose down`.

For native Windows development, use Node 22.13 or newer, Python 3.12, Git, and PowerShell. Run these commands from the project folder.

```powershell
npm.cmd ci
py -3.12 -m venv .venv
git clone --no-checkout https://github.com/florianfesti/boxes.git .local/boxes
git -C .local/boxes checkout --detach (Get-Content engine/BOXES_REVISION)
Get-ChildItem engine/patches/*.patch | Sort-Object Name | ForEach-Object {
    git -C .local/boxes apply $_.FullName
    if ($LASTEXITCODE -ne 0) { throw "Could not apply $($_.Name)" }
}
& .venv/Scripts/python.exe -m pip install -r engine/requirements.txt -e .local/boxes pytest==9.2.0
```

Keep each service running in its own terminal.

```powershell
# Engine, started from the engine folder
../.venv/Scripts/python.exe -m uvicorn plyengine.server:app --host 127.0.0.1 --port 8081

# API, started from the project folder
$env:PLYFINITY_RUN_MODE = 'local'
npm.cmd run api

# Editor, started from the project folder
npm.cmd run dev
```

## Verify a cut job

From `engine/`, run `python -m plyengine fixtures/mixed-drawers.yaml mixed-drawers.zip` or `python -m plyengine fixtures/mixed-wallboards.yaml wallboards.zip` with your virtual environment active. The standalone engine also accepts `--format dxf`. Open a sheet in the laser application at 1:1. Use the manifest for the full stock size, part placement, and orientation. Select machine settings and layer operations for your material and verify using a physical sample.

Run `npm run check`, `npm test`, and `npm run build` from the project folder. Run `python -m pytest` from `engine/`. With the local stack running, use `npx playwright install chromium` once and then `npm run test:e2e`. The browser tests cover the editor and real export path.

See [architecture](docs/architecture.md), [decisions](docs/decisions.md), and the [deployment runbook](docs/deployment.md). The standalone [engine source](engine/) has its own GPL license and upstream revision.
