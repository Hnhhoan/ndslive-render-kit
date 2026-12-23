"""Drawn content of a tile ("extras"), decoded next to the lane converter.

Shared by the lane gateway (extras.json next to geometry.glb / metadata.json) and the Tile Manager 3D preview
(tile-server/admin_api/gateway_convert/tile_extras.py is a verbatim copy). The lane converter renders lane surfaces;
for tiles from the drawing tool (NDS.Live Tile Selector) the viewers also show everything else the tile carries, in the same local frame as the GLB (x east, y up, -z north):

* boundary lines with their real elements, piece by piece along the boundary as the tile's element ranges define
  them (solid / dashed / bus / kerb / end of road / virtual, raw marking type, colour, dashes)
* every road surface polygon (carriageway, parking, bus stop, crosswalk, …) and surface line (stop / waiting line)
* lane rules: speed limits (range sets) and position attributes such as traffic lights, placed on the lanes
* localization.layer.LandmarkLayer: poles (vertical lines with height), kerbs / guardrails / fences, polygons

Nothing here changes the GLB or the converter metadata; ``enrich`` only adds ``metadata["extras"]``.
"""

import math

from ndslive.math import Wgs84

from .decode_tile import decode_layers

EARTH_RADIUS_M = 6_371_000.0   # same as the gateway converter
EXTRAS_REVISION = "drawn-content-v3"   # v2: boundary pieces per element range, raw markingType;
                                       # v3: a lone piece over part of a boundary is cut to its range;
                                       #     range rules name the lanes of a lane mask (laneIndices)


def _wgs(point):
    result = Wgs84.from_nds_coordinates(point.longitude, point.latitude)
    return result.x, result.y


# NDS.Live MarkingBoundaryType → display kind (the raw type is kept in "markingType" next to it)
_MARKING_KIND = {"SOLID_LINE": "solid", "DASHED_LINE": "dashed", "DASHED_BLOCKS": "bus",
                 "SHADED_AREA_BORDER": "solid", "CROSSING_ALERT": "dashed"}


def _element_style(element):
    """(priority, style, name) of one boundary element: markings over dividers over logical elements."""
    kind = element.type.name
    details = element.details
    if kind == "MARKING":
        marking = details.marking_element
        dash = marking.dash_details
        return 0, {"kind": _MARKING_KIND.get(marking.type.name, "unknown"), "markingType": marking.type.name,
                   "color": marking.color.name, "widthCm": int(marking.width or 0),
                   "dashLengthCm": int(dash.dash_length) if dash is not None else 0,
                   "dashSpacingCm": int(dash.dash_spacing) if dash is not None else 0}, f"MARKING {marking.type.name}"
    if kind == "PHYSICAL_DIVIDER":
        name = details.physical_divider_element.type.name
        return 1, {"kind": "curb" if name == "CURB" else "barrier"}, f"PHYSICAL_DIVIDER {name}"
    if kind == "PHYSICAL_MARKING":
        return 1, {"kind": "curb"}, f"PHYSICAL_MARKING {details.physical_marking_element.type.name}"
    if kind == "LOGICAL":
        logical = details.logical_element.type.name
        return 2, {"kind": "virtual" if logical == "PURE_VIRTUAL" else "edge"}, f"LOGICAL {logical}"
    return 3, {"kind": "unknown"}, kind


