from promptflow import tool
import requests
from datetime import datetime, timezone
import math
import re


AZURE_ROUTE_POST_URL = "https://atlas.microsoft.com/route/directions?api-version=2025-01-01"
AZURE_WEATHER_URL = "https://atlas.microsoft.com/weather/forecast/daily/json"


# --------------------------
# Time normalization
# --------------------------
def clean_time(t: str) -> str:
    raw = str(t).strip().replace(" ", "T")
    if len(raw) >= 5 and raw[-5] in ["+", "-"] and raw[-3] != ":":
        raw = f"{raw[:-5]}{raw[-5:-2]}:{raw[-2:]}"
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    dt = datetime.fromisoformat(raw)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


# --------------------------
# Parsing helpers
# --------------------------
def parse_latlon(s: str):
    lat_str, lon_str = [p.strip() for p in s.split(",")]
    return float(lat_str), float(lon_str)


def offset_point(lat, lon, dx_m, dy_m):
    R = 6378137.0
    new_lat = lat + (dy_m / R) * (180 / math.pi)
    new_lon = lon + (dx_m / (R * math.cos(math.radians(lat)))) * (180 / math.pi)
    return new_lat, new_lon


def make_rectangle_around_segment(lat1, lon1, lat2, lon2, width_m=40):
    dx = width_m
    dy = width_m
    p1a = offset_point(lat1, lon1, +dx, +dy)
    p1b = offset_point(lat1, lon1, -dx, -dy)
    p2a = offset_point(lat2, lon2, +dx, +dy)
    p2b = offset_point(lat2, lon2, -dx, -dy)
    p1a = [p1a[1], p1a[0]]
    p2a = [p2a[1], p2a[0]]
    p2b = [p2b[1], p2b[0]]
    p1b = [p1b[1], p1b[0]]
    return [p1a, p2a, p2b, p1b, p1a]


def waypoint_feature(lon: float, lat: float, idx: int):
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": {"pointIndex": idx, "pointType": "waypoint"}
    }


# --------------------------
# Route parsing
# --------------------------
def extract_points_from_multiline_fc(fc: dict):
    features = fc.get("features", [])
    for feat in features:
        geom = feat.get("geometry", {})
        if geom.get("type") == "MultiLineString":
            points = []
            for line in geom.get("coordinates", []):
                for coord in line:
                    points.append(coord)
            return points
    return []


def summarize_primary_route(route: dict):
    summary = route.get("summary", {})
    legs = route.get("legs", [])
    points = []
    if legs and isinstance(legs[0], dict):
        points = legs[0].get("points", [])
    if not points:
        points = route.get("routePath", {}).get("points", [])
    delay_sec = summary.get("trafficDelayInSeconds", summary.get("durationTrafficInSeconds", 0))
    total_sec = summary.get("travelTimeInSeconds", summary.get("durationInSeconds", 0))
    return points, delay_sec, total_sec


def summarize_alt_fc(fc: dict):
    props = fc.get("properties", {})
    points = extract_points_from_multiline_fc(fc)
    delay_sec = props.get("durationTrafficInSeconds", 0)
    total_sec = props.get("durationInSeconds", 0)
    return points, delay_sec, total_sec


ROAD_FIELD_KEYS = (
    "roadName",
    "displayRoadName",
    "street",
    "streetName",
    "name",
    "routeNumbers",
    "roadNumbers",
    "towardsRoadName",
)


TEXT_FIELD_KEYS = (
    "message",
    "instruction",
    "verbalMessage",
    "displayText",
    "formattedText",
)


def normalize_road_name(value):
    if isinstance(value, list):
        for item in value:
            normalized = normalize_road_name(item)
            if normalized:
                return normalized
        return None
    if not isinstance(value, str):
        return None
    cleaned = re.sub(r"\s+", " ", value).strip(" ,.;:-")
    if not cleaned:
        return None
    if cleaned.lower() in {"continue", "straight", "north", "south", "east", "west"}:
        return None
    return cleaned


def extract_road_name_from_text(text):
    if not isinstance(text, str):
        return None
    patterns = (
        r"\b(?:on|onto|to|toward|towards|via|merge onto|take|follow)\s+([A-Z0-9][A-Za-z0-9.\- ]{1,40}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Pkwy|Parkway|Way|Ct|Court|Pl|Place|Hwy|Highway|Route|Rte|Interstate|I-\d+[A-Z]?|US-\d+|OH-\d+))\b",
        r"\b([A-Z0-9][A-Za-z0-9.\- ]{1,40}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Pkwy|Parkway|Way|Ct|Court|Pl|Place|Hwy|Highway|Route|Rte|Interstate|I-\d+[A-Z]?|US-\d+|OH-\d+))\b",
    )
    for pattern in patterns:
        match = re.search(pattern, text)
        if match:
            return normalize_road_name(match.group(1))
    return None


