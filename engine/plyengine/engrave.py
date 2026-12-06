# SPDX-License-Identifier: GPL-3.0-or-later
from functools import lru_cache
from pathlib import Path
from textwrap import wrap
from unicodedata import normalize

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.qu2cuPen import Qu2CuPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont


@lru_cache(maxsize=1)
def engraving_font():
    font = TTFont(Path(__file__).with_name("fonts") / "DejaVuSansMono.ttf")
    return font, font.getGlyphSet(), font.getBestCmap()


def board_name_path(name, bounds, thickness, *, side_inset=None):
    name = normalize("NFC", name.strip())
    if not name:
        return ""
    font, glyphs, characters = engraving_font()
    for character in name:
        if ord(character) not in characters:
            raise ValueError(f"The engraving font does not support {character!r}.")

    left, top, right, bottom = bounds
    inset = thickness + 6
    width = right - left - 2 * (inset if side_inset is None else side_inset)
    scale = 7.5 / font["head"].unitsPerEm
    advance = glyphs[characters[ord("M")]].width * scale
    lines = wrap(name, width=max(1, int(width / advance)), break_on_hyphens=False)
    line_top = top + inset
    paths = []
    for line in lines:
        geometry = DecomposingRecordingPen(glyphs)
        cursor = 0
        for character in line:
            glyph = glyphs[characters[ord(character)]]
            glyph.draw(TransformPen(geometry, (1, 0, 0, 1, cursor, 0)))
            cursor += glyph.width

        box = BoundsPen(glyphs)
        geometry.replay(box)
        if box.bounds is None:
            continue
        x_min, y_min, x_max, y_max = box.bounds
        line_scale = min(scale, width / max(1, x_max - x_min))
        ink_height = (y_max - y_min) * line_scale
        if line_top + ink_height > bottom - inset:
            raise ValueError("The board name is too large for its back panel.")
        center = (left + right) / 2 - (x_min + x_max) / 2 * line_scale
        svg = SVGPathPen(glyphs, ntos=lambda value: f"{value:.4f}")
        transform = (line_scale, 0, 0, -line_scale, center, line_top + y_max * line_scale)
        # DXF exports use the same outlines and support cubic Béziers.
        geometry.replay(Qu2CuPen(TransformPen(svg, transform), max_err=1, all_cubic=True))
        paths.append(svg.getCommands())
        line_top += ink_height + 3
    return " ".join(paths)