def _boundary_pieces(definition, elements, length_cm):
    """Pieces of one boundary along its geometry, as the tile defines them with boundary element ranges.

    Every range (start / end in cm along the boundary geometry; no range = the whole boundary) is honoured: a
    boundary that is dashed and then solid before a junction gives two pieces. Where several elements overlap
    (e.g. END_OF_ROAD_SURFACE + CURB) the marking is drawn, then a divider, then the logical element; all names
    stay in "elements". Returns [(start_cm, end_cm, style)] with neighbouring identical styles merged.
    """
    items = []
    for item in definition.boundary_element_ranges:
        element = elements.get(item.boundary_element_id)
        if element is None:
            continue
        rng = item.range
        start = 0 if rng is None else max(0, min(length_cm, int(rng.start)))
        end = length_cm if rng is None else max(0, min(length_cm, int(rng.end)))
        if end < start:
            start, end = end, start
        if end - start <= 0 and length_cm > 0:
            continue
        items.append((start, end) + _element_style(element))
    if not items:
        return [(0, length_cm, {"kind": "virtual", "elements": []})]
    cuts = sorted({0, length_cm, *[i[0] for i in items], *[i[1] for i in items]})
    pieces = []
    for a, b in zip(cuts, cuts[1:]):
        if b <= a:
            continue
        cover = [i for i in items if i[0] <= a and i[1] >= b]
        if not cover:
            continue
        best = min(cover, key=lambda i: i[2])
        style = {"kind": "virtual", "color": "WHITE", "widthCm": 0, "dashLengthCm": 0, "dashSpacingCm": 0,
                 "markingType": None, **best[3], "elements": [i[4] for i in cover]}
        if pieces and pieces[-1][2] == style and pieces[-1][1] == a:
            pieces[-1] = (pieces[-1][0], b, style)
        else:
            pieces.append((a, b, style))
    return pieces


def _cut(points, start_m, end_m):
    """Sub-polyline of points between two distances along it (metres)."""
    out = []
    walked = 0.0
    for a, b in zip(points, points[1:]):
        seg = math.dist(a, b)
        if seg <= 0:
            continue
        lo, hi = walked, walked + seg
        if hi >= start_m and lo <= end_m:
            for d in (max(start_m, lo), min(end_m, hi)):
                t = (d - lo) / seg
                p = [a[i] + (b[i] - a[i]) * t for i in range(3)]
                if not out or math.dist(out[-1], p) > 1e-6:
                    out.append(p)
        walked = hi
    return out


def _boundaries(lane_layer, geometry, local):
    elements = {e.id: e for e in lane_layer.boundary_definitions.boundary_element_list}
    geo = geometry.boundary_geometry_layer
    lines = {ident.id: line for ident, line in zip(geo.identifier, geo.buffers.lines3d)}
    out = []
    for definition in lane_layer.boundary_list:
        line = lines.get(definition.geometry_reference.id)
        if line is None:
            continue
        points = [local(_wgs(p)) for p in line.positions]
        length_m = sum(math.dist(a, b) for a, b in zip(points, points[1:]))
        length_cm = max(1, round(length_m * 100))
        pieces = _boundary_pieces(definition, elements, length_cm)
        for index, (start, end, style) in enumerate(pieces):
            # the whole line only for a piece that covers it; a lone piece over part of it is cut like the others
            piece = points if (start, end) == (0, length_cm) else _cut(points, start / 100, end / 100)
            if len(piece) < 2:
                continue
            out.append({"boundaryId": definition.id.id, "piece": index, "rangeCm": [start, end], **style,
                        "pointsLocal": [list(p) for p in piece]})
    return out


def _surfaces(layer, local):
    polygons, lines = [], []
    poly = layer.road_surface_polygon_layer
    if poly is not None and poly.num_elements:
        buffers = poly.buffers.meshes3d if poly.type.name == "MESH_3D" else poly.buffers.polygons3d
        positions = [local(_wgs(p)) for p in buffers.positions]
        indices = [entry.index for entry in buffers.index_buffer.indices]
        meshes = buffers.polymeshes
        for index, (identifier, kind, mesh) in enumerate(zip(poly.identifier or [None] * len(meshes), poly.types, meshes)):
            tri = indices[mesh.start_index:mesh.start_index + mesh.num_positions]
            used = list(dict.fromkeys(tri))
            remap = {v: i for i, v in enumerate(used)}
            marking = kind.marking_details
            polygons.append({"surfaceId": identifier.id if identifier is not None else index,
                             "logicalType": kind.logical_type.name, "physicalType": kind.physical_type.name,
                             "markingType": marking.marking_type.name if marking is not None else None,
                             "positionsLocal": [positions[v] for v in used], "indices": [remap[v] for v in tri]})
    lines_layer = layer.road_surface_lines_layer
    if lines_layer is not None and lines_layer.num_elements:
        for index, (identifier, kind, line) in enumerate(zip(lines_layer.identifier or [None] * lines_layer.num_elements,
                                                             lines_layer.types, lines_layer.buffers.lines3d)):
            marking = kind.marking_details
            lines.append({"surfaceId": identifier.id if identifier is not None else index,
                          "logicalType": kind.logical_type.name,
                          "markingType": marking.marking_type.name if marking is not None else None,
                          "color": marking.marking_color.name if marking is not None else "WHITE",
                          "widthCm": int(marking.marking_width or 0) if marking is not None else 0,
                          "pointsLocal": [local(_wgs(p)) for p in line.positions]})
    return polygons, lines


