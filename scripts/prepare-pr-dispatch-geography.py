#!/usr/bin/env python3
"""Prepare verified TIGER/Line 2026 municipal polygon CSV, without database access."""

from __future__ import annotations

import argparse
import csv
import hashlib
import itertools
import json
import re
import struct
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

VERSION = "tigerline-pr-2026"
SHA256 = "0bfe04ea11a77fcee2e2e4bb709941de5641cb183589d7ba259b038c98ed19f0"
EXPECTED_PARTS = 901
EXPECTED_MUNICIPALITIES = 78
EXPECTED_ADJACENCIES = 184
ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "docs/phase-dispatch-drafts/001_dispatch_availability_coverage.sql"


def parse_dbf(data: bytes) -> list[dict[str, str]]:
    count = struct.unpack_from("<I", data, 4)[0]
    header_len, record_len = struct.unpack_from("<HH", data, 8)
    fields: list[tuple[str, int, int]] = []
    offset = 32
    field_offset = 1  # first record byte is the deletion marker
    while offset < header_len and data[offset] != 0x0D:
        descriptor = data[offset : offset + 32]
        if len(descriptor) != 32:
            raise ValueError("DBF field descriptor is truncated")
        name = descriptor[:11].split(b"\0", 1)[0].decode("ascii").strip().upper()
        length = descriptor[16]
        fields.append((name, field_offset, length))
        field_offset += length
        offset += 32
    if not fields or header_len < 33 or record_len < field_offset:
        raise ValueError("DBF schema is invalid")
    records = []
    for index in range(count):
        start = header_len + index * record_len
        record = data[start : start + record_len]
        if len(record) != record_len:
            raise ValueError(f"DBF record {index} is truncated")
        records.append({
            name: record[pos : pos + length].decode("latin-1").strip()
            for name, pos, length in fields
        })
    return records


def parse_shp(data: bytes) -> list[list[list[tuple[float, float]]]]:
    if len(data) < 100 or struct.unpack_from(">I", data, 0)[0] != 9994:
        raise ValueError("SHP header is invalid")
    shapes = []
    offset = 100
    while offset < len(data):
        if offset + 8 > len(data):
            raise ValueError("SHP record header is truncated")
        content_length = struct.unpack_from(">I", data, offset + 4)[0] * 2
        offset += 8
        content = data[offset : offset + content_length]
        if len(content) != content_length or content_length < 4:
            raise ValueError("SHP record is truncated")
        shape_type = struct.unpack_from("<I", content, 0)[0]
        offset += content_length
        if shape_type == 0:
            shapes.append([])
            continue
        if shape_type != 5:
            raise ValueError(f"Unsupported TIGER polygon shape type: {shape_type}")
        if content_length < 44:
            raise ValueError("Polygon record is truncated")
        parts_count, points_count = struct.unpack_from("<II", content, 36)
        part_offset = 44
        point_offset = part_offset + 4 * parts_count
        expected = point_offset + 16 * points_count
        if not parts_count or not points_count or expected > content_length:
            raise ValueError("Polygon coordinates are invalid")
        starts = list(struct.unpack_from(f"<{parts_count}I", content, part_offset))
        points = [
            struct.unpack_from("<dd", content, point_offset + 16 * index)
            for index in range(points_count)
        ]
        starts.append(points_count)
        rings = [points[starts[i] : starts[i + 1]] for i in range(parts_count)]
        if any(len(ring) < 4 or ring[0] != ring[-1] for ring in rings):
            raise ValueError("TIGER polygon ring is not closed or has too few points")
        shapes.append(rings)
    return shapes


def feature_source(zip_path: Path) -> tuple[list[dict], list[dict]]:
    digest = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    if digest != SHA256:
        raise ValueError(f"Source ZIP SHA-256 mismatch: expected {SHA256}, got {digest}")
    with zipfile.ZipFile(zip_path) as archive:
        members = archive.namelist()
        shp_name = next((name for name in members if name.lower().endswith("tl_2026_72_cousub.shp")), None)
        dbf_name = next((name for name in members if name.lower().endswith("tl_2026_72_cousub.dbf")), None)
        if not shp_name or not dbf_name:
            raise ValueError("ZIP does not contain the expected 2026 Puerto Rico COUSUB files")
        dbf_records = parse_dbf(archive.read(dbf_name))
        shapes = parse_shp(archive.read(shp_name))
    if len(dbf_records) != len(shapes):
        raise ValueError("DBF and SHP feature counts differ")
    all_features = list(zip(dbf_records, shapes, strict=True))
    defined = [
        (attrs, rings)
        for attrs, rings in all_features
        if attrs.get("COUSUBFP") != "00000" and attrs.get("CLASSFP") != "Z9"
    ]
    counties = {attrs.get("COUNTYFP") for attrs, _ in defined}
    if len(defined) != EXPECTED_PARTS or len(counties) != EXPECTED_MUNICIPALITIES:
        raise ValueError(
            f"Unexpected defined geography: {len(defined)} parts, {len(counties)} county FIPS"
        )
    if any(not attrs.get("COUNTYFP", "").isdigit() or len(attrs["COUNTYFP"]) != 3 for attrs, _ in defined):
        raise ValueError("A defined geography record has an invalid county FIPS")
    return [
        {
            "version_id": VERSION,
            "county_fips": attrs["COUNTYFP"],
            "subdivision_fips": attrs["COUSUBFP"],
            "rings": rings,
        }
        for attrs, rings in defined
    ], all_features


