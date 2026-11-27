# Fabrication contract

The version 1 job schema is released under CC0-1.0 so independent clients can implement it. The standalone engine is licensed separately under GPL-3.0-or-later.

YAML jobs use one stock profile and one or more bases. Tray IDs and base IDs share one namespace. A tray’s physical geometry depends on its width and depth in 42 mm grid cells and its height in millimetres. The editor’s position, color, and rotation are presentation data.

The ZIP manifest carries the schema version, engine revision, upstream revision, stock settings, format, sheet numbers, and part IDs. Each part lists its drawer and optional tray, its rotation on the sheet, and its extents in millimetres from the upper-left of the stock rectangle. The utilization ratio uses occupied bounding rectangles divided by total stock area.
