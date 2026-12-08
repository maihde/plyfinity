# SPDX-License-Identifier: GPL-3.0-or-later
import hashlib
import io
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from contextlib import contextmanager
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import yaml

from .contract import JobError, MAX_ARCHIVE, ROOT, WALLBOARD_KIND, read_job, wallboards
from .engrave import board_name_path

SVG = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG)
BOXES_REVISION = (ROOT / "BOXES_REVISION").read_text().strip()
ENGINE_REVISION = os.environ.get("PLYFINITY_ENGINE_REVISION") or hashlib.sha256(b"".join(
    path.read_bytes() for relative in ("plyengine/*.py", "plyengine/fonts/*.ttf", "patches/*.patch", "contract/*.json",
                                      "requirements.txt", "BOXES_REVISION")
    for path in sorted(ROOT.glob(relative))
)).hexdigest()[:16]
MAX_SHEETS = 75
MAX_PARTS = 700
WALLBOARD_PARTS = ("back-panel", "left-side", "right-side", "top-brace", "bottom-brace")


def boxes_cli(arguments, cwd, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise JobError("job_timed_out", "Fabrication exceeded 20 seconds. Try a smaller job.", 504)
    try:
        subprocess.run([sys.executable, "-m", "boxes.scripts.boxes_main", *arguments], cwd=cwd,
                       timeout=remaining, check=True, capture_output=True,
                       env={**os.environ, "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"})
    except subprocess.TimeoutExpired as exc:
        raise JobError("job_timed_out", "Fabrication exceeded 20 seconds. Try a smaller job.", 504) from exc
    except subprocess.CalledProcessError as exc:
        print(exc.stderr.decode("utf-8", "replace")[-1500:], file=sys.stderr)
        raise JobError("generation_failed", "Boxes.py could not fabricate these dimensions. Check the sheet and part sizes.") from exc


def generator_entries(job):
    if job.get("kind") == WALLBOARD_KIND:
        sources = []
        for board in wallboards(job):
            source = {"boardId": board["id"]}
            if board.get("name"):
                source["boardName"] = board["name"]
            args = {"x": board["widthMm"], "y": board["heightMm"], "cleat_count": board["cleatCount"]}
            if shelves := board.get("shelves"):
                args.update(shelf_count=shelves["count"], shelf_depth=shelves["depthMm"])
                if "supportStyle" in shelves:
                    args["shelf_support_style"] = shelves["supportStyle"]
                if levels := shelves.get("gridfinityLevels"):
                    args["shelf_gridfinity"] = ",".join(map(str, levels))
            sources.append(("NeatFrenchCleatWallboard", args, source))
        return sources
    stock = job["stock"]
    usable = [extent - 2 * stock["edgeClearanceMm"] for extent in (stock["widthMm"], stock["depthMm"])]
    # Dovetail depth is 0.3 times thickness. Reserve a protrusion and the
    # burn expansion on both sides before validating the actual cut paths.
    joint_reserve = 2 * (0.3 * stock["thicknessMm"] + stock["burnMm"])
    sources = []
    for base in job["bases"]:
        cut_pads = base.get("cutPads", False)
        if base.get("output", True):
            width, depth = base["widthMm"], base["depthMm"]
            args = {"size_x": width, "size_y": depth, "x": 0, "y": 0, "h": 0,
                    "base_type": base.get("baseType", "standard"), "panel_edge": "D", "cut_pads": cut_pads}
            fits = any(w + 2 * stock["burnMm"] <= usable[0] and d + 2 * stock["burnMm"] <= usable[1]
                       for w, d in ((width, depth), (depth, width)))
            if not fits:
                args.update(panel_x=max(1, math.floor(usable[0] - joint_reserve)),
                            panel_y=max(1, math.floor(usable[1] - joint_reserve)))
            sources.append(("GridfinityBase", args, {"baseId": base["id"]}))
        for tray in base["trays"]:
            if not tray.get("output", True):
                continue
            height = f"{tray['heightU']}u" if "heightU" in tray else tray["heightMm"]
            columns, rows = 1, 1
            if tray.get("dividers"):
                if layout := tray.get("dividerLayout"):
                    columns, rows = int(layout["columns"]), int(layout["rows"])
                else:
                    columns, rows = tray["widthCells"], tray["depthCells"]
                    if columns == rows == 1:
                        columns = 2
            args = {"nx": tray["widthCells"], "ny": tray["depthCells"], "h": height,
                    "countx": columns, "county": rows, "gen_pads": not cut_pads, "cut_pads_mag_diameter": 0,
                    "stacking": 0, "layout": "__GENERATE__"}
            sources.append(("GridfinityTrayLayout", args, {"baseId": base["id"], "trayId": tray["id"]}))
    return sources


def generate(job, directory, deadline):
    sources = generator_entries(job)
    stock = job["stock"]
    configuration = {
        "Defaults": {"thickness": stock["thicknessMm"], "burn": stock["burnMm"],
                     "labels": 0, "reference": 0, "qr_code": 0, "inner_corners": "corner"},
        "Boxes": [{"name": "part", "box_type": name, "args": args} for name, args, _ in sources],
    }
    (directory / "batch.yaml").write_text(yaml.safe_dump(configuration), encoding="utf-8")
    boxes_cli(["--multi-generator", "batch.yaml", "."], directory, deadline)
    groups = {}
    filenames = []
    for index, (_, args, source) in enumerate(sources):
        name = f"part_{index}.svg"
        filenames.append(name)
        owner = source.get("boardId") or source.get("trayId") or source["baseId"]
        try:
            root = ET.parse(directory / name).getroot()
        except (ET.ParseError, OSError) as exc:
            raise JobError("generation_failed", f"Boxes.py returned no drawing for {owner}.", part_id=owner) from exc
        drawing_groups = root.findall(f"{{{SVG}}}g")
        part_roles = WALLBOARD_PARTS if "boardId" in source else None
        if part_roles and (shelf_count := args.get("shelf_count")):
            part_roles += ("shelf-left-support", "shelf-right-support",
                           *(f"shelf-{level}" for level in range(1, shelf_count)), "bottom-shelf")
        if part_roles and len(drawing_groups) != len(part_roles):
            raise JobError("invalid_geometry", "Boxes.py returned an unexpected number of wallboard parts.", 502)
        if not drawing_groups:
            raise JobError("invalid_geometry", "Boxes.py returned an empty drawing.", 502)
        for index_in_source, group in enumerate(drawing_groups):
            path_elements = list(group)
            if not path_elements or any(
                path.tag != f"{{{SVG}}}path" or not path.get("d") or "transform" in path.attrib
                for path in path_elements
            ):
                raise JobError("invalid_geometry", "Boxes.py returned unsupported part geometry.", 502)
            role = part_roles[index_in_source] if part_roles else None
            part = {**source, "id": f"{owner}-{role or f'p{index_in_source + 1}'}"}
            if role:
                part["role"] = role
            key = f"{name}:{group.get('id')}"
            groups[key] = (part, path_elements)
    if len(groups) > MAX_PARTS:
        raise JobError("job_too_large", f"A job supports at most {MAX_PARTS} cut parts.", 413)
    return filenames, groups


def pack(stock, filenames, groups, directory, deadline):
    boxes_cli(["--merge", "--placement-json", "--rotation", "--panel_width", str(stock["widthMm"]),
               "--panel_height", str(stock["depthMm"]), "--edge-clearance", str(stock["edgeClearanceMm"]),
               "--part-spacing", str(stock["partSpacingMm"]), "--output", "packed.json", *filenames],
              directory, deadline)
    result = json.loads((directory / "packed.json").read_text(encoding="utf-8"))
    if result["unplaced"]:
        key = result["unplaced"][0]
        part_id = groups[key][0]["id"]
        raise JobError("oversized_part", f"Part {part_id} cannot fit on the usable stock. Increase the sheet size or reduce the part dimensions.",
                       part_id=part_id)
    if len(result["placements"]) != len(groups) or {item["id"] for item in result["placements"]} != set(groups):
        raise JobError("invalid_geometry", "The sheet plan did not contain each cut part exactly once.", 502)
    return result["placements"]


def verify_placement(stock, item, occupied):
    left, top, right, bottom = item["bbox"]
    width, height = right - left, bottom - top
    if item["rotated"]:
        width, height = height, width
    x, y = item["x"], item["y"]
    gap, margin, tolerance = stock["partSpacingMm"], stock["edgeClearanceMm"], 0.00001
    if (not all(map(math.isfinite, (width, height, x, y))) or min(width, height) <= 0
            or min(x, y) < margin - tolerance or x + width > stock["widthMm"] - margin + tolerance
            or y + height > stock["depthMm"] - margin + tolerance):
        raise JobError("invalid_geometry", "A packed cut path exceeded the usable sheet boundary.", 502)
    for ox, oy, ow, oh in occupied:
        if not (x + width + gap <= ox + tolerance or ox + ow + gap <= x + tolerance
                or y + height + gap <= oy + tolerance or oy + oh + gap <= y + tolerance):
            raise JobError("invalid_geometry", "Two packed parts overlap or violate part spacing.", 502)
    occupied.append((x, y, width, height))
    return {"xMm": round(x, 6), "yMm": round(y, 6),
            "widthMm": round(width, 6), "depthMm": round(height, 6), "rotation": 90 if item["rotated"] else 0}


def is_etch(path):
    stroke = re.fullmatch(r"rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)", path.get("stroke", ""))
    if not stroke:
        raise JobError("invalid_geometry", "A cut operation has no recognized color.", 502)
    if tuple(map(int, stroke.groups())) not in {(0, 0, 0), (0, 0, 255), (0, 255, 0), (0, 255, 255)}:
        raise JobError("invalid_geometry", "A cut operation has an unsupported color.", 502)
    return stroke.group(2) == "255"


def translate(point, item):
    left, top, _, bottom = item["bbox"]
    x, y = ((bottom - point.imag, point.real - left) if item["rotated"]
            else (point.real - left, point.imag - top))
    return complex(item["x"] + x, item["y"] + y)


def put_zip(archive, name, data):
    info = ZipInfo(name)
    info.compress_type = ZIP_DEFLATED
    archive.writestr(info, data)


@contextmanager
def time_phase(timings, name):
    started = time.monotonic()
    try:
        yield
    finally:
        timings[name] = round((time.monotonic() - started) * 1000)


def export(job_yaml, output_format="svg", *, timings=None):
    job = read_job(job_yaml)
    stock = job["stock"]
    deadline = time.monotonic() + 20
    if timings is None:
        timings = {}
    with tempfile.TemporaryDirectory(prefix="plyfinity-") as folder:
        directory = Path(folder)
        with time_phase(timings, "generationMs"):
            filenames, groups = generate(job, directory, deadline)
        with time_phase(timings, "packingMs"):
            placements = pack(stock, filenames, groups, directory, deadline)
    sheets = {}
    for item in placements:
        sheets.setdefault(item["bin"], []).append(item)
    if len(sheets) > MAX_SHEETS:
        raise JobError("job_too_large", f"A job supports at most {MAX_SHEETS} sheets.", 413)
    width, height = stock["widthMm"], stock["depthMm"]
    manifest = {"version": 1, "engineRevision": ENGINE_REVISION, "boxesRevision": BOXES_REVISION, "stock": stock,
                "format": output_format, "sheets": []}
    shelved_boards = set()
    if job.get("kind") == WALLBOARD_KIND:
        manifest["kind"] = WALLBOARD_KIND
        shelved_boards = {board["id"] for board in wallboards(job) if "shelves" in board}
    result = io.BytesIO()
    with ZipFile(result, "w") as archive:
        total_area = 0
        for number, (_, items) in enumerate(sorted(sheets.items()), 1):
            if time.monotonic() >= deadline:
                raise JobError("job_timed_out", "Fabrication exceeded 20 seconds. Try a smaller job.", 504)
            name = f"sheet-{number:02}.{output_format}"
            svg = ET.Element(f"{{{SVG}}}svg", width=f"{width}mm", height=f"{height}mm", viewBox=f"0 0 {width} {height}")
            parts, occupied, dxf_parts = [], [], []
            for item in items:
                part, paths = groups[item["id"]]
                parts.append({**part, **verify_placement(stock, item, occupied)})
                left, top, _, bottom = item["bbox"]
                transform = (f"translate({item['x']:.8f} {item['y']:.8f}) "
                             + (f"rotate(90) translate({-left:.8f} {-bottom:.8f})" if item["rotated"]
                                else f"translate({-left:.8f} {-top:.8f})"))
                group = ET.SubElement(svg, f"{{{SVG}}}g", id=part["id"], transform=transform,
                                      style="fill:none;stroke-linecap:round;stroke-linejoin:round")
                if part.get("role") == "back-panel" and part.get("boardName"):
                    try:
                        thickness = stock["thicknessMm"]
                        side_inset = 13 + thickness if part["boardId"] in shelved_boards else None
                        engraving = board_name_path(part["boardName"], item["bbox"], thickness, side_inset=side_inset)
                    except ValueError as exc:
                        raise JobError("invalid_dimensions", f"Board {part['boardId']}. {exc}", part_id=part["id"]) from exc
                    if engraving:
                        paths = [*paths, ET.Element(f"{{{SVG}}}path", d=engraving, stroke="rgb(0,255,0)",
                                                     attrib={"stroke-width": "0.1"})]
                for path in paths:
                    operation = "etch" if is_etch(path) else "cut"
                    ET.SubElement(group, f"{{{SVG}}}path", {"d": path.get("d"), "data-operation": operation,
                                  "stroke": path.get("stroke"), "stroke-width": path.get("stroke-width")})
                    dxf_parts.append((item, path.get("d"), operation))
            if output_format == "dxf":
                from .dxf import write_dxf
                put_zip(archive, name, write_dxf(dxf_parts, height))
            else:
                put_zip(archive, name, ET.tostring(svg, encoding="utf-8", xml_declaration=True))
            manifest["sheets"].append({"number": number, "file": name, "parts": parts})
            total_area += sum(w * h for _, _, w, h in occupied)
            if archive.fp.tell() > MAX_ARCHIVE:
                raise JobError("job_too_large", "The output exceeds the 12 MiB download limit.", 413)
        manifest["areaUtilization"] = total_area / (len(sheets) * width * height)
        put_zip(archive, "manifest.json", json.dumps(manifest, separators=(",", ":"), sort_keys=True))
    if result.tell() > MAX_ARCHIVE:
        raise JobError("job_too_large", "The output exceeds the 12 MiB download limit.", 413)
    return result.getvalue()