def _attribute_value(attribute):
    value = attribute.attribute_value
    for name in ("speed_limit_kmh", "minimum_speed_kmh", "advisory_speed_limit_kmh", "speed_limit_mph",
                 "traffic_enforcement_camera", "right_of_way_type", "warning_sign", "movable_warning_sign"):
        try:
            item = getattr(value, name)
        except Exception:  # noqa: BLE001 - zserio choice: only the selected branch is readable
            continue
        if item is None:
            continue
        return getattr(item, "name", int(item) if isinstance(item, (int, float)) else str(item))
    return None


def _rules(layer):
    ranges, positions = [], []
    if layer.lane_range_attribute_sets is not None:
        for item in layer.lane_range_attribute_sets.sets:
            for reference, validity in zip(item.references, item.validities):
                complete = bool(validity.complete_group)
                # a lane mask: the indices (in the group's lane order) of the lanes the rule is on
                lanes = None if complete else [index for index, lane in enumerate(validity.lanes or [])
                                               if lane.type.name != "NONE"]
                for attribute in item.attribute_set.attributes:
                    ranges.append({"laneGroupId": reference.id, "type": attribute.attribute_type_code.name,
                                   "value": _attribute_value(attribute), "completeGroup": complete,
                                   "laneIndices": lanes})
    if layer.lane_position_attribute_sets is not None:
        for item in layer.lane_position_attribute_sets.sets:
            for reference, validity in zip(item.references, item.validities):
                lanes = []
                for lane_index, lane in enumerate(validity.lanes):
                    if lane.type.name == "NONE" or not lane.positions:
                        continue
                    choice = lane.positions[0]
                    try:
                        at = choice.length_position
                        lanes.append({"laneIndex": lane_index, "fraction": at.position.position / max(at.length, 1)})
                    except Exception:  # noqa: BLE001 - other position kinds: lane end as fallback
                        lanes.append({"laneIndex": lane_index, "fraction": 1.0})
                for attribute in item.attribute_set.attributes:
                    positions.append({"laneGroupId": reference.id, "type": attribute.attribute_type_code.name,
                                      "value": _attribute_value(attribute), "lanes": lanes})
    return ranges, positions


def _landmarks(layer, local):
    poles, lines, polygons = [], [], []
    line_layer = layer.line_geometry_layer
    if line_layer is not None:
        for kind, line in zip(line_layer.types, line_layer.buffers.lines3d):
            points = list(line.positions)
            name = kind.type.name
            if len(points) == 2 and points[0].longitude == points[1].longitude and points[0].latitude == points[1].latitude:
                base = local(_wgs(points[0]))
                poles.append({"type": name, "positionLocal": base,
                              "heightM": abs(points[1].elevation - points[0].elevation) / 100 or 3.0,
                              "diameterM": (kind.diameter / 100) if kind.diameter else None})
            else:
                lines.append({"type": name, "pointsLocal": [local(_wgs(p)) for p in points]})
    poly_layer = layer.polygon_geometry_layer
    if poly_layer is not None:
        buffers = poly_layer.buffers.polygons3d
        positions = [local(_wgs(p)) for p in buffers.positions]
        indices = [entry.index for entry in buffers.index_buffer.indices]
        for kind, mesh in zip(poly_layer.types, buffers.polymeshes):
            tri = indices[mesh.start_index:mesh.start_index + mesh.num_positions]
            used = list(dict.fromkeys(tri))
            remap = {v: i for i, v in enumerate(used)}
            polygons.append({"type": kind.type.name, "positionsLocal": [positions[v] for v in used],
                             "indices": [remap[v] for v in tri]})
    return poles, lines, polygons


