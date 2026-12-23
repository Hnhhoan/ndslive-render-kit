"""Render one encoded tile in memory: the GLB, metadata.json and extras the gateway would serve for it.

Same steps as the Tile Manager preview (hdmap-builder tile-server admin_api/preview.py): version info and a
service definition rebuilt from the tile's YAML profile, convert_tile.convert, then tile_extras.enrich.
Needs the NDS.Live SDK. Nothing is cached or written.
"""
from __future__ import annotations

import base64
import hashlib
import time

from . import CONVERTER_REVISION


def artifact_version(bundle_version: str) -> str:
    """Derived version the gateway uses for its cache keys (gateway cache._artifact_version)."""
    return hashlib.sha256(f"{bundle_version}:{CONVERTER_REVISION}".encode()).hexdigest()


def service_definition(profile: dict) -> dict:
    """Minimal ServiceDefinition from a tile's YAML profile: the layer IDs and descriptors the decoder needs."""
    return {"layerDefinitions": [{
        "dataLayerId": int(layer["dataLayerId"]), "layerDescriptor": dict(layer["descriptor"]),
        "contentType": None, "isCustomExtension": False,
        "name": layer.get("name", ""), "lifetime": layer.get("lifetime", "STATIC")} for layer in profile["layers"]]}


def version_info(profile: dict, tile_bytes: bytes, bundle_version: str | None = None) -> dict:
    """What the gateway receives from GET /tile-versions/{tileId}, rebuilt from a YAML profile."""
    source = bundle_version or hashlib.sha256(tile_bytes).hexdigest()
    return {
        "tileId": int(profile["tileId"]), "level": int(profile["level"]),
        "serviceId": profile.get("serviceId"),
        "bundleVersion": artifact_version(source), "sourceBundleVersion": source,
        "tileSha256": hashlib.sha256(tile_bytes).hexdigest(),
        "metadataSha256": profile.get("metadataSha256", ""),
        "byteLength": len(tile_bytes),
        "smartVersion": profile["smartVersion"],
        "layers": [{"dataLayerId": layer["dataLayerId"], "descriptor": layer["descriptor"]} for layer in profile["layers"]],
        "client": profile.get("client") or {},
    }


def render_tile(tile_bytes: bytes, profile: dict, definition: dict | None = None,
                bundle_version: str | None = None) -> dict:
    """{renderSupported, reason, glb (bytes or None), metadata (with metadata['extras']), stats}."""
    from .convert_tile import convert
    from .tile_extras import enrich
    started = time.perf_counter()
    definition = definition or service_definition(profile)
    info = version_info(profile, tile_bytes, bundle_version)
    glb, metadata = convert(tile_bytes, info, {"serviceDefinition": definition})
    supported = bool(metadata.get("renderSupported")) and glb is not None
    if supported:
        metadata = enrich(tile_bytes, info, definition, metadata)
    triangles = sum(lane.get("triangleCount", 0) for lane in metadata.get("lanes", []))
    return {
        "tileId": info["tileId"], "converterRevision": CONVERTER_REVISION,
        "renderSupported": supported, "reason": metadata.get("reason"),
        "glb": glb if supported else None, "metadata": metadata,
        "stats": {"decodeMs": round((time.perf_counter() - started) * 1000), "glbBytes": len(glb) if glb else 0,
                  "tileBytes": len(tile_bytes), "triangles": triangles, **(metadata.get("counts") or {}),
                  **((metadata.get("extras") or {}).get("counts") or {})},
    }


def render_tile_json(tile_bytes: bytes, profile: dict, **options) -> dict:
    """render_tile for a JSON response: the GLB as base64 (glbBase64), like the Tile Manager preview API."""
    result = render_tile(tile_bytes, profile, **options)
    glb = result.pop("glb")
    return {**result, "glbBase64": base64.b64encode(glb).decode() if glb else None}
