"""Decode NDS.Live lane tile into a renderable GLB and compact JSON metadata."""

import json
import math
import struct

from ndslive.math import PackedTileId, Wgs84
from ndslive.schema.lane.v2026_09.lanegroups.lane_group_type import LaneGroupType
from ndslive.schema.core.v2026_09.conditions.condition_type_code import ConditionTypeCode
from ndslive.schema.core.v2026_09.vehicle.big_vehicle_types import BigVehicleTypes
from ndslive.schema.rules.v2026_09.attributes.rules_lane_range_attribute_type import RulesLaneRangeAttributeType
from ndslive.schema.adas.v2025_09.attributes.adas_lane_attribute_type import AdasLaneAttributeType
from ndslive.schema.characteristics.v2026_09.attributes.characs_lane_range_attribute_type import (
    CharacsLaneRangeAttributeType)

from .decode_tile import decode_layers

EARTH_RADIUS_M = 6_371_000.0
WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


def _rule_conditions(attribute):
    result = {}
    if attribute.conditions is None:
        return result
    for condition in attribute.conditions.condition_list:
        code, value = condition.condition_type_code, condition.condition_value
        if code == ConditionTypeCode.WEATHER:
            result["weather"] = value.weather.weather.name
        elif code == ConditionTypeCode.BIG_VEHICLES:
            flags = value.big_vehicles.big_vehicles
            result["vehicleTypes"] = [name for name in ("LIGHT_TRUCK", "NORMAL_TRUCK", "TANK_TRUCK")
                                      if (flags & getattr(BigVehicleTypes.Values, name)) ==
                                      getattr(BigVehicleTypes.Values, name)]
        elif code == ConditionTypeCode.DAYS_OF_WEEK:
            result["days"] = [day.upper() for day in WEEKDAYS if getattr(value.days_of_week, f"is_{day}")]
        elif code == ConditionTypeCode.TIME_RANGE_OF_DAY:
            period = value.time_range_of_day
            result["localTime"] = {
                "start": f"{period.start_time.hours:02d}:{period.start_time.minutes:02d}",
                "end": f"{period.end_time.hours:02d}:{period.end_time.minutes:02d}",
            }
        elif code == ConditionTypeCode.FREQUENTLY_USED_VEHICLE_TYPES:
            # the Tile Selector writes vehicle-type conditions this way (bus, taxi, bicycle ...)
            result["vehicleTypes"] = _bitmask_names(value.frequently_used_vehicles.vehicle_types)
        elif code == ConditionTypeCode.SLOW_ROAD_USERS:
            result["slowRoadUsers"] = _bitmask_names(value.slow_road_users.slow_road_users)
        elif code == ConditionTypeCode.OCCUPANCY:
            result["occupancy"] = int(value.occupancy.occupancy_count)
        else:
            # one condition the viewers do not show must not stop the whole tile from rendering
            result.setdefault("unsupported", []).append(code.name)
    return result


def _rule_lanes(validity, lane_count, group_id):
    """Lane indices a rule-set validity applies to: the complete group or the lanes of a lane mask."""
    if validity.complete_group:
        return list(range(lane_count))
    if validity.num_lanes != lane_count:
        raise ValueError(f"Lane rule lane mask does not match group {group_id}")
    return [index for index, lane_range in enumerate(validity.lanes) if lane_range.type.name != "NONE"]


