from promptflow import tool
import json


@tool
def parse_and_merge(
    llm_output: str,
    start_impact: str,
    end_impact: str,
    closure_polygon_used: str,
    weather: str,
    time_window: str,
    work_details: str
) -> dict:
    """
    Merges the LLM's small analysis output (impact_brief, score, etc.)
    with the full polyline/route data from get_azure_maps_data.
    The LLM never sees or outputs polylines, keeping it fast.
    """

    # Parse LLM analysis output robustly
    # Accepts: string, dict, or list with dict(s) containing 'output' field
    def extract_analysis(val):
        # If it's a list, get the first element
        if isinstance(val, list) and val:
            val = val[0]
        # If it's a dict with 'output', parse that
        if isinstance(val, dict) and "output" in val:
            try:
                return json.loads(val["output"])
            except Exception:
                return {"error": "Invalid JSON in 'output' field", "raw": val["output"]}
        # If it's a string, parse as JSON
        if isinstance(val, str):
            try:
                return json.loads(val)
            except Exception:
                return {"error": "Invalid JSON from LLM", "raw": val}
        # If it's already a dict
        if isinstance(val, dict):
            return val
        return {"error": "Unrecognized LLM output format", "raw": str(val)}

    analysis = extract_analysis(llm_output)

    # Helper to parse JSON strings or pass through dicts/lists
    def safe_parse(val):
        if isinstance(val, (dict, list)):
            return val
        try:
            return json.loads(val)
        except Exception:
            return val

    # Merge: LLM analysis + full route/polyline data from Python step
    return {
        # LLM-generated fields
        "impact_brief": analysis.get("impact_brief", ""),
        "score": analysis.get("score", ""),
        "recommendation": analysis.get("recommendation", ""),
        "trend_warning": analysis.get("trend_warning", ""),
        "safety_warning": analysis.get("safety_warning", ""),

        # Full route data with polylines (bypassed the LLM entirely)
        "detours": {
            "start_routes": safe_parse(start_impact),
            "end_routes": safe_parse(end_impact)
        },
        "closure_polygon": safe_parse(closure_polygon_used),
        "weather": safe_parse(weather),
        "time_window": time_window,
        "work_details": work_details,
    }
