# Fabrication contract

The version 1 job schema is released under CC0-1.0 so independent clients can implement it. The standalone engine is licensed separately under GPL-3.0-or-later.

YAML jobs use one stock profile and one or more bases. Tray IDs and base IDs share one namespace. Width and depth use 42 mm grid cells. Set `heightU` to a whole Gridfinity unit count from 3 to 21. Each U adds 7 mm to the assembled height, including the feet. Existing jobs can continue to specify the walls’ height with `heightMm`. Supply exactly one height field. The editor’s position, color, and rotation are presentation data.

Set `dividers: true` to add compartments. An optional `dividerLayout` object specifies equal-width columns and equal-depth rows using whole numbers from 1 to 12. The tray footprint, stock thickness, and burn correction may limit the counts further so the finger joints fit. Without a custom layout, the default is one compartment per Gridfinity cell, or one center divider for a 1 × 1 tray. Omit `dividers` or use `false` for an open tray.

Set `baseType` to `standard` for a single layer or `refined` for the grid plus a backing layer. On a split refined base, both layers use the same dovetail seams. Set `cutPads: true` to cut reusable tray feet from the openings using Boxes.py’s default magnet holes. The trays on that base use these feet. The defaults are `standard` and `false`.

Set `output: false` on a base or tray to skip it in this cut job. The flags are independent. A skipped base still provides the drawer dimensions and pad settings for its trays. Omit the field or set it to `true` to include an item.

The ZIP manifest carries the schema version, engine revision, upstream revision, stock settings, format, sheet numbers, and part IDs. Each part lists its drawer and optional tray, its rotation on the sheet, and its extents in millimetres from the upper-left of the stock rectangle. The utilization ratio uses occupied bounding rectangles divided by total stock area.
