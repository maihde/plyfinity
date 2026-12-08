# SPDX-License-Identifier: GPL-3.0-or-later
import json
import math
import re
from pathlib import Path

import yaml
from jsonschema import Draft7Validator
from referencing import Registry, Resource
from yaml.events import AliasEvent
from yaml.resolver import BaseResolver

ROOT = Path(__file__).resolve().parents[1]
MAX_BODY = 64 * 1024
MAX_ARCHIVE = 12 * 1024 * 1024
PITCH = 42
VALIDATOR = Draft7Validator(json.loads((ROOT / "contract/cut-job-v1.schema.json").read_text()))
WALLBOARD_KIND = "neat-french-cleat-wallboard"
WALLBOARD_SCHEMA = json.loads((ROOT / "contract/wallboard-cut-job-v1.schema.json").read_text())
WALLBOARD_VALIDATOR = Draft7Validator(WALLBOARD_SCHEMA)
WALLBOARD_BATCH_VALIDATOR = Draft7Validator(
    json.loads((ROOT / "contract/wallboard-cut-job-v2.schema.json").read_text()),
    registry=Registry().with_resource(WALLBOARD_SCHEMA["$id"], Resource.from_contents(WALLBOARD_SCHEMA)),
)


class JobError(Exception):
    def __init__(self, code, message, status=422, part_id=None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.part_id = part_id

    def payload(self):
        error = {"code": self.code, "message": str(self)}
        if self.part_id is not None:
            error["partId"] = self.part_id
        return {"error": error}


class JobLoader(yaml.SafeLoader):
    # Use JSON-style implicit scalars so the API and engine parse the same
    # document. Keep dates, YAML 1.1 booleans, and sexagesimals as strings.
    yaml_implicit_resolvers = {}


JobLoader.add_implicit_resolver("tag:yaml.org,2002:int", re.compile(r"^-?(0|[1-9][0-9]*)$"), "-0123456789")
JobLoader.add_implicit_resolver("tag:yaml.org,2002:float", re.compile(
    r"^-?(0|[1-9][0-9]*)(\.[0-9]+([eE][+-]?[0-9]+)?|[eE][+-]?[0-9]+)$"), "-0123456789")
JobLoader.add_implicit_resolver("tag:yaml.org,2002:bool", re.compile(r"^(true|false)$"), "tf")
JobLoader.add_implicit_resolver("tag:yaml.org,2002:null", re.compile(r"^(null|)$"), ["n", ""])


def unique_mapping(loader, node):
    entries = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node)
        if not isinstance(key, str) or key in entries:
            raise ValueError("YAML mapping keys must be unique strings.")
        entries[key] = loader.construct_object(value_node)
    return entries


JobLoader.add_constructor(BaseResolver.DEFAULT_MAPPING_TAG, unique_mapping)


def read_job(body: bytes):
    if len(body) > MAX_BODY:
        raise JobError("job_too_large", "A YAML job may use at most 64 KiB.", 413)
    try:
        source = body.decode("utf-8")
        for index, event in enumerate(yaml.parse(source)):
            if (index >= 2500 or isinstance(event, AliasEvent)
                    or getattr(event, "anchor", None) or getattr(event, "tag", None)
                    or getattr(event, "version", None) or getattr(event, "tags", None)):
                raise ValueError("Use plain YAML without aliases, tags, or directives.")
        result = yaml.load(source, Loader=JobLoader)
    except (UnicodeError, ValueError, yaml.YAMLError, RecursionError) as exc:
        raise JobError("invalid_yaml", "Use a single YAML document with unique keys and plain values.", 400) from exc

    wallboard = isinstance(result, dict) and result.get("kind") == WALLBOARD_KIND
    validator = VALIDATOR
    if wallboard:
        validator = WALLBOARD_BATCH_VALIDATOR if result.get("version") == 2 else WALLBOARD_VALIDATOR
    error = next(validator.iter_errors(result), None)
    if error:
        field = ".".join(str(segment) for segment in error.path)
        raise JobError("invalid_dimensions", f"Invalid job field {field or 'job'}: {error.message}")
    if wallboard:
        validate_wallboard(result)
    else:
        validate_dimensions(result)
    return result


