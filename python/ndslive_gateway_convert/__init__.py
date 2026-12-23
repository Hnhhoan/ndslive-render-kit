"""Encoded NDS.Live tile -> what the lane gateway serves (geometry.glb, metadata.json, extras).

convert_tile.py, decode_tile.py and tile_extras.py are the gateway's converter, kept here as the one shared copy
(NDS.Live.CQELS gateway/app, hdmap-builder tile-server admin_api/gateway_convert, Tile Selector nds-converter).
preview.py is the one-call entry for previews. Change CONVERTER_REVISION whenever convert_tile.py changes what it
draws, so caches keyed on it are rebuilt (tile_extras.EXTRAS_REVISION does the same for extras).
"""

CONVERTER_REVISION = "crosswalk-shapes-v4"  # v2: a folded lane strip is resampled by arc length;
                                            # v3: vehicle-type / slow-road-user / occupancy rule conditions are read,
                                            #     other conditions are listed (conditions.unsupported), not fatal;
                                            # v4: a crosswalk that is not four-cornered gets no stripes, not fatal
GATEWAY_FILES = ("convert_tile.py", "decode_tile.py", "tile_extras.py")
