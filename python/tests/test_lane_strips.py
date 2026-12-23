"""convert_tile._strip_boundaries (CONVERTER_REVISION unfolded-strips-v2): a folded lane strip is resampled."""
import ast
import math
import types
import unittest
from pathlib import Path

# the three pure helpers of convert_tile, without the NDS.Live SDK its module imports
_SOURCE = Path(__file__).resolve().parents[1] / "ndslive_gateway_convert" / "convert_tile.py"
_TREE = ast.parse(_SOURCE.read_text(encoding="utf-8"))
convert_tile = types.SimpleNamespace()
_NS = {"math": math}
exec(compile(ast.Module(body=[n for n in _TREE.body if isinstance(n, ast.FunctionDef)
                              and n.name in ("_resample", "_strip_flips", "_strip_boundaries")], type_ignores=[]),
             str(_SOURCE), "exec"), _NS)
convert_tile._strip_flips, convert_tile._strip_boundaries = _NS["_strip_flips"], _NS["_strip_boundaries"]


def curve(radius, warp, n=40):
    return [(math.cos(t) * radius, math.sin(t) * radius) for t in ((i / (n - 1)) ** warp * math.pi / 2 for i in range(n))]


class LaneStrips(unittest.TestCase):
    def test_a_folded_strip_is_resampled(self):
        # the Tile Selector's lane 800 of tile -2006763825: both boundaries have 246 points, sampled differently,
        # and 24 of the strip's 490 triangles turned over (stripes through the see-through lane highlight)
        left, right = curve(0.0010, 1), curve(0.00097, 3)
        self.assertGreater(convert_tile._strip_flips(left, right), 0)
        even_left, even_right = convert_tile._strip_boundaries(left, right)
        self.assertEqual(convert_tile._strip_flips(even_left, even_right), 0)

    def test_a_strip_that_does_not_fold_keeps_its_points(self):
        left = [(i * 1e-5, 0.0) for i in range(5)]
        right = [(i * 1e-5, -3e-5) for i in range(5)]
        self.assertEqual(convert_tile._strip_boundaries(left, right), (left, right))


if __name__ == "__main__":
    unittest.main()
