"""Decode every tile layer using its ServiceDefinition ID and descriptor."""

from dataclasses import dataclass
from typing import Any

import zserio
from ndslive.client import SmartTileWrapper
from ndslive.client.types.reflection import LiveType


DESCRIPTOR_FIELDS = ("name", "version", "target")


def _descriptor(value):
    if not isinstance(value, dict) or any(not isinstance(value.get(key), str)
                                              or not value[key] for key in DESCRIPTOR_FIELDS):
        raise ValueError("ServiceDefinition has an incomplete layer descriptor")
    return {key: value[key] for key in DESCRIPTOR_FIELDS}


@dataclass(frozen=True)
class DecodedLayer:
    data_layer_id: int
    descriptor: dict
    content_type: str | None
    value: Any

    def summary(self):
        return {"dataLayerId": self.data_layer_id, "descriptor": self.descriptor,
                "contentType": self.content_type, "decodedClass": type(self.value).__name__}


@dataclass(frozen=True)
class DecodedTile:
    tile_id: int
    layers: tuple[DecodedLayer, ...]

    def by_target(self, target):
        return [layer for layer in self.layers if layer.descriptor["target"] == target]


def decode_layers(tile_bytes, version_info, service_metadata):
    """Use the service definition as the authoritative map of layer IDs/classes.

    The version response supplies the Smart wrapper version; a service definition
    describes data layers but does not contain that wrapper version.
    """
    definition = service_metadata.get("serviceDefinition")
    entries = definition.get("layerDefinitions") if isinstance(definition, dict) else None
    if not isinstance(entries, list) or not entries:
        raise ValueError("getServiceDefinition returned no layer definitions")
    declared = {}
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("dataLayerId"), int):
            raise ValueError("Invalid dataLayerId in ServiceDefinition")
        layer_id = entry["dataLayerId"]
        if layer_id in declared:
            raise ValueError(f"Duplicate dataLayerId {layer_id} in ServiceDefinition")
        declared[layer_id] = (_descriptor(entry.get("layerDescriptor")),
                              entry.get("contentType"), entry.get("isCustomExtension", False))

    smart_version = version_info.get("smartVersion")
    if not isinstance(smart_version, str) or not smart_version:
        raise ValueError("Tile version does not specify a Smart schema version")
    try:
        smart_class = LiveType(typename="smart.tile.SmartLayerTile", ver=smart_version).py_class
        raw = zserio.deserialize(smart_class, zserio.BitBuffer(tile_bytes))
    except Exception as exc:
        raise ValueError(f"SDK cannot decode SmartLayerTile version {smart_version}: {exc}") from exc
    tile_id = int(raw.tile_id)
    if tile_id != version_info.get("tileId"):
        raise ValueError("Binary tile ID does not match the version response")
    encoded_ids = [int(layer_id) for layer_id in raw.header.available_layers]
    if len(encoded_ids) != len(raw.layers) or len(encoded_ids) != len(set(encoded_ids)):
        raise ValueError("Binary tile has inconsistent layer IDs or payload count")
    for layer_id in encoded_ids:
        if layer_id not in declared:
            raise ValueError(f"Binary dataLayerId {layer_id} is absent from ServiceDefinition")
        if declared[layer_id][2]:
            raise ValueError(f"Custom layer {layer_id} requires a registered SDK decoder")

    # The version endpoint is a second check. ServiceDefinition chooses the
    # decoder; neither the endpoint nor an assumed 0/1/2 order does so.
    version_layers = version_info.get("layers")
    if version_layers is not None:
        if not isinstance(version_layers, list):
            raise ValueError("Invalid layer list in tile version response")
        version_by_id = {}
        for item in version_layers:
            if not isinstance(item, dict) or not isinstance(item.get("dataLayerId"), int):
                raise ValueError("Invalid layer ID in tile version response")
            layer_id = item["dataLayerId"]
            if layer_id in version_by_id:
                raise ValueError(f"Duplicate layer ID {layer_id} in tile version response")
            version_by_id[layer_id] = _descriptor(item.get("descriptor"))
        if set(version_by_id) != set(encoded_ids):
            raise ValueError("Version response layer IDs differ from binary tile")

    wrapper = SmartTileWrapper(raw)
    decoded = []
    for index, layer_id in enumerate(encoded_ids):
        descriptor, content_type, _ = declared[layer_id]
        actual = raw.layers[index].layer.extern_descriptor
        if any(getattr(actual, key) != descriptor[key] for key in DESCRIPTOR_FIELDS):
            raise ValueError(f"Binary descriptor disagrees with ServiceDefinition for layer {layer_id}")
        if version_layers is not None and version_by_id[layer_id] != descriptor:
            raise ValueError(f"Version response disagrees with ServiceDefinition for layer {layer_id}")
        try:
            sdk_layer = wrapper.get_by_id(layer_id)
            if sdk_layer is None:
                raise ValueError(f"SDK could not find binary dataLayerId {layer_id}")
            value = sdk_layer.zserio_object
        except Exception as exc:
            raise ValueError(f"SDK cannot decode layer {layer_id} ({descriptor['target']} "
                             f"{descriptor['version']}): {exc}") from exc
        decoded.append(DecodedLayer(layer_id, descriptor, content_type, value))
    return DecodedTile(tile_id, tuple(decoded))
