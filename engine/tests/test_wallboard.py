# SPDX-License-Identifier: GPL-3.0-or-later
import io
import json
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile

import ezdxf
import pytest
import yaml
from svgpathtools import CubicBezier, Line, parse_path

from plyengine.contract import JobError, read_job
from plyengine.engrave import board_name_path
from plyengine.fabricate import export, generate


FIXTURE = Path(__file__).resolve().parents[1] / "fixtures/wallboard.yaml"
BATCH_FIXTURE = FIXTURE.with_name("mixed-wallboards.yaml")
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
                    assert all(path.get("data-operation") == "cut" for path in group)
        assert set(parts) == ROLES
        assert parts["back-panel"]["rotation"] == 90


def test_mixed_wallboards_share_stock_and_keep_each_parts_board_id():
    contents = export(BATCH_FIXTURE.read_bytes())
    names = {board["id"]: board["name"] for board in read_job(BATCH_FIXTURE.read_bytes())["boards"]}
    with ZipFile(io.BytesIO(contents)) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        roles = {"short-board": set(), "tall-board": set()}
        assert len(manifest["sheets"]) > 1
        assert any(len({part["boardId"] for part in sheet["parts"]}) == 2 for sheet in manifest["sheets"])
        for sheet in manifest["sheets"]:
            svg = ET.fromstring(archive.read(sheet["file"]))
            assert {group.get("id") for group in svg} == {part["id"] for part in sheet["parts"]}
            for part in sheet["parts"]:
                board_id, role = part["boardId"], part["role"]
                assert part["id"] == f"{board_id}-{role}"
                assert part["boardName"] == names[board_id]
                assert role not in roles[board_id]
                roles[board_id].add(role)
                group = next(group for group in svg if group.get("id") == part["id"])
                engravings = [path for path in group if path.get("data-operation") == "etch"]
                cuts = [path for path in group if path.get("data-operation") == "cut"]
                assert len(engravings) == (1 if role == "back-panel" else 0)
                if engravings:
                    outline, = outlines(cuts)
                    l, r, t, b = outline.bbox()
                    el, er, et, eb = parse_path(engravings[0].get("d")).bbox()
                    assert l < el < er < r and t < et < eb < b
        assert all(board_roles == ROLES for board_roles in roles.values())


def test_wallboard_batch_rejects_overflow_duplicate_ids_and_oversized_boards():
    job = yaml.safe_load(BATCH_FIXTURE.read_bytes())
    boards = job["boards"]
    job["boards"] = [{**boards[0], "id": f"board-{index}"} for index in range(25)]
    with pytest.raises(JobError, match="is too long"):
        read_job(yaml.safe_dump(job).encode())
    job["boards"] = [boards[0], {**boards[1], "id": boards[0]["id"]}]
    with pytest.raises(JobError, match="Duplicate board ID"):
        read_job(yaml.safe_dump(job).encode())
    job["boards"] = boards
    job["stock"]["depthMm"] = 300
    with pytest.raises(JobError, match="tall-board") as exc:
        read_job(yaml.safe_dump(job).encode())
    assert exc.value.part_id == "tall-board-back-panel"


def test_long_engraving_wraps_inside_a_narrow_panel():
    path = parse_path(board_name_path("Étage & extra-wide workshop sockets", (20, 30, 74, 312), 6))
    left, right, top, bottom = path.bbox()
    assert 32 <= left < right <= 62
    assert top == pytest.approx(42)
    assert 15 < bottom - top < 90
    assert all(isinstance(segment, (Line, CubicBezier)) for segment in path)


def test_named_wallboard_dxf_keeps_the_label_on_the_etch_layer():
    job = yaml.safe_load(FIXTURE.read_bytes())
    job["board"]["name"] = "Étage & sockets"
    with ZipFile(io.BytesIO(export(yaml.safe_dump(job, allow_unicode=True).encode(), "dxf"))) as archive:
        layers = set()
        for name in archive.namelist():
            if name.endswith(".dxf"):
                document = ezdxf.read(io.StringIO(archive.read(name).decode("ascii")))
                layers.update(entity.dxf.layer for entity in document.modelspace())
        assert layers == {"CUT", "ETCH"}