def iter_instruction_dicts(obj):
    if isinstance(obj, dict):
        if any(key in obj for key in ROAD_FIELD_KEYS + TEXT_FIELD_KEYS):
            yield obj
        for value in obj.values():
            yield from iter_instruction_dicts(value)
    elif isinstance(obj, list):
        for item in obj:
            yield from iter_instruction_dicts(item)


def collect_route_roads(route_like):
    roads = []
    seen = set()
    for instruction in iter_instruction_dicts(route_like):
        candidate = None
        for key in ROAD_FIELD_KEYS:
            candidate = normalize_road_name(instruction.get(key))
            if candidate:
                break
        if not candidate:
            for key in TEXT_FIELD_KEYS:
                candidate = extract_road_name_from_text(instruction.get(key))
                if candidate:
                    break
        if not candidate:
            continue
        dedupe_key = candidate.lower()
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        roads.append(candidate)
    return roads


def build_route_label(route_like, detour_number=0, is_primary=False):
    roads = collect_route_roads(route_like)
    if roads:
        suffix = roads[0] if len(roads) == 1 else f"{roads[0]} / {roads[1]}"
        prefix = "Primary" if is_primary else f"Detour {detour_number}"
        return f"{prefix} via {suffix}"
    if is_primary:
        return "Primary"
    return f"Detour {detour_number}"


def build_route_debug(route_like, label):
    roads = collect_route_roads(route_like)
    instructions = list(iter_instruction_dicts(route_like))
    sample_instruction = {}
    if instructions:
        first = instructions[0]
        sample_instruction = {
            key: first.get(key)
            for key in ROAD_FIELD_KEYS + TEXT_FIELD_KEYS
            if first.get(key) is not None
        }
    return {
        "label": label,
        "road_candidates": roads[:5],
        "instruction_count": len(instructions),
        "first_instruction_fields": sample_instruction,
    }


# --------------------------
# Ramer-Douglas-Peucker polyline simplification
# --------------------------
def rdp(points, epsilon):
    if len(points) < 3:
        return points
    from math import hypot

    def point_line_dist(pt, start, end):
        if start == end:
            return hypot(pt[0] - start[0], pt[1] - start[1])
        n = abs((end[0] - start[0]) * (start[1] - pt[1]) - (start[0] - pt[0]) * (end[1] - start[1]))
        d = hypot(end[0] - start[0], end[1] - start[1])
        return n / d

    max_dist = 0.0
    index = 0
    for i in range(1, len(points) - 1):
        dist = point_line_dist(points[i], points[0], points[-1])
        if dist > max_dist:
            index = i
            max_dist = dist
    if max_dist > epsilon:
        left = rdp(points[:index + 1], epsilon)
        right = rdp(points[index:], epsilon)
        return left[:-1] + right
    return [points[0], points[-1]]


def simplify_all_polylines(obj, epsilon=0.0002):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "polyline" and isinstance(v, list) and len(v) > 2:
                obj[k] = rdp(v, epsilon)
            else:
                simplify_all_polylines(v, epsilon)
    elif isinstance(obj, list):
        for item in obj:
            simplify_all_polylines(item, epsilon)


# --------------------------
# LLM summary builder (no polylines)
# --------------------------
def route_summary(routes):
    return [
        {
            "label": r.get("label"),
            "delay_min": r.get("delay_min"),
            "total_min": r.get("total_min")
        }
        for r in routes
    ]


