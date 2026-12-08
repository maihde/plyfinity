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
SHELF_FIXTURE = FIXTURE.with_name("shelf-wallboards.yaml")
GRID_SHELF_FIXTURE = FIXTURE.with_name("gridfinity-shelves.yaml")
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


@pytest.mark.parametrize(("stock", "width", "height", "count", "depth", "style"), [
    (3, 54, 282, 4, 80, "standard"),
    (6, 54, 282, 1, 80, "standard"),
    (6, 150, 282, 2, 100, "standard"),
    (3, 150, 390, 3, 137, "standard"),
    (6, 150, 462, 1, 120, "standard"),
    (6, 54, 282, 4, 80, "slim"),
    (3, 150, 390, 3, 137, "slim"),
    (6, 150, 390, 3, 200, "slim"),
])
def test_shelf_joinery_matches_the_wallboard_and_decks(tmp_path, stock, width, height, count, depth, style):
    job = yaml.safe_load(FIXTURE.read_bytes())
    job["board"].update(widthMm=width, heightMm=height, shelves={"count": count, "depthMm": depth, "supportStyle": style})
    job["stock"].update(widthMm=510, depthMm=510, thicknessMm=stock, burnMm=0)
    _, groups = generate(read_job(yaml.safe_dump(job).encode()), tmp_path, time.monotonic() + 20)
    parts = {part["role"]: outlines(paths) for part, paths in groups.values()}
    upper = [f"shelf-{index}" for index in range(1, count)]
    assert set(parts) == ROLES | {"shelf-left-support", "shelf-right-support", "bottom-shelf", *upper}
    assert all(path.isclosed() for paths in parts.values() for path in paths)

    *panel_holes, panel = parts["back-panel"]
    left, right, top, _ = panel.bbox()
    bottom_face = height - 12
    support_top = max(24, bottom_face - max(240, count * 88))
    support_height = bottom_face - support_top
    anchors = [support_top + 12, (support_top + bottom_face) // 2 - 6, bottom_face - 36]
    clear_width = width - 2 * (11 + stock)
    rear_fingers = 2 if clear_width < 30 else 3
    rear_margin = (clear_width - (12 * rear_fingers - 6)) / 2
    finger_count = (depth - 6) // 12
    end_land = (depth - 12 * finger_count + 6) / 2
    side_fingers = [(end_land + 12 * index, end_land + 12 * index + 6) for index in range(finger_count)]
    side_lands = list(zip([0, *(end for _, end in side_fingers)], [*(start for start, _ in side_fingers), depth]))
    upper_tabs = [(15, 27), (33, depth - 28), (depth - 22, depth - 10)]
    assert len(panel_holes) == 6 + rear_fingers
    for holes, x in ((panel_holes[:3], left + 11), (panel_holes[3:6], right - 11 - stock)):
        for hole, y in zip(holes, anchors):
            assert hole.bbox() == pytest.approx((x, x + stock, top + y, top + y + 12))
    for index, hole in enumerate(panel_holes[6:]):
        x = left + 11 + stock + rear_margin + 12 * index
        assert hole.bbox() == pytest.approx((x, x + 6, top + bottom_face - stock, top + bottom_face))

    for role in ("shelf-left-support", "shelf-right-support"):
        *shelf_holes, support = parts[role]
        left, right, top, bottom = support.bbox()
        is_mirror = role == "shelf-right-support"
        assert (right - left, bottom - top) == pytest.approx((support_height, depth + stock))
        assert relative(straight_spans(support, bottom), right if is_mirror else left, -1 if is_mirror else 1) == [
            (y - support_top, y - support_top + 12) for y in anchors
        ]
        assert len(shelf_holes) == 3 * (count - 1)
        mortises = []
        for hole in shelf_holes:
            assert not support.intersect(hole)
            h_left, h_right, h_top, h_bottom = hole.bbox()
            level = right - h_right if is_mirror else h_left - left
            mortises.append((level, h_right - h_left, bottom - stock - h_bottom, bottom - stock - h_top))
        for index in range(count - 1):
            level = int((bottom_face - stock - support_top) * (index + 1) / count + 0.5)
            for tab_index, (start, end) in enumerate(upper_tabs):
                assert mortises[index * 3 + tab_index] == pytest.approx((level, stock, start, end))
        tip_x = left if is_mirror else right
        root_x = tip_x + stock if is_mirror else tip_x - stock
        depth_zero = bottom - stock
        assert relative(straight_spans(support, tip_x, vertical=True), depth_zero, -1) == side_fingers
        assert relative(straight_spans(support, root_x, vertical=True), depth_zero, -1) == side_lands

    for role in upper:
        deck, = parts[role]
        left, right, top, bottom = deck.bbox()
        assert (right - left, bottom - top) == pytest.approx((depth, width - 22))
        for y in (top, bottom):
            assert relative(straight_spans(deck, y), left) == upper_tabs

    deck, = parts["bottom-shelf"]
    left, right, top, bottom = deck.bbox()
    assert (right - left, bottom - top) == pytest.approx((depth + stock, width - 22))
    for rim, recess in ((top, top + stock), (bottom, bottom - stock)):
        assert relative(straight_spans(deck, recess), left + stock) == side_fingers
        assert relative(straight_spans(deck, rim), left + stock) == side_lands
    assert relative(straight_spans(deck, left, vertical=True), top + stock) == [
        (rear_margin + 12 * index, rear_margin + 12 * index + 6) for index in range(rear_fingers)
    ]


def test_slim_supports_reduce_cut_part_area_without_changing_mating_parts(tmp_path):
    job = yaml.safe_load(SHELF_FIXTURE.read_bytes())
    slim = job["boards"][0]
    job["boards"] = [
        slim, {**slim, "id": "standard", "shelves": {"count": 2, "depthMm": 100}},
    ]
    job["stock"]["burnMm"] = 0
    _, groups = generate(read_job(yaml.safe_dump(job).encode()), tmp_path, time.monotonic() + 20)
    parts = {(part["boardId"], part["role"]): outlines(paths) for part, paths in groups.values()}
    for board_id, role in parts:
        if board_id != slim["id"]:
            continue
        reduced, standard = parts[board_id, role], parts["standard", role]
        if role in ("shelf-left-support", "shelf-right-support"):
            assert reduced[:-1] == standard[:-1]
            assert abs(reduced[-1].area()) < 0.7 * abs(standard[-1].area())
            contour = reduced[-1]
            curves = [index for index, segment in enumerate(contour) if isinstance(segment, CubicBezier)]
            assert sum(abs(contour[index].end - contour[index].start) > 4 for index in curves) >= 3
            for index in curves:
                curve = contour[index]
                assert abs(curve.unit_tangent(0) - contour[index - 1].unit_tangent(1)) < 0.002
                assert abs(curve.unit_tangent(1) - contour[(index + 1) % len(contour)].unit_tangent(0)) < 0.002
        else:
            assert reduced == standard


@pytest.mark.parametrize("stock", [3, 6])
def test_shelf_fixture_packs_with_burn_and_keeps_board_roles(stock):
    job = yaml.safe_load(SHELF_FIXTURE.read_bytes())
    job["stock"]["thicknessMm"] = stock
    kerf = 2 * job["stock"]["burnMm"]
    with ZipFile(io.BytesIO(export(yaml.safe_dump(job).encode()))) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        parts = [part for sheet in manifest["sheets"] for part in sheet["parts"]]
        shared = ROLES | {"shelf-left-support", "shelf-right-support", "bottom-shelf"}
        assert {part["role"] for part in parts if part["boardId"] == "double-shelf"} == shared | {"shelf-1"}
        assert {part["role"] for part in parts if part["boardId"] == "tall-shelf"} == shared
        assert len(parts) == 17
        curved_supports = set()
        shelf_panels = set()
        for sheet in manifest["sheets"]:
            svg = ET.fromstring(archive.read(sheet["file"]))
            assert {element.get("id") for element in svg} == {part["id"] for part in sheet["parts"]}
            for group in svg:
                part_id = group.get("id")
                if part_id in {"double-shelf-back-panel", "tall-shelf-back-panel"}:
                    cuts = [path for path in group if path.get("data-operation") == "cut"]
                    contours = outlines(cuts)
                    assert len(contours) == 10
                    for slot in contours[-4:-1]:
                        left, right, top, bottom = slot.bbox()
                        assert (right - left, bottom - top) == pytest.approx((6 - kerf, stock - kerf))
                    shelf_panels.add(part_id)
                if part_id in {"double-shelf-shelf-left-support", "double-shelf-shelf-right-support"}:
                    cuts = [path for path in group if path.get("data-operation") == "cut"]
                    assert any(isinstance(segment, CubicBezier) and abs(segment.end - segment.start) > 4
                               for contour in outlines(cuts) for segment in contour)
                    curved_supports.add(part_id)
        assert len(curved_supports) == 2
        assert len(shelf_panels) == 2


def test_shelf_depth_that_outgrows_stock_reports_the_shelf_support():
    job = yaml.safe_load(FIXTURE.read_bytes())
    job["board"].update(widthMm=54, shelves={"count": 1, "depthMm": 200})
    job["stock"].update(widthMm=300, depthMm=150)
    with pytest.raises(JobError) as exc:
        export(yaml.safe_dump(job).encode())
    assert exc.value.code == "oversized_part"
    assert exc.value.part_id == "wallboard-a-shelf-left-support"


@pytest.mark.parametrize("stock", [3, 6])
def test_gridfinity_cutouts_are_centered_on_selected_shelves(stock):
    job = yaml.safe_load(GRID_SHELF_FIXTURE.read_bytes())
    job["stock"]["thicknessMm"] = stock
    with ZipFile(io.BytesIO(export(yaml.safe_dump(job).encode()))) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        decks = {}
        for sheet in manifest["sheets"]:
            for group in ET.fromstring(archive.read(sheet["file"])):
                part_id = group.get("id")
                if part_id in {"grid-shelf-bottom-shelf", "grid-shelf-shelf-1", "grid-shelf-shelf-2"}:
                    decks[part_id] = outlines([path for path in group if path.get("data-operation") == "cut"])
        assert len(decks) == 3
        assert len(decks["grid-shelf-shelf-2"]) == 1
        for part_id in ("grid-shelf-shelf-1", "grid-shelf-bottom-shelf"):
            *cutouts, deck = decks[part_id]
            assert len(cutouts) == 4
            left, right, top, bottom = deck.bbox()
            rear_tabs = stock if part_id.endswith("-bottom-shelf") else 0
            center_x = (left + right + rear_tabs) / 2
            center_y = (top + bottom) / 2
            centers = []
            for cutout in cutouts:
                assert cutout.isclosed()
                assert any(isinstance(segment, CubicBezier) for segment in cutout)
                l, r, t, b = cutout.bbox()
                assert (r - l, b - t) == pytest.approx((37.8, 37.8), abs=0.001)
                centers.append(((l + r) / 2 - center_x, (t + b) / 2 - center_y))
            assert len({(round(x, 3), round(y, 3)) for x, y in centers}) == 4
            for axis in (0, 1):
                positions = sorted({round(center[axis], 3) for center in centers})
                assert positions == pytest.approx([-21, 21], abs=0.101)
                assert positions[1] - positions[0] == pytest.approx(42)


def test_gridfinity_shelves_validate_level_and_stock_clearance():
    job = yaml.safe_load(GRID_SHELF_FIXTURE.read_bytes())
    board = job["boards"][0]
    board["widthMm"] = 78
    assert read_job(yaml.safe_dump(job).encode())["boards"][0]["shelves"]["gridfinityLevels"] == [1, 3]
    job["stock"]["thicknessMm"] = 6
    with pytest.raises(JobError, match="Increase the shelf size") as exc:
        read_job(yaml.safe_dump(job).encode())
    assert exc.value.part_id == board["id"]
    board["shelves"]["gridfinityLevels"] = [4]
    with pytest.raises(JobError, match="above its shelf count"):
        read_job(yaml.safe_dump(job).encode())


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