def _lane_rules(layer, lane_counts):
    """Lane rules per (lane group ID, lane index).

    A rule set may reference several lane groups, each with its own validity: the complete group or a
    lane mask (the Tile Selector writes one attribute per lane, laneIds [lane], completeGroup false).
    A rule that covers only part of a lane's length is listed for the whole lane (render metadata).
    """
    result = {}
    for item in layer.lane_range_attribute_sets.sets:
        entries = []
        for attr in item.attribute_set.attributes:
            if attr.attribute_type_code == RulesLaneRangeAttributeType.SPEED_LIMIT_METRIC:
                entry = {"type": "speedLimit", "speedLimitKmh": int(attr.attribute_value.speed_limit_kmh)}
            elif attr.attribute_type_code == RulesLaneRangeAttributeType.PROHIBITED_PASSAGE:
                entry = {"type": "prohibitedPassage"}
            else:
                # other rules the Tile Selector writes (minimum / advisory speeds, overtaking and parking bans ...):
                # listed by name; the viewers show what they know, the tile still renders
                entry = {"type": "other", "attribute": attr.attribute_type_code.name}
            entry["conditions"] = _rule_conditions(attr)
            entries.append(entry)
        for reference, validity in zip(item.references, item.validities):
            group_id = reference.id
            if group_id not in lane_counts:
                raise ValueError(f"Lane rule references unknown lane group {group_id}")
            for index in _rule_lanes(validity, lane_counts[group_id], group_id):
                result.setdefault((group_id, index), []).extend(dict(entry) for entry in entries)
    return result


def _comfortable_speeds(layer):
    if layer.adas_lane_attribute_sets is None:
        raise ValueError("Gateway supports ADAS lane attribute sets on feature geometry")
    result = {}
    for item in layer.adas_lane_attribute_sets.sets:
        if len(item.references) != 1 or len(item.validities) != 1 or not item.validities[0].complete_group:
            raise ValueError("Gateway supports one complete lane group per ADAS set")
        group_id = item.references[0].id
        if group_id in result:
            raise ValueError(f"Duplicate ADAS lane group {group_id}")
        curves = [attribute for attribute in item.attribute_set.attributes
                  if attribute.attribute_type_code == AdasLaneAttributeType.COMFORTABLE_SPEED_CURVE]
        if len(curves) != 1 or len(item.attribute_set.attributes) != 1:
            raise ValueError(f"Unsupported ADAS attributes for lane group {group_id}")
        points = curves[0].attribute_value.comfortable_speed_curve.speed_points
        if not points:
            raise ValueError(f"Empty comfortable speed curve for lane group {group_id}")
        result[group_id] = {
            "source": "adas.layer.AdasLaneLayer", "scope": "laneGroup",
            "laneGroupId": group_id,
            "speedPoints": [{"positionMeters": point.position / 100,
                             "speedKmh": int(point.comfortable_speed)} for point in points],
        }
    return result


def _road_location_record(assignment, direction):
    location = assignment.location_id
    raw = bytes(location.value)
    record = {
        # Decimal string: INTEGER_64 IDs exceed JavaScript's safe integer range.
        "id": str(int.from_bytes(raw[:8], "big")) if not any(raw[8:]) else None,
        "idHex": raw.hex(),
        "branchId": int(location.branch_id),
        "sameDirectionAsSource": bool(assignment.same_direction_as_source),
        "completeLocation": bool(assignment.complete_location),
        "validityDirection": direction,
    }
    if not assignment.complete_location:
        record["startOnLocationCm"] = int(assignment.start_on_location)
        record["endOnLocationCm"] = int(assignment.end_on_location)
    return record


def _bitmask_names(bitmask):
    """Names of the bits set in a zserio bitmask (str() gives e.g. '96[BICYCLE_LANE | BUS_LANE]')."""
    text = str(bitmask)
    inner = text[text.find("[") + 1:text.rfind("]")] if "[" in text else text
    return [name.strip() for name in inner.split("|") if name.strip()]


