# SPDX-License-Identifier: GPL-3.0-or-later
import io

import ezdxf
from ezdxf.path import Path as DxfPath
from svgpathtools import CubicBezier, Line, parse_path

from .contract import JobError
from .fabricate import translate


def write_dxf(parts, sheet_height):
    document = ezdxf.new("R2010", units=4)
    document.layers.new("CUT", dxfattribs={"color": 7})
    document.layers.new("ETCH", dxfattribs={"color": 3})
    model = document.modelspace()
    for placement, data, operation in parts:
        def convert(point):
            result = translate(point, placement)
            return (result.real, sheet_height - result.imag, 0)

        attrs = {"layer": operation.upper()}
        for contour in parse_path(data).continuous_subpaths():
            path = DxfPath(convert(contour.start))
            for segment in contour:
                if isinstance(segment, Line):
                    path.line_to(convert(segment.end))
                elif isinstance(segment, CubicBezier):
                    path.curve4_to(convert(segment.end), convert(segment.control1), convert(segment.control2))
                else:
                    raise JobError("invalid_geometry", "The pinned engine returned an unsupported DXF curve.", 502)
            points = [(point.x, point.y) for point in path.flattening(distance=0.02, segments=4)]
            closed = contour.isclosed()
            if closed and points[0] == points[-1]:
                points.pop()
            model.add_lwpolyline(points, close=closed, dxfattribs=attrs)
    target = io.StringIO()
    document.write(target)
    return target.getvalue().encode("ascii")