def _at_fraction(points, fraction):
    if len(points) < 2:
        return points[0] if points else None
    lengths = [math.dist(a, b) for a, b in zip(points, points[1:])]
    target = sum(lengths) * min(max(fraction, 0.0), 1.0)
    for (a, b), length in zip(zip(points, points[1:]), lengths):
        if target <= length and length > 0:
            t = target / length
            return [a[i] + (b[i] - a[i]) * t for i in range(3)]
        target -= length
    return list(points[-1])


def enrich(tile_bytes, version_info, service_definition, metadata):
    """Add metadata['extras'] for a rendered tile (never raises: problems end up in extras['problems'])."""
    extras = {"revision": EXTRAS_REVISION, "problems": []}
    origin = (metadata.get("coordinateSystem") or {}).get("originWgs84")
    if not origin:
        return metadata
    lon0, lat0 = origin["longitude"], origin["latitude"]

    def local(point):
        east = math.radians(point[0] - lon0) * EARTH_RADIUS_M * math.cos(math.radians(lat0))
        north = math.radians(point[1] - lat0) * EARTH_RADIUS_M
        return (east, 0.0, -north)

    try:
        decoded = decode_layers(tile_bytes, version_info, {"serviceDefinition": service_definition})
    except Exception as exc:  # noqa: BLE001
        extras["problems"].append(f"decode: {exc}")
        metadata["extras"] = extras
        return metadata
    by = decoded.by_target
    lane_layers, geometry_layers = by("lane.layer.LaneLayer"), by("lane.layer.LaneGeometryLayer")
    steps = (
        ("boundaries", lambda: _boundaries(lane_layers[0].value, geometry_layers[0].value, local)
         if lane_layers and geometry_layers else []),
        ("surfaces", lambda: _surfaces(by("lane.layer.RoadSurfaceLayer")[0].value, local)
         if by("lane.layer.RoadSurfaceLayer") else ([], [])),
        ("rules", lambda: _rules(by("rules.layer.LaneRulesLayer")[0].value) if by("rules.layer.LaneRulesLayer") else ([], [])),
        ("landmarks", lambda: _landmarks(by("localization.layer.LandmarkLayer")[0].value, local)
         if by("localization.layer.LandmarkLayer") else ([], [], [])),
    )
    for name, step in steps:
        try:
            value = step()
        except Exception as exc:  # noqa: BLE001 - one unreadable layer must not hide the others
            extras["problems"].append(f"{name}: {exc}")
            continue
        if name == "boundaries":
            extras["boundaries"] = value
        elif name == "surfaces":
            extras["surfacePolygons"], extras["surfaceLines"] = value
        elif name == "rules":
            extras["rangeRules"], extras["positionRules"] = value
        else:
            extras["poles"], extras["landmarkLines"], extras["landmarkPolygons"] = value
    # place position rules (traffic lights, …) on their lanes
    lanes_by_group = {}
    for group in metadata.get("laneGroups", []):
        lanes_by_group[group["laneGroupId"]] = group.get("laneIds", [])
    lane_records = {lane["laneId"]: lane for lane in metadata.get("lanes", [])}
    for rule in extras.get("positionRules", []):
        rule["pointsLocal"] = []
        ids = lanes_by_group.get(rule["laneGroupId"], [])
        for item in rule["lanes"]:
            if item["laneIndex"] < len(ids) and ids[item["laneIndex"]] in lane_records:
                point = _at_fraction(lane_records[ids[item["laneIndex"]]]["centerlineLocal"], item["fraction"])
                if point is not None:
                    rule["pointsLocal"].append(point)
    extras["counts"] = {key: len(extras.get(key, [])) for key in
                        ("boundaries", "surfacePolygons", "surfaceLines", "rangeRules", "positionRules", "poles",
                         "landmarkLines", "landmarkPolygons")}
    metadata["extras"] = extras
    return metadata