def _lane_types(layer, lane_counts):
    """Map (laneGroupId, laneIndex) to the LANE_TYPE of a lane characteristics layer.

    Value: {"functionalLaneType": "NORMAL_LANE", "accessLaneTypes": ["BICYCLE_LANE", ...], "roadForm": "ANY"}.
    Lanes without the attribute are normal lanes (no record). Supports complete lane ranges, either the whole
    lane group or individual lanes selected by the lane mask; partial (LENGTH) ranges are not mapped.
    """
    result = {}
    if layer.characs_lane_range_sets is None:
        return result
    for item in layer.characs_lane_range_sets.sets:
        values = [attribute.attribute_value.lane_type for attribute in item.attribute_set.attributes
                  if attribute.attribute_type_code == CharacsLaneRangeAttributeType.LANE_TYPE]
        if not values:
            continue
        value = values[0]
        record = {"functionalLaneType": value.functional_lane_type.name,
                  "accessLaneTypes": _bitmask_names(value.access_lane_type),
                  "roadForm": value.road_type.form.name}
        for ref, validity in zip(item.references, item.validities):
            group_id = ref.id
            if group_id not in lane_counts:
                continue
            if validity.complete_group:
                if validity.complete_group_range.range.type.name != "COMPLETE":
                    continue
                indices = range(lane_counts[group_id])
            else:
                indices = [index for index, lane_range in enumerate(validity.lanes or [])
                           if lane_range.type.name == "COMPLETE"]
            for index in indices:
                result[(group_id, index)] = record
    return result


def _road_locations(layer, lane_counts):
    """Map (laneGroupId, laneIndex) to the ROAD_LOCATION_ID of a lane characteristics layer.

    Supports attribute sets whose validity covers complete lanes, either the
    whole lane group or individual lanes selected by the lane mask.
    """
    if layer.characs_lane_range_sets is None:
        raise ValueError("Gateway supports lane characteristics as lane-range attribute sets")
    result = {}
    for item in layer.characs_lane_range_sets.sets:
        assignments = [attribute.attribute_value.road_location_id
                       for attribute in item.attribute_set.attributes
                       if attribute.attribute_type_code == CharacsLaneRangeAttributeType.ROAD_LOCATION_ID]
        if not assignments:
            continue
        if len(assignments) != 1:
            raise ValueError("Expected one ROAD_LOCATION_ID per attribute set")
        for ref, validity in zip(item.references, item.validities):
            group_id = ref.id
            if group_id not in lane_counts:
                raise ValueError(f"ROAD_LOCATION_ID references unknown lane group {group_id}")
            if validity.complete_group:
                if validity.complete_group_range.range.type.name != "COMPLETE":
                    raise ValueError("Only complete lane ranges are supported for ROAD_LOCATION_ID")
                selected = [(index, "IN_BOTH_DIRECTIONS") for index in range(lane_counts[group_id])]
            else:
                if validity.num_lanes != lane_counts[group_id]:
                    raise ValueError(f"ROAD_LOCATION_ID lane mask does not match group {group_id}")
                selected = []
                for index, (lane_range, direction) in enumerate(zip(validity.lanes, validity.directions)):
                    if lane_range.type.name == "NONE":
                        continue
                    if lane_range.type.name != "COMPLETE":
                        raise ValueError("Only complete lane ranges are supported for ROAD_LOCATION_ID")
                    selected.append((index, direction.name))
            for index, direction in selected:
                key = (group_id, index)
                if key in result:
                    raise ValueError(f"Lane {key} has more than one road location ID")
                result[key] = _road_location_record(assignments[0], direction)
    return result


def _wgs(point):
    result = Wgs84.from_nds_coordinates(point.longitude, point.latitude)
    return result.x, result.y


def _lonlat_line(line):
    return [_wgs(p) for p in line.positions]


def _crosswalks(layer, local):
    polygon = layer.road_surface_polygon_layer
    buffers = polygon.buffers.meshes3d
    if (polygon.type.name != "MESH_3D" or
            polygon.num_elements != len(polygon.identifier) or
            polygon.num_elements != len(polygon.types) or
            polygon.num_elements != len(buffers.polymeshes)):
        raise ValueError("Unsupported road surface polygon geometry")
    result = []
    for identifier, kind, mesh in zip(polygon.identifier, polygon.types, buffers.polymeshes):
        if kind.logical_type.name != "CROSSWALK":
            continue
        indices = [entry.index for entry in buffers.index_buffer.indices[
            mesh.start_index:mesh.start_index + mesh.num_positions]]
        corners = list(dict.fromkeys(indices))
        if len(corners) != 4 or len(indices) != 6 or max(corners) >= len(buffers.positions):
            # stripes need a four-corner crosswalk; another shape (e.g. a crosswalk the Tile Selector clipped at a
            # tile border) keeps its road surface but gets no stripes, instead of failing the whole tile
            continue
        result.append({"surfaceId": identifier.id,
                       "polygonLocal": [local(_wgs(buffers.positions[index]))
                                        for index in corners],
                       "provenance": "inferred from source crosswalk centerline and width"})
    return result


