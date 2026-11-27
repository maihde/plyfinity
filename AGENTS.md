# Working on PlyFinity

- Read `docs/architecture.md` before changing behavior or deployment. It records the milestone and release gates. Keep decisions about contracts, hosting, and license boundaries in `docs/decisions.md`.
- Work in vertical slices. Start from a reproducible input, make the smallest complete change, and record the checks run and any release gate that still needs manual verification.
- `engine/contract/cut-job-v1.schema.json` owns the public fabrication request shape. The browser serializes it, the API and engine validate it, and `engine/fixtures/mixed-drawers.yaml` exercises it end to end. Update the contract and consumers together. Introduce a new version for breaking changes.
- Verify product changes with `npm run check`, `npm test`, and `npm run build`. Verify fabrication changes with `python -m pytest` from `engine/` and the mixed-drawer CLI command in the README. Use `npm run test:e2e` against the real local stack for export and editor changes. Keep the physical fabrication checklist current.
- Keep upstream Boxes.py changes in `engine/patches/` with a regression test and a rationale. Pin a full upstream commit and report it in manifests. Prefer submitting generally applicable fixes upstream. Preserve copyright and source availability obligations.
- Keep deployment secrets out of Git. Use local adapters for cloud identity and app attestation in development. Preserve isolation between the public product and the GPL fabrication engine.
