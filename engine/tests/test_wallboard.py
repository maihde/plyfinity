# SPDX-License-Identifier: GPL-3.0-or-later
import io
import json
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile

import pytest
import yaml
from svgpathtools import Line, parse_path

from plyengine.contract import JobError, read_job
from plyengine.fabricate import export, generate


FIXTURE = Path(__file__).resolve().parents[1] / "fixtures/wallboard.yaml"
ROLES = {"back-panel", "left-side", "right-side", "top-brace", "bottom-brace"}


def outlines(elements):
    return [subpath for el in elements for subpath in parse_path(el.get("d")).continuous_subpaths()]


def straight_spans(profile, position, *, vertical=False):
    def axes(point):
        return (point.real, point.imag) if vertical else (point.imag, point.real)

    spans = []
    for segment in profile:
        if not isinstance(segment, Line):
            continue
        start, lo = axes(segment.start)
        end, hi = axes(segment.end)
        if (start, end) == pytest.approx((position, position), abs=1e-5):
            spans.append(tuple(sorted((lo, hi))))
    return sorted(spans)


def relative(spans, origin, direction=1):
    return sorted(tuple(sorted(round(direction * (value - origin), 3) for value in span)) for span in spans)


@pytest.mark.parametrize("thickness", [3, 6])
@pytest.mark.parametrize(("height", "rows", "width"), [(282, 1, 54), (282, 2, 150), (390, 2, 222), (462, 2, 486)])
def test_wallboard_dimensions_hooks_and_stock_specific_joinery(tmp_path, thickness, height, rows, width):
    job = yaml.safe_load(FIXTURE.read_bytes())
    job["board"].update(heightMm=height, widthMm=width, cleatCount=rows)
    job["stock"].update(widthMm=510, depthMm=510, thicknessMm=thickness, burnMm=0)
    _, groups = generate(read_job(yaml.safe_dump(job).encode()), tmp_path, time.monotonic() + 20)
    assert len(groups) == 5
    parts = {part["role"]: outlines(paths) for part, paths in groups.values()}
    assert set(parts) == ROLES

    panel, = parts["back-panel"]
    assert panel.isclosed()
    x0, x1, y0, y1 = panel.bbox()
    assert (x1 - x0, y1 - y0) == pytest.approx((width, height))
    side_joints = [(start, start + 6) for start in range(0, height, 12)]
    for x in (x0 + thickness, x1 - thickness):
        assert relative(straight_spans(panel, x, vertical=True), y0) == side_joints
    brace_joints = [(start, start + 6) for start in range(12, width - 12, 12)]
    for y in (y0 + thickness, y1 - thickness):
        spans = relative(straight_spans(panel, y), x0)
        assert [(start, end) for start, end in spans if thickness <= start and end <= width - thickness] == brace_joints

    for role in ("left-side", "right-side"):
        side, = parts[role]
        l, r, top, bottom = side.bbox()
        assert (r - l, bottom - top) == pytest.approx((height, 18 + thickness))
        flip = role == "right-side"
        from_top = (lambda x: r - x) if flip else (lambda x: x - l)
        slopes = [sorted([from_top(seg.start.real), from_top(seg.end.real)])
                  for seg in side if isinstance(seg, Line)
                  and abs(seg.start.real - seg.end.real) > 9 and abs(seg.start.imag - seg.end.imag) > 9]
        assert sorted(round(lo, 3) for lo, _ in slopes) == [30, 174][:rows]
        assert all(hi - lo == pytest.approx(10) for lo, hi in slopes)
        tabs = relative(straight_spans(side, top), r if flip else l, -1 if flip else 1)
        assert tabs == side_joints
        seat_edge = straight_spans(side, bottom - thickness)
        assert relative(seat_edge, r if flip else l, -1 if flip else 1) == [(0, thickness)]
        seat_corner = straight_spans(side, r - thickness if flip else l + thickness, vertical=True)
        seat_spans = relative(seat_corner, bottom, -1)
        assert [span for span in seat_spans if span[0] == 0] == [(0, thickness)]

    top_brace, = parts["top-brace"]
    l, r, top, bottom = top_brace.bbox()
    assert (r - l, bottom - top) == pytest.approx((width, 18 + thickness))
    assert relative(straight_spans(top_brace, top), l) == brace_joints
    for x in (l, r):
        assert relative(straight_spans(top_brace, x, vertical=True), bottom, -1) == [(0, thickness)]

    bottom_brace, = parts["bottom-brace"]
    l, r, top, bottom = bottom_brace.bbox()
    assert (r - l, bottom - top) == pytest.approx((width - 2 * thickness, 6 + thickness))
    assert relative(straight_spans(bottom_brace, top), l - thickness) == brace_joints


def test_wallboard_requires_continuous_stock_and_packs_rotated_when_needed():
    job = yaml.safe_load(FIXTURE.read_bytes())
    job["stock"].update(widthMm=289, depthMm=156)
    with pytest.raises(JobError) as exc:
        read_job(yaml.safe_dump(job).encode())
    assert exc.value.code == "oversized_part"
    assert exc.value.part_id == "wallboard-a-back-panel"
    assert "157 × 289 mm" in str(exc.value)

    job["stock"]["depthMm"] = 157
    contents = export(yaml.safe_dump(job).encode())
    with ZipFile(io.BytesIO(contents)) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        assert manifest["kind"] == job["kind"]
        assert len(manifest["sheets"]) > 1
        parts = {}
        for sheet in manifest["sheets"]:
            svg = ET.fromstring(archive.read(sheet["file"]))
            assert (svg.get("width"), svg.get("height")) == ("289mm", "157mm")
            assert {g.get("id") for g in svg} == {part["id"] for part in sheet["parts"]}
            for part in sheet["parts"]:
                assert part["boardId"] == "wallboard-a"
                assert part["role"] not in parts
                parts[part["role"]] = part
                if part["role"] == "back-panel":
                    group = next(group for group in svg if group.get("id") == part["id"])
                    panel, = outlines(group)
                    assert panel.isclosed()
        assert set(parts) == ROLES
        assert parts["back-panel"]["rotation"] == 90
