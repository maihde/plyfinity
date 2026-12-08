# PlyFinity architecture

The editor owns drawer dimensions, tray positions, colors, and local draft persistence. On export, it sends a versioned YAML fabrication job to the public API. The API validates the job, checks export access, and invokes the private engine. The engine generates and packs baseplate and tray parts and returns a ZIP with full-scale SVG sheets and an assembly manifest. The preview and the download use the same sheet files.

The Neat French Cleat planner saves a wall's rail dimensions, board list, and placements in its own local draft. It uses the positions of the hooks and the full board outlines to validate placement. A cut job can include up to 24 enabled boards, including unplaced boards, in one stock profile. The existing engine and export access path serve both planners. Each wallboard uses a continuous panel, two single-layer cleat sides, and two braces from either 3 mm or 6 mm stock. The sides and braces interlock with 6 mm-wide fingers around the panel perimeter. The top brace also keys into a stock-thickness recess at the rear corner of each side. An optional shelf assembly adds two front supports, up to three captured upper shelves, and a bottom shelf. The bottom shelf and the full bottom edges of the supports use opposing Boxes.py finger-joint edges. Rear fingers seat in the back panel. Slim supports remove material between shelf levels and leave a continuous rear spine with material around the joints. The sheet packer uses rectangular bounds for both profiles. Taller panels or deeper shelves may need larger sheets.

## Milestones

1. Establish Git, architecture decisions, and repository guidance.
2. Verify the pinned Boxes.py batch generator, sheet packer, and mixed-drawer fixture locally.
3. Connect the React editor, keyboard and pointer placement, and IndexedDB drafts to the real backend. Run the browser and fabrication checks without cloud credentials.
4. Run a closed beta, observe a cold export and scale-to-zero, and test a rollback. Verify physical fit before opening the beta publicly. Launch free SVGs with consent-aware ads outside the editor once launch checks pass.
5. Add Firebase Auth, one-time Stripe Checkout, signed webhook fulfillment in Firestore, and private storage for immutable paid DXF artifacts.

## Release gates

- Generate the mixed-drawer fixture containing a 337 × 253 mm base on 300 × 200 mm stock. Verify dimensions, 42 mm center spacing across seams, parts and operation preservation, panel margins, and consistent preview/export scale.
- Import the fixture at 1:1 in laser software, cut it with calibrated stock and machine settings, and assemble the base sections and trays. Record the machine, actual material thickness, effective burn, measured fit, and any changes required.
- For a public wallboard release, import the wallboard export at 1:1 and cut and assemble samples from both thicknesses. Verify the top brace tabs seat in both sides, the single-layer sides seat freely on actual rails, and both hooks engage together on a two-row board. Record the machine, material, burn correction, and fit results.
- Run the wallboard browser and CLI workflows against the real engine. Verify overlapping boards stay out of the wall layout and that each enabled board contributes five traceable base parts, plus two supports and its decks when configured.
- Cut the shelf fixture in both stock thicknesses with the standard and slim supports. Confirm all three tabs on each side of an upper shelf seat in their matching slots. Check that the bottom shelf presses into the finger joints from below and its rear tabs fit the stock-thickness slots in the back panel before gluing. Record the material, kerf calibration, and fit before publishing the shelf feature.
- Cut the Gridfinity shelf fixture and check that the tray feet seat in the selected shelves. Verify the openings preserve the shelf joints and leave clearance around the grid.
- Run the browser workflow against the real engine. Verify drawer switching, selection, rotations, resizing, draft recovery, exclusion of unplaced trays, and matching preview and download.
- Verify the launch environment’s attestation, API-to-engine IAM, resource limits, budget alerts, scale-to-zero, cold starts, and rollback. Keep ad scripts disabled until consent and placement checks pass.
- Verify payment success, retry and duplicate events, asynchronous settlement, refunds, account isolation, and retrieval of the exact purchased artifact before enabling checkout.

## Local verification

The mixed-drawer fixture uses a 337 × 253 mm split base and a 169 × 127 mm second base. The engine exported 30 parts on four 300 × 200 mm sheets. LightBurn 1.7.03 imported sheet 1 and reported 292.500 × 169.600 mm for its selected cut paths, matching the manifest. The machine was disconnected during import. Cutting and assembly remain a release gate.
