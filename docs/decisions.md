# Architecture decisions

## Version the fabrication contract

`CutJobV1` is a YAML transport for a narrow set of Gridfinity fabrication inputs. A JSON Schema defines its data model. Browser drafts have their own version and include layout and selection data. Authentication, payment, raw generator configuration, and machine instructions are outside the fabrication contract. The response ZIP carries one SVG per sheet and a manifest with traceable part IDs and the engine version.

`WallboardCutJobV1` has a distinct job kind and API route so the Gridfinity contract and Gridfinity purchase records remain valid. Version 2 batches reuse the single-board schema. The optional `shelves` object applies to both versions and holds the shelf count, depth, and optional `supportStyle` per board. Shelved boards default to `standard` and may use `slim`. Optional `gridfinityLevels` selects shelf decks from the bottom up, with level 1 representing the bottom shelf. Each selected deck gets centered 38 mm openings at a 42 mm pitch and at least 6 mm of material around the grid. A board that omits the `shelves` object uses the original five-part geometry. The wallboard uses original parametric geometry and records part roles in the export manifest. Both routes enforce the same export access and quota.

## Host the static editor and scale compute to zero

Firebase Hosting serves the editor and rewrites the API path to Cloud Run. Separate request-billed Cloud Run services in `us-central1` host the API and IAM-protected engine. Start with zero minimum instances, a service-level maximum of three for each service, one active export per engine instance, an engine deadline of 20 seconds, and an API deadline of 30 seconds. Registry, logging, transfer, and future storage may incur separate charges.

## Publish the fabrication engine independently

Boxes.py is GPL-3.0-or-later. The fabrication engine and local upstream patches are released as their own GPL-3.0-or-later source package. The product talks to it over a versioned network API. Maintain notices, dependency license records, and the matching build and source revision. Obtain review of the actual distribution and integration before publicly releasing the private product alongside it.
