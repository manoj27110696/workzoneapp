using System.Text.Json.Serialization;

namespace RoadworkPlanner.Api.Services.ImpactPredictor;

// ── Request sent to the Azure ML endpoint ────────────────────────────────────

public sealed record ImpactPredictorRequest(
    [property: JsonPropertyName("head_lat_long")] string HeadLatLong,
    [property: JsonPropertyName("tail_lat_long")] string TailLatLong,
    [property: JsonPropertyName("roadwork_details")] string RoadworkDetails,
    [property: JsonPropertyName("api_key")] string ApiKey,
    [property: JsonPropertyName("start_time")] string StartTime,
    [property: JsonPropertyName("end_time")] string EndTime,
    [property: JsonPropertyName("closure_head_latlong")] string ClosureHeadLatLong,
    [property: JsonPropertyName("closure_tail_latlong")] string ClosureTailLatLong);

// ── Response from the Azure ML endpoint ──────────────────────────────────────

// Wraps the top-level { "result": { ... } } envelope
public sealed record ImpactPredictorResultEnvelope(
    [property: JsonPropertyName("result")] ImpactPredictorOutput? Result);

// Legacy shape: { "output": { ... } }
public sealed record ImpactPredictorResponse(
    [property: JsonPropertyName("output")] ImpactPredictorOutput? Output);

public sealed record ImpactPredictorOutput(
    [property: JsonPropertyName("impact_brief")] string? ImpactBrief,
    [property: JsonPropertyName("score")] string? Score,
    [property: JsonPropertyName("recommendation")] string? Recommendation,
    [property: JsonPropertyName("trend_warning")] string? TrendWarning,
    [property: JsonPropertyName("safety_warning")] string? SafetyWarning,
    [property: JsonPropertyName("detours")] ImpactPredictorDetours? Detours,
    [property: JsonPropertyName("closure_polygon")] IReadOnlyList<double[]>? ClosurePolygon,
    [property: JsonPropertyName("congestion_windows")] IReadOnlyList<string>? CongestionWindows,
    [property: JsonPropertyName("weather")] ImpactWeather? Weather,
    [property: JsonPropertyName("time_window")] string? TimeWindow,
    [property: JsonPropertyName("work_details")] string? WorkDetails);

public sealed record ImpactPredictorDetours(
    [property: JsonPropertyName("start_routes")] IReadOnlyList<ImpactDetourRoute>? StartRoutes,
    [property: JsonPropertyName("end_routes")] IReadOnlyList<ImpactDetourRoute>? EndRoutes);

public sealed record ImpactDetourRoute(
    [property: JsonPropertyName("label")] string Label,
    [property: JsonPropertyName("delay_min")] double DelayMin,
    [property: JsonPropertyName("total_min")] double TotalMin,
    [property: JsonPropertyName("polyline")] IReadOnlyList<double[]> Polyline);

public sealed record ImpactWeather(
    [property: JsonPropertyName("condition")] string? Condition,
    [property: JsonPropertyName("is_hazardous")] bool IsHazardous);