def _element_names(definition, elements):
    """Names of the boundary elements of one boundary as the tile defines them, e.g. ['MARKING DASHED_LINE']."""
    names = []
    for item in definition.boundary_element_ranges:
        element = elements.get(item.boundary_element_id)
        if element is None:
            continue
        kind = element.type.name
        details = element.details
        if kind == "MARKING":
            names.append(f"MARKING {details.marking_element.type.name}")
        elif kind == "PHYSICAL_DIVIDER":
            names.append(f"PHYSICAL_DIVIDER {details.physical_divider_element.type.name}")
        elif kind == "PHYSICAL_MARKING":
            names.append(f"PHYSICAL_MARKING {details.physical_marking_element.type.name}")
        elif kind == "LOGICAL":
            names.append(f"LOGICAL {details.logical_element.type.name}")
        else:
            names.append(kind)
    return names


def _boundary_id(sets):
    if len(sets) != 1 or len(sets[0].boundaries_with_start_position) != 1:
        raise ValueError("This demo supports one continuous boundary per lane side")
    ref = sets[0].boundaries_with_start_position[0].reference.value
    if ref == 0:
        raise ValueError("Invalid boundary reference")
    return abs(ref), ref < 0


def _align4(data, fill=b"\x00"):
    return data + fill * ((-len(data)) % 4)


def _make_glb(meshes):
    binary = bytearray()
    views, accessors, mesh_docs, nodes = [], [], [], []
    materials = [
        {"name": "Road lanes", "pbrMetallicRoughness": {"baseColorFactor": [0.43, 0.55, 0.66, 1],
            "metallicFactor": 0, "roughnessFactor": 1}, "doubleSided": True,
            "extensions": {"KHR_materials_unlit": {}}},
        {"name": "Inferred junction lanes", "pbrMetallicRoughness": {"baseColorFactor": [0.12, 0.75, 0.72, 1],
            "metallicFactor": 0, "roughnessFactor": 1}, "doubleSided": True,
            "extensions": {"KHR_materials_unlit": {}}},
    ]
    for mesh in meshes:
        vertices = mesh["vertices"]
        indices = mesh["indices"]
        if len(vertices) > 65535:
            raise ValueError("One lane exceeds uint16 vertex index range")
        binary.extend(b"\x00" * ((-len(binary)) % 4))
        pos_offset = len(binary)
        for xyz in vertices:
            binary.extend(struct.pack("<fff", *xyz))
        views.append({"buffer": 0, "byteOffset": pos_offset,
                      "byteLength": len(vertices) * 12, "target": 34962})
        pos_view = len(views) - 1
        mins = [min(v[j] for v in vertices) for j in range(3)]
        maxs = [max(v[j] for v in vertices) for j in range(3)]
        accessors.append({"bufferView": pos_view, "componentType": 5126,
                          "count": len(vertices), "type": "VEC3", "min": mins, "max": maxs})
        pos_accessor = len(accessors) - 1
        binary.extend(b"\x00" * ((-len(binary)) % 4))
        index_offset = len(binary)
        for index in indices:
            binary.extend(struct.pack("<H", index))
        views.append({"buffer": 0, "byteOffset": index_offset,
                      "byteLength": len(indices) * 2, "target": 34963})
        accessors.append({"bufferView": len(views)-1, "componentType": 5123,
                          "count": len(indices), "type": "SCALAR",
                          "min": [min(indices)], "max": [max(indices)]})
        index_accessor = len(accessors) - 1
        mesh_docs.append({"name": mesh["name"], "primitives": [{
            "attributes": {"POSITION": pos_accessor}, "indices": index_accessor,
            "material": mesh["material"], "mode": 4,
        }]})
        nodes.append({"name": mesh["name"], "mesh": len(mesh_docs)-1,
                      "extras": {"laneId": mesh["laneId"], "laneGroupId": mesh["laneGroupId"]}})
    doc = {"asset": {"version": "2.0", "generator": "Berlin NDS.Live lane gateway"},
           "extensionsUsed": ["KHR_materials_unlit"],
           "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}],
           "nodes": nodes, "meshes": mesh_docs, "materials": materials,
           "buffers": [{"byteLength": len(binary)}],
           "bufferViews": views, "accessors": accessors}
    json_chunk = _align4(json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode("utf-8"), b" ")
    binary_chunk = _align4(bytes(binary))
    length = 12 + 8 + len(json_chunk) + 8 + len(binary_chunk)
    return (struct.pack("<4sII", b"glTF", 2, length) +
            struct.pack("<I4s", len(json_chunk), b"JSON") + json_chunk +
            struct.pack("<I4s", len(binary_chunk), b"BIN\x00") + binary_chunk)


