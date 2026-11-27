# SPDX-License-Identifier: GPL-3.0-or-later
import io
import json
from pathlib import Path
import time
import xml.etree.ElementTree as ET
from zipfile import ZipFile

import ezdxf
import pytest
import yaml
from svgpathtools import parse_path

from plyengine.contract import JobError, read_job
from plyengine.fabricate import BOXES_REVISION, SVG, export, generate, is_etch

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures/mixed-drawers.yaml"


@pytest.fixture(scope="module")
def mixed_job():
    return FIXTURE.read_bytes()


def test_centered_base_of_four_real_panels_and_tray_feet(mixed_job, tmp_path):
    _, groups = generate(read_job(mixed_job), tmp_path, time.monotonic() + 20)
    base_a = [paths for _, (owner, paths) in groups.items() if owner["baseId"] == "drawer-a" and "trayId" not in owner]
    base_b = [paths for _, (owner, paths) in groups.items() if owner["baseId"] == "drawer-b" and "trayId" not in owner]
    assert len(base_a) == 4
    assert len(base_b) == 1

    def holes(paths):
        outlines = [part.bbox() for path in paths for part in parse_path(path.get("d")).continuous_subpaths()]
        return sorted({((left + right) / 2, (top + bottom) / 2)
                       for left, right, top, bottom in outlines if 37 < right - left < 39 and 37 < bottom - top < 39})

    for paths in base_a:
        centers = holes(paths)
        assert len(centers) == 12
        x = sorted({round(p[0], 3) for p in centers})
        y = sorted({round(p[1], 3) for p in centers})
        assert [round(b - a, 3) for a, b in zip(x, x[1:])] == [42, 42, 42]
        assert [round(b - a, 3) for a, b in zip(y, y[1:])] == [42, 42]
        # Each part includes 4 × 3 whole cells and a 0.5 mm outer border.
        nominal = sorted([(len(x) - 1) * 42 + 42.5, (len(y) - 1) * 42 + 42.5])
        assert nominal == [126.5, 168.5]
        outlines = [part.bbox() for path in paths for part in parse_path(path.get("d")).continuous_subpaths()]
        extents = max(outlines, key=lambda box: (box[1] - box[0]) * (box[3] - box[2]))
        exterior_clearances = [x[0] - extents[0], extents[1] - x[-1], y[0] - extents[2], extents[3] - y[-1]]
        assert sum(abs(value - 21.6) < 0.05 for value in exterior_clearances) >= 2
    assert len(holes(base_b[0])) == 12
    base = read_job(mixed_job)["bases"][0]
    assert 2 * 168.5 == base["widthMm"] and 2 * 126.5 == base["depthMm"]

    tray_c = [paths for owner, paths in groups.values() if owner.get("trayId") == "tray-c"]
    assert len(tray_c) == 7  # Four walls, one floor, and two feet.
    assert any(is_etch(path) for paths in tray_c for path in paths)


def test_full_scale_mixed_export_is_traceable_deterministic_and_preserves_layers(mixed_job):
    exported = export(mixed_job)
    assert exported == export(mixed_job)
    with ZipFile(io.BytesIO(exported)) as archive:
        manifest = json.loads(archive.read('manifest.json'))
        assert manifest['boxesRevision'] == BOXES_REVISION
        assert len(manifest['sheets']) > 1
        assert {part['baseId'] for sheet in manifest['sheets'] for part in sheet['parts']} == {'drawer-a', 'drawer-b'}
        part_ids = set()
        all_operations = set()
        for sheet in manifest['sheets']:
            root = ET.fromstring(archive.read(sheet['file']))
            assert root.get('viewBox') == '0 0 300 200'
            assert root.get('width') == '300mm' and root.get('height') == '200mm'
            groups = {group.get('id'): group for group in root.findall(f'{{{SVG}}}g')}
            assert set(groups) == {part['id'] for part in sheet['parts']}
            for part in sheet['parts']:
                assert part['id'] not in part_ids
                part_ids.add(part['id'])
                assert 3 <= part['xMm'] <= 297 - part['widthMm'] + 1e-5
                assert 3 <= part['yMm'] <= 197 - part['depthMm'] + 1e-5
                all_operations.update(path.get('data-operation') for path in groups[part['id']])
            for i, a in enumerate(sheet['parts']):
                for b in sheet['parts'][i + 1:]:
                    assert any(first[start] + first[size] + 2 <= second[start] + 1e-5
                               for first, second in [(a, b), (b, a)]
                               for start, size in [('xMm', 'widthMm'), ('yMm', 'depthMm')])
        assert {'cut', 'etch'} == all_operations
        assert len(part_ids) == 30


def test_oversized_part_is_identified_and_unsafe_yaml_is_rejected(mixed_job):
    oversized = read_job(mixed_job)
    oversized["stock"].update(widthMm=100, depthMm=100)
    with pytest.raises(JobError) as error:
        export(yaml.safe_dump(oversized).encode())
    assert error.value.code == "oversized_part" and error.value.part_id.startswith("tray-a")
    for invalid in [b"version: 1\nversion: 1", b"version: !!int 1", b"a: &c [1]\nb: *c", b"%YAML 1.1\n---\nversion: 1"]:
        with pytest.raises(JobError) as error:
            read_job(invalid)
        assert error.value.code == "invalid_yaml"


def test_paid_dxf_uses_millimetres_and_separate_cut_and_etch_layers(mixed_job):
    with ZipFile(io.BytesIO(export(mixed_job, "dxf"))) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        layers = set()
        for sheet in manifest["sheets"]:
            dxf = ezdxf.read(io.StringIO(archive.read(sheet["file"]).decode("ascii")))
            assert dxf.units == 4
            entities = list(dxf.modelspace())
            assert all(entity.dxftype() == "LWPOLYLINE" for entity in entities)
            assert any(entity.closed for entity in entities)
            layers.update(entity.dxf.layer for entity in entities)
        assert manifest["format"] == "dxf"
        assert layers == {"CUT", "ETCH"}