def wallboards(job):
    return job["boards"] if job["version"] == 2 else [job["board"]]


def validate_wallboard(job):
    stock = job["stock"]
    allowance = 2 * (stock["edgeClearanceMm"] + stock["burnMm"])
    ids = set()
    for board in wallboards(job):
        board_id = board["id"]
        if board_id in ids:
            raise JobError("invalid_dimensions", f"Duplicate board ID {board_id}.", part_id=board_id)
        ids.add(board_id)
        shelves = board.get("shelves")
        if shelves and (levels := shelves.get("gridfinityLevels")):
            from boxes.generators.neatfrenchcleatwallboard import NeatFrenchCleatWallboard

            if any(level > shelves["count"] for level in levels):
                raise JobError("invalid_dimensions", f"Board {board_id} has a Gridfinity level above its shelf count.",
                               part_id=board_id)
            grid_size = NeatFrenchCleatWallboard.shelf_grid_size(board["widthMm"], shelves["depthMm"],
                                                               stock["thicknessMm"])
            if not all(grid_size):
                raise JobError("invalid_dimensions", f"Board {board_id}. Increase the shelf size or turn off "
                               "its Gridfinity cutouts.", part_id=board_id)
        width = math.ceil(board["widthMm"] + allowance)
        height = math.ceil(board["heightMm"] + allowance)
        if not any(w <= stock["widthMm"] and h <= stock["depthMm"] for w, h in ((width, height), (height, width))):
            raise JobError("oversized_part", f"Board {board_id}. The back panel needs at least "
                           f"{width} × {height} mm stock (either orientation), including clearance and burn.",
                           part_id=f"{board_id}-back-panel")


def validate_dimensions(job):
    stock = job["stock"]
    if min(stock["widthMm"], stock["depthMm"]) - 2 * stock["edgeClearanceMm"] < 42:
        raise JobError("invalid_dimensions", "Edge clearance must leave at least 42 mm in both sheet dimensions.")
    ids = set()
    base_count, tray_count, cell_count = 0, 0, 0
    for base in job["bases"]:
        cols, rows = base["widthMm"] // PITCH, base["depthMm"] // PITCH
        if base.get("output", True):
            base_count += 1
            cell_count += cols * rows
        for item in (base, *base["trays"]):
            if item["id"] in ids:
                raise JobError("invalid_dimensions", f"Duplicate part ID {item['id']}.", part_id=item["id"])
            ids.add(item["id"])
        for tray in base["trays"]:
            if not tray.get("output", True):
                continue
            tray_count += 1
            cell_count += tray["widthCells"] * tray["depthCells"]
            if any(a > b for a, b in zip(sorted((tray["widthCells"], tray["depthCells"])), sorted((cols, rows)))):
                raise JobError("invalid_dimensions", f"Tray {tray['id']} is larger than its drawer grid.", part_id=tray["id"])
            layout = tray.get("dividerLayout")
            if tray.get("dividers") and layout:
                thickness = stock["thicknessMm"]
                section = thickness + max(0.75 * thickness, 4 * stock["burnMm"])
                if any(layout[axis] >= math.ceil((tray[size] * PITCH - 0.75 - thickness) / section)
                       for axis, size in (("columns", "widthCells"), ("rows", "depthCells"))):
                    raise JobError("invalid_dimensions", f"Reduce the divider columns or rows for tray {tray['id']}. "
                                   "The compartments are too narrow for this stock.", part_id=tray["id"])
    if not base_count and not tray_count:
        raise JobError("empty_job", "Turn on Output for at least one baseplate or tray.")
    if tray_count > 48 or cell_count > 1800:
        raise JobError("job_too_large", "A job supports up to 48 trays and 1,800 base and tray cells.", 413)