_GROUP_FIELD = {LaneGroupType.ROAD: "road", LaneGroupType.INTERSECTION: "intersection",
                LaneGroupType.BORDER: "border", LaneGroupType.FORK: "fork",
                LaneGroupType.ARTIFICIAL_ROAD: "artificial_road",
                LaneGroupType.ARTIFICIAL_INTERSECTION: "artificial_intersection"}
_ORDERED_GROUPS = {LaneGroupType.ROAD, LaneGroupType.ARTIFICIAL_ROAD}
_ZERO_LENGTH_GROUPS = {LaneGroupType.BORDER, LaneGroupType.FORK}


def _tile_level(version_info):
    """Level from the version response, else from the packed tile ID (works for levels 0-15)."""
    level = version_info.get("level")
    return int(level) if level is not None else PackedTileId(version_info["tileId"]).level()


def _group_lanes(group):
    """Lanes of any lane group type (BORDER/FORK hold zero-length lanes without geometry)."""
    return getattr(group.lane_group, _GROUP_FIELD[group.type]).lanes


def _lane_id(group, lane):
    if group.type in _ORDERED_GROUPS:
        return lane.directed_lane_id.value
    ident = lane.lane_id
    return getattr(ident, "id", getattr(ident, "value", ident))


def _resample(line, count, force=False):
    """Resample a lon/lat polyline to `count` points evenly spaced by arc length (a line with `count` points is
    kept as it is unless `force`)."""
    if len(line) == count and not force:
        return list(line)
    scale = math.cos(math.radians(sum(p[1] for p in line) / len(line)))
    cumulative = [0.0]
    for a, b in zip(line, line[1:]):
        cumulative.append(cumulative[-1] + math.hypot((b[0] - a[0]) * scale, b[1] - a[1]))
    total = cumulative[-1]
    if total == 0:
        return [line[0]] * count
    result, segment = [], 0
    for i in range(count):
        target = total * i / (count - 1)
        while segment < len(line) - 2 and cumulative[segment + 1] < target:
            segment += 1
        span = cumulative[segment + 1] - cumulative[segment]
        t = 0.0 if span == 0 else (target - cumulative[segment]) / span
        a, b = line[segment], line[segment + 1]
        result.append(tuple(a[k] + (b[k] - a[k]) * t for k in range(len(a))))
    return result


def _strip_flips(left, right):
    """How many triangles of the strip between left[i] and right[i] turn against the others: a fold, where a pair
    of points lies askew (drawn tiles whose two boundaries have the same count but are sampled differently)."""
    if len(left) < 2:
        return 0
    scale = math.cos(math.radians(sum(p[1] for p in left) / len(left)))

    def cross(a, b, c):
        return (b[0] - a[0]) * scale * (c[1] - a[1]) - (c[0] - a[0]) * scale * (b[1] - a[1])

    turns = [cross(a, b, c) for i in range(len(left) - 1)
             for a, b, c in ((left[i], right[i], left[i + 1]), (right[i], right[i + 1], left[i + 1]))]
    positive = sum(1 for s in turns if s > 1e-16)
    negative = sum(1 for s in turns if s < -1e-16)
    return min(positive, negative)


