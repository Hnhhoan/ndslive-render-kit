"""preview.py helpers that need no NDS.Live SDK: service definition and version info from a YAML profile."""
import hashlib
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ndslive_gateway_convert import CONVERTER_REVISION  # noqa: E402
from ndslive_gateway_convert.preview import artifact_version, service_definition, version_info  # noqa: E402

PROFILE = {"tileId": 545329498, "level": 13, "smartVersion": "2026.09",
           "client": {"converter": "tile-selector-drawing-v1"},
           "layers": [{"dataLayerId": 0, "name": "Lane", "descriptor": {"name": "lane", "version": "2026.09",
                                                                         "target": "lane.layer.LaneLayer"}},
                      {"dataLayerId": 1, "name": "Lane geometry", "descriptor": {"name": "lane", "version": "2026.09",
                                                                                  "target": "lane.layer.LaneGeometryLayer"}}]}


class Preview(unittest.TestCase):
    def test_service_definition_lists_the_profile_layers(self):
        layers = service_definition(PROFILE)["layerDefinitions"]
        self.assertEqual([(d["dataLayerId"], d["layerDescriptor"]["target"]) for d in layers],
                         [(0, "lane.layer.LaneLayer"), (1, "lane.layer.LaneGeometryLayer")])
        self.assertTrue(all(d["lifetime"] == "STATIC" for d in layers))

    def test_version_info_is_keyed_on_the_tile_and_the_converter_revision(self):
        tile = b"tile bytes"
        info = version_info(PROFILE, tile)
        self.assertEqual(info["sourceBundleVersion"], hashlib.sha256(tile).hexdigest())
        self.assertEqual(info["bundleVersion"], artifact_version(info["sourceBundleVersion"]))
        self.assertEqual(info["bundleVersion"], hashlib.sha256(
            f"{info['sourceBundleVersion']}:{CONVERTER_REVISION}".encode()).hexdigest())
        self.assertEqual((info["tileId"], info["level"], info["byteLength"]), (545329498, 13, len(tile)))
        self.assertEqual(version_info(PROFILE, tile, "v7")["sourceBundleVersion"], "v7")


if __name__ == "__main__":
    unittest.main()