# ======================================================================
# MAIN TOOL
# ======================================================================
@tool
def analyze_roadwork_timeframe(
    head_lat_long: str,
    tail_lat_long: str,
    closure_head_latlong: str,
    closure_tail_latlong: str,
    start_time: str,
    end_time: str,
    roadwork_details: str,
    api_key: str,
    travel_mode: str = "driving"
):
    head_lat, head_lon = parse_latlon(head_lat_long)
    tail_lat, tail_lon = parse_latlon(tail_lat_long)
    c1_lat, c1_lon = parse_latlon(closure_head_latlong)
    c2_lat, c2_lon = parse_latlon(closure_tail_latlong)

    avoid_polygon = make_rectangle_around_segment(c1_lat, c1_lon, c2_lat, c2_lon, width_m=40)

    times = {
        "Start": clean_time(start_time),
        "End": clean_time(end_time)
    }

    results = {}
    debug = {}

    for label, depart_time in times.items():
        body = {
            "type": "FeatureCollection",
            "features": [
                waypoint_feature(head_lon, head_lat, 0),
                waypoint_feature(tail_lon, tail_lat, 1)
            ],
            "optimizeRoute": "fastestWithTraffic",
            "routeOutputOptions": ["routePath","itinerary"],
            "maxRouteCount": 4,
            "travelMode": travel_mode,
            "departureTime": depart_time,
            "avoidAreas": {
                "type": "MultiPolygon",
                "coordinates": [[avoid_polygon]]
            }
        }

        resp = requests.post(
            AZURE_ROUTE_POST_URL,
            json=body,
            params={"subscription-key": api_key},
            headers={"Content-Type": "application/geo+json"},
            timeout=30
        )

        status = resp.status_code
        try:
            data = resp.json()
        except Exception:
            data = {"raw": resp.text}

        combined = []
        route_debug = []

        for r in data.get("routes", []):
            if not isinstance(r, dict):
                continue
            points, delay_sec, total_sec = summarize_primary_route(r)
            if points and len(points) > 10:
                points = rdp(points, epsilon=0.0001)
            is_primary = len(combined) == 0
            detour_number = len(combined)
            route_label = build_route_label(r, detour_number=detour_number, is_primary=is_primary)
            combined.append({
                "label": route_label,
                "delay_min": round((delay_sec or 0) / 60, 1),
                "total_min": round((total_sec or 0) / 60, 1),
                "polyline": points
            })
            route_debug.append(build_route_debug(r, route_label))

        for idx, fc in enumerate(data.get("alternativeRoutes", [])):
            if not isinstance(fc, dict):
                continue
            points, delay_sec, total_sec = summarize_alt_fc(fc)
            if points and len(points) > 10:
                points = rdp(points, epsilon=0.0001)
            is_primary = len(combined) == 0 and idx == 0
            detour_number = len(combined)
            label_text = build_route_label(fc, detour_number=detour_number, is_primary=is_primary)
            combined.append({
                "label": label_text,
                "delay_min": round((delay_sec or 0) / 60, 1),
                "total_min": round((total_sec or 0) / 60, 1),
                "polyline": points
            })
            route_debug.append(build_route_debug(fc, label_text))

        if not combined:
            err_obj = data.get("error")
            err_msg = err_obj.get("message") if isinstance(err_obj, dict) else None
            results[label] = [{
                "label": "NoRoute",
                "error": err_msg or data.get("message") or data.get("raw") or "Azure Maps returned no valid route.",
                "http_status": status,
                "azure_response": data
            }]
        else:
            results[label] = combined
        debug[label] = route_debug

    # --------------------------
    # Weather
    # --------------------------
    try:
        raw_weather = requests.get(
            AZURE_WEATHER_URL,
            params={
                "api-version": "1.1",
                "query": head_lat_long,
                "duration": 5,
                "subscription-key": api_key
            },
            timeout=15
        )
        if raw_weather.headers.get("Content-Type", "").startswith("application/json"):
            weather_json = raw_weather.json()
        else:
            weather_json = {}
    except Exception:
        weather_json = {}

    work_date = times["Start"].split("T")[0]
    forecasts = weather_json.get("forecasts") or []
    day_fc = next((f for f in forecasts if str(f.get("date", "")).startswith(work_date)),
                  forecasts[0] if forecasts else {})
    day = day_fc.get("day")
    if not isinstance(day, dict):
        day = {}

    haz = day.get("hasPrecipitation")
    if haz is None:
        haz = False

    weather_block = {
        "condition": day.get("shortPhrase", "Clear"),
        "is_hazardous": bool(haz)
    }

    start_routes = results.get("Start", [])
    end_routes = results.get("End", [])

    # Full route data (with polylines) — passed directly to ParseJSON, never seen by LLM
    result = {
        "start_impact": start_routes,
        "end_impact": end_routes,
        "closure_polygon_used": avoid_polygon,
        "weather": weather_block,
        "time_window": f"{times['Start']} to {times['End']}",
        "work_details": roadwork_details,
        "debug_route_labels": debug,

        # LLM-only summary fields (no polylines) — passed to predict_impact
        "start_delay_min": start_routes[0]["delay_min"] if start_routes else 0,
        "start_total_min": start_routes[0]["total_min"] if start_routes else 0,
        "start_route_count": len(start_routes),
        "end_delay_min": end_routes[0]["delay_min"] if end_routes else 0,
        "end_total_min": end_routes[0]["total_min"] if end_routes else 0,
        "end_route_count": len(end_routes),
        "weather_condition": weather_block.get("condition", "Clear"),
        "weather_hazardous": weather_block.get("is_hazardous", False),
    }

    simplify_all_polylines(result, epsilon=0.0002)
    return result