def bounds(rings: list[list[tuple[float, float]]]) -> tuple[float, float, float, float]:
    points = [point for ring in rings for point in ring]
    longitudes = [point[0] for point in points]
    latitudes = [point[1] for point in points]
    return min(longitudes), max(longitudes), min(latitudes), max(latitudes)


def adjacency_from_segments(features: list[tuple[dict[str, str], list]]) -> set[tuple[str, str]]:
    segment_owners: dict[tuple[tuple[float, float], tuple[float, float]], set[str]] = defaultdict(set)
    for attrs, rings in features:
        county = attrs.get("COUNTYFP", "")
        if attrs.get("COUSUBFP") == "00000" or attrs.get("CLASSFP") == "Z9":
            continue
        for ring in rings:
            for left, right in zip(ring, ring[1:]):
                key = tuple(sorted((left, right)))
                segment_owners[key].add(county)
    edges: set[tuple[str, str]] = set()
    for owners in segment_owners.values():
        for left, right in itertools.combinations(sorted(owners), 2):
            edges.add((left, right))
    return edges


def migration_maps(sql: str) -> tuple[dict[str, str], set[tuple[str, str]]]:
    fips_rows = re.findall(
        r"\('tigerline-pr-2026','(\d{3})','([a-z0-9-]+)'\)", sql
    )
    pair_block = re.search(r"\$pairs\$(.*?)\$pairs\$", sql, re.S)
    if not pair_block or len(fips_rows) != EXPECTED_MUNICIPALITIES:
        raise ValueError("Migration is missing the complete FIPS crosswalk or adjacency seed")
    pairs = set()
    for token in pair_block.group(1).split():
        parts = token.split("|")
        if len(parts) != 2 or parts[0] == parts[1]:
            raise ValueError(f"Invalid adjacency seed token: {token}")
        pairs.add(tuple(sorted(parts)))
    if len(pairs) != EXPECTED_ADJACENCIES:
        raise ValueError(f"Migration adjacency seed has {len(pairs)} rows, expected {EXPECTED_ADJACENCIES}")
    return dict(fips_rows), pairs


def write_csv(records: list[dict], output: Path) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=[
            "version_id", "county_fips", "subdivision_fips",
            "min_lng", "max_lng", "min_lat", "max_lat", "rings",
        ])
        writer.writeheader()
        for record in sorted(records, key=lambda row: (row["county_fips"], row["subdivision_fips"])):
            min_lng, max_lng, min_lat, max_lat = bounds(record["rings"])
            writer.writerow({
                **{key: record[key] for key in ("version_id", "county_fips", "subdivision_fips")},
                "min_lng": f"{min_lng:.10f}",
                "max_lng": f"{max_lng:.10f}",
                "min_lat": f"{min_lat:.10f}",
                "max_lat": f"{max_lat:.10f}",
                "rings": json.dumps(record["rings"], separators=(",", ":")),
            })


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", required=True, type=Path, help="Already-downloaded Census ZIP; the script never downloads.")
    parser.add_argument("--output", required=True, type=Path, help="CSV output path; use a temporary location.")
    parser.add_argument("--verify-migration", action="store_true", help="Compare all 184 seeded adjacencies with shared TIGER boundary segments.")
    args = parser.parse_args()
    records, all_features = feature_source(args.zip)
    if args.verify_migration:
        fips_to_municipio, expected = migration_maps(MIGRATION.read_text(encoding="utf-8"))
        actual_fips = adjacency_from_segments(all_features)
        actual = {
            tuple(sorted((fips_to_municipio[left], fips_to_municipio[right])))
            for left, right in actual_fips
        }
        if actual != expected:
            missing = sorted(actual - expected)
            extra = sorted(expected - actual)
            raise ValueError(f"Adjacency mismatch: missing={missing[:8]}, extra={extra[:8]}")
    write_csv(records, args.output)
    print(
        f"Prepared {len(records)} official municipal parts for {EXPECTED_MUNICIPALITIES} municipios; "
        f"adjacencies verified={args.verify_migration}. No database connection was opened."
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"Geography preparation failed: {error}", file=sys.stderr)
        raise SystemExit(1)