def _strip_boundaries(left, right):
    """The two boundaries at one count for the lane's triangle strip. Resampled by arc length when the counts
    differ, and also when the strip of the points as they are folds (a fold shows as stripes through a
    see-through lane highlight); the resampled pair is taken only if it folds less."""
    if len(left) != len(right):
        count = max(len(left), len(right))
        left, right = _resample(left, count), _resample(right, count)
    flips = _strip_flips(left, right)
    if flips:
        even_left, even_right = _resample(left, len(left), force=True), _resample(right, len(right), force=True)
        if _strip_flips(even_left, even_right) < flips:
            return even_left, even_right
    return left, right


def convert(tile_bytes, version_info, service_metadata):
    decoded = decode_layers(tile_bytes, version_info, service_metadata)
    configured_layers = [{"id": layer.data_layer_id,
                          "target": layer.descriptor["target"]}
                         for layer in decoded.layers]
    layer_summaries = [layer.summary() for layer in decoded.layers]
    lane_layers = decoded.by_target("lane.layer.LaneLayer")
    geometry_layers = decoded.by_target("lane.layer.LaneGeometryLayer")
    rule_layers = decoded.by_target("rules.layer.LaneRulesLayer")
    adas_layers = decoded.by_target("adas.layer.AdasLaneLayer")
    surface_layers = decoded.by_target("lane.layer.RoadSurfaceLayer")
    characs_layers = decoded.by_target("characteristics.layer.LaneCharacteristicsLayer")
    supported_layers = lane_layers + geometry_layers + rule_layers + surface_layers + characs_layers
    # Rendering depends only on the decoded layers, not on the producer profile or tile level.
    profile = version_info.get("client", {}).get("converter", "berlin-lane-v1")
    problems = []
    if version_info.get("smartVersion") != "2026.09":
        problems.append(f"smart {version_info.get('smartVersion')} (need 2026.09)")
    if len(lane_layers) != 1 or len(geometry_layers) != 1:
        problems.append("need exactly one LaneLayer and one LaneGeometryLayer")
    if len(rule_layers) > 1 or len(adas_layers) > 1 or len(surface_layers) > 1 or len(characs_layers) > 1:
        problems.append("more than one rules/ADAS/road-surface/characteristics layer")
    if any(layer.descriptor["version"] != "2025.09" for layer in adas_layers):
        problems.append("ADAS layer version must be 2025.09")
    if any(layer.descriptor["version"] != "2026.09" for layer in supported_layers):
        problems.append("lane/rules/characteristics layer version must be 2026.09")
    if problems:
        return None, {
            "tileId": version_info["tileId"], "level": _tile_level(version_info),
            "bundleVersion": version_info["bundleVersion"],
            "sourceBundleVersion": version_info.get("sourceBundleVersion"),
            "tileSha256": version_info["tileSha256"],
            "smartVersion": version_info["smartVersion"],
            "layers": configured_layers, "decodedLayers": layer_summaries,
            "renderSupported": False,
            "reason": f"Cannot render (profile {profile}): " + "; ".join(problems),
            "serviceMetadata": service_metadata,
        }
    tile_id = version_info["tileId"]
    lane_layer = lane_layers[0].value
    geometry = geometry_layers[0].value
    group_comfortable_speeds = _comfortable_speeds(adas_layers[0].value) if adas_layers else {}
    boundary_geo = geometry.boundary_geometry_layer
    center_geo = geometry.center_line_geometry_layer
    boundary_lines = {ident.id: _lonlat_line(line) for ident, line in
                      zip(boundary_geo.identifier, boundary_geo.buffers.lines3d)}
    center_lines = {ident: _lonlat_line(line) for ident, line in
                    zip(center_geo.identifier, center_geo.buffers.lines3d)}
    center_ids = set(center_lines)
    boundary_definitions = {b.id.id: b for b in lane_layer.boundary_list}
    boundary_elements = {e.id: e for e in lane_layer.boundary_definitions.boundary_element_list}
    packed = PackedTileId(tile_id)
    sw, ne = packed.south_west_corner(), packed.north_east_corner()
    origin = Wgs84.from_nds_coordinates((sw[0]+ne[0])//2, (sw[1]+ne[1])//2)

    def local(point):
        east = math.radians(point[0]-origin.x) * EARTH_RADIUS_M * math.cos(math.radians(origin.y))
        north = math.radians(point[1]-origin.y) * EARTH_RADIUS_M
        return (east, 0.0, -north)  # glTF/Three.js: X east, Y up, -Z north.

    crosswalks = _crosswalks(surface_layers[0].value, local) if surface_layers else []
    crosswalk_style = version_info.get("client", {}).get("roadSurfaceRenderStyle", {})
    no_direction_arrows = set(version_info.get("client", {}).get("noDirectionArrowLaneIds", []))
    lane_counts = {group.id.id: len(_group_lanes(group)) for group in lane_layer.lane_group_list}
    lane_rules = _lane_rules(rule_layers[0].value, lane_counts) if rule_layers else {}
    road_locations = _road_locations(characs_layers[0].value, lane_counts) if characs_layers else {}
    lane_types = _lane_types(characs_layers[0].value, lane_counts) if characs_layers else {}
    road_location_index = {}

    meshes, lane_records, group_records = [], [], []
    for group in lane_layer.lane_group_list:
        group_id = group.id.id
        is_road = group.type in _ORDERED_GROUPS
        lanes = _group_lanes(group)
        group_records.append({"laneGroupId": group_id,
                              "type": group.type.name,
                              "laneIds": []})
        if group.type in _ZERO_LENGTH_GROUPS:
            # Topology only: zero-length lanes have no geometry to render.
            group_records[-1]["laneIds"] = [_lane_id(group, lane) for lane in lanes]
            continue
        for lane_index, lane in enumerate(lanes):
            lane_id = _lane_id(group, lane)
            road_location = road_locations.get((group_id, lane_index))
            if road_location is not None and road_location["id"] is not None:
                road_location_index[road_location["id"]] = {
                    "laneId": lane_id, "laneGroupId": group_id, "laneIndex": lane_index}
            left_id, left_reverse = _boundary_id(lane.boundaries_left)
            right_id, right_reverse = _boundary_id(lane.boundaries_right)
            if left_id not in boundary_definitions or right_id not in boundary_definitions:
                raise ValueError(f"Missing boundary objects for lane {lane_id}")
            left_geo_id = boundary_definitions[left_id].geometry_reference.id
            right_geo_id = boundary_definitions[right_id].geometry_reference.id
            left = boundary_lines[left_geo_id][::-1] if left_reverse else boundary_lines[left_geo_id]
            right = boundary_lines[right_geo_id][::-1] if right_reverse else boundary_lines[right_geo_id]
            if len(left) < 2 or len(right) < 2:
                raise ValueError(f"Boundary needs at least two points for lane {lane_id}")
            # Drawn/third-party tiles sample the two boundaries independently: one count, and no folded strip.
            left, right = _strip_boundaries(left, right)
            if lane.center_line_geometry_ref not in center_ids:
                raise ValueError(f"Missing centerline for lane {lane_id}")
            centerline = center_lines[lane.center_line_geometry_ref]
            if len(centerline) < 2:
                raise ValueError(f"Centerline needs at least two points for lane {lane_id}")
            vertices = [local(p) for pair in zip(left, right) for p in pair]
            indices = [v for i in range(len(left)-1)
                       for v in (2*i, 2*i+1, 2*i+2, 2*i+1, 2*i+3, 2*i+2)]
            name = f"lane-{lane_id}"
            meshes.append({"name": name, "laneId": lane_id, "laneGroupId": group_id,
                           "material": 0 if is_road else 1,
                           "vertices": vertices, "indices": indices})
            group_records[-1]["laneIds"].append(lane_id)
            lane_records.append({"laneId": lane_id, "laneGroupId": group_id,
                                 "kind": "source" if is_road else "inferred",
                                 "showDirectionArrow": lane_id not in no_direction_arrows,
                                 "glbNode": name, "centerLineGeometryId": lane.center_line_geometry_ref,
                                 "leftBoundaryId": left_id, "rightBoundaryId": right_id,
                                 "leftBoundaryGeometryId": left_geo_id,
                                 "rightBoundaryGeometryId": right_geo_id,
                                 "centerlineLocal": [local(point) for point in centerline],
                                 "leftBoundaryLocal": [local(point) for point in left],
                                 "rightBoundaryLocal": [local(point) for point in right],
                                 # the tile's own boundary elements (all of them, in range order) on each side
                                 "boundaryType": {"left": _element_names(boundary_definitions[left_id], boundary_elements),
                                                  "right": _element_names(boundary_definitions[right_id], boundary_elements)},
                                 "markingProvenance": "tile boundary elements (lane.layer.LaneLayer boundaryDefinitions)",
                                 "lengthMeters": lane.length / 100,
                                 "rules": lane_rules.get((group_id, lane_index), []),
                                 "comfortableSpeed": group_comfortable_speeds.get(group_id),
                                 "roadLocation": road_location,
                                 "laneType": lane_types.get((group_id, lane_index)),
                                 "sampleCount": len(left), "triangleCount": len(indices)//3,
                                 "previousLaneIds": [x.connected_lane_id.value for x in lane.previous_lanes
                                                     if getattr(x, "connected_lane_id", None) is not None],
                                 "nextLaneIds": [x.connected_lane_id.value for x in lane.next_lanes
                                                 if getattr(x, "connected_lane_id", None) is not None]})
    if len(meshes) != len(center_ids):
        raise ValueError("Not every centerline produced a lane mesh")
    metadata = {
        "tileId": tile_id, "level": _tile_level(version_info),
        "bundleVersion": version_info["bundleVersion"],
        "sourceBundleVersion": version_info.get("sourceBundleVersion", version_info["bundleVersion"]),
        "tileSha256": version_info["tileSha256"],
        "metadataSha256": version_info["metadataSha256"],
        "smartVersion": version_info["smartVersion"],
        "ruleTimeZone": version_info.get("client", {}).get("timeZone", "Europe/Berlin"),
        "ruleProvenance": "Synthetic demonstration rules; not surveyed or legally authoritative",
        "coordinateSystem": {"originWgs84": {"longitude": origin.x, "latitude": origin.y,
                                               "elevationMeters": 0},
                             "unit": "meter", "glbAxes": {"x": "east", "y": "up", "negativeZ": "north"}},
        "counts": {"laneGroups": len(group_records), "lanes": len(lane_records),
                   "centerlines": len(center_ids), "boundaries": len(boundary_lines),
                   "crosswalks": len(crosswalks), "roadLocations": len(road_locations),
                   "laneTypes": len(lane_types)},
        "layers": configured_layers, "decodedLayers": layer_summaries,
        "renderSupported": True,
        "laneGroups": group_records, "lanes": lane_records,
        "crosswalks": crosswalks, "roadSurfaceRenderStyle": crosswalk_style,
        "roadLocations": {
            "source": "characteristics.layer.LaneCharacteristicsLayer" if characs_layers else None,
            "dataLayerId": characs_layers[0].data_layer_id if characs_layers else None,
            "idFormat": ("RoadLocationId: idHex = 16 bytes in network byte order; id = decimal "
                         "string of bytes 0-7 when bytes 8-15 are zero (INTEGER_64)"),
            "index": road_location_index,
        },
        "roadBoundaryRenderStyle": version_info.get("client", {}).get("roadBoundaryRenderStyle", {}),
        "serviceMetadata": service_metadata,
        "limitations": ["Inferred junction paths and virtual boundaries are demo geometry",
                        "Rendered boundary dashes are guidance, not surveyed road markings",
                        "Source elevation is unknown; rendered lane surfaces use zero elevation"],
    }
    return _make_glb(meshes), metadata
