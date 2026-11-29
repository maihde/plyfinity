# Fabrication contract

The job schemas are released under CC0-1.0 so independent clients can implement them. The standalone engine is licensed separately under GPL-3.0-or-later.

## Gridfinity

YAML jobs use one stock profile and one or more bases. Tray IDs and base IDs share one namespace. Width and depth use 42 mm grid cells. Set `heightU` to a whole Gridfinity unit count from 3 to 21. Each U adds 7 mm to the assembled height, including the feet. Existing jobs can continue to specify the walls’ height with `heightMm`. Supply exactly one height field. The editor’s position, color, and rotation are presentation data.

Set `dividers: true` to add compartments. An optional `dividerLayout` object specifies equal-width columns and equal-depth rows using whole numbers from 1 to 12. The tray footprint, stock thickness, and burn correction may limit the counts further so the finger joints fit. Without a custom layout, the default is one compartment per Gridfinity cell, or one center divider for a 1 × 1 tray. Omit `dividers` or use `false` for an open tray.

Set `baseType` to `standard` for a single layer or `refined` for the grid plus a backing layer. On a split refined base, both layers use the same dovetail seams. Set `cutPads: true` to cut reusable tray feet from the openings using Boxes.py’s default magnet holes. The trays on that base use these feet. The defaults are `standard` and `false`.

Set `output: false` on a base or tray to skip it in this cut job. The flags are independent. A skipped base still provides the drawer dimensions and pad settings for its trays. Omit the field or set it to `true` to include an item.

The ZIP manifest carries the schema version, engine revision, upstream revision, stock settings, format, sheet numbers, and part IDs. Each part lists its drawer and optional tray, its rotation on the sheet, and its extents in millimetres from the upper-left of the stock rectangle. The utilization ratio uses occupied bounding rectangles divided by total stock area.

## Neat French Cleat wallboard

Send a wallboard job to `POST /api/v1/wallboard-cut-jobs` for SVG or use the local engine CLI. Set `kind` to `neat-french-cleat-wallboard` and provide one stock profile. Version 2 accepts a `boards` list with 1 to 24 boards with unique IDs. Version 1 accepts a single `board` object. See `fixtures/mixed-wallboards.yaml` and `fixtures/wallboard.yaml` for examples. Each board includes its ID, width, height, and hook count. Wall dimensions, placement, and Output settings belong to the browser draft.

Widths run from 54 to 486 mm in 24 mm increments. Choose a height of 282, 390, or 462 mm and a stock thickness of 3 or 6 mm. A 282 mm board accepts one or two hook rows. Each taller preset has two. The selected thickness applies to all five parts, with one piece per cleat side. An optional single-line `name` of up to 40 characters is engraved near the top of the back panel. Names use the included DejaVu Sans Mono font and wrap to fit the panel. The wallboard manifest adds the job kind and gives every part a board ID and role, plus the name when supplied.
