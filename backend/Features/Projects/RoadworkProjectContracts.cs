using RoadworkPlanner.Api.Services.ImpactPredictor;

namespace RoadworkPlanner.Api.Features.Projects;

public sealed record RoadworkProjectDto(
    string Id,
    string ProjectName,
    string Description,
    string Location,
    double Lat,
    double Lng,
    double? HeadLat,
    double? HeadLng,
    double? TailLat,
    double? TailLng,
    string RoadSegment,
    string StartDate,
    string EndDate,
    string? ImpactLevel,
    int? EstimatedDailyTraffic,
    string Status,
    string CreatedAt,
    IReadOnlyList<string> CongestionWindows,
    IReadOnlyList<string> DetourSuggestions,
    string? ImpactSummary,
    string? PublicNotice,
    ImpactPredictorDetours? Detours,
    IReadOnlyList<double[]>? ClosurePolygon,
    IReadOnlyList<double[]>? RoutePath);

public sealed record UpsertRoadworkProjectRequest(
    string? Id,
    string ProjectName,
    string Description,
    string Location,
    double Lat,
    double Lng,
    double? HeadLat,
    double? HeadLng,
    double? TailLat,
    double? TailLng,
    string RoadSegment,
    string StartDate,
    string EndDate,
    string? ImpactLevel,
    int? EstimatedDailyTraffic,
    string Status,
    IReadOnlyList<string>? CongestionWindows,
    IReadOnlyList<string>? DetourSuggestions,
    string? ImpactSummary,
    string? PublicNotice,
    string? CreatedAt,
    ImpactPredictorDetours? Detours = null,
    IReadOnlyList<double[]>? ClosurePolygon = null,
    IReadOnlyList<double[]>? RoutePath = null);

internal sealed class RoadworkProjectRow
{
    public required string Id { get; init; }
    public required string ProjectName { get; init; }
    public required string Description { get; init; }
    public required string Location { get; init; }
    public double Lat { get; init; }
    public double Lng { get; init; }
    public double? HeadLat { get; init; }
    public double? HeadLng { get; init; }
    public double? TailLat { get; init; }
    public double? TailLng { get; init; }
    public required string RoadSegment { get; init; }
    public required string StartDate { get; init; }
    public required string EndDate { get; init; }
    public string? ImpactLevel { get; init; }
    public int? EstimatedDailyTraffic { get; init; }
    public required string Status { get; init; }
    public required string CreatedAt { get; init; }
    public required string CongestionWindowsJson { get; init; }
    public required string DetourSuggestionsJson { get; init; }
    public string? ImpactSummary { get; init; }
    public string? PublicNotice { get; init; }
    public string? DetoursJson { get; init; }
    public string? ClosurePolygonJson { get; init; }
    public string? RoutePathJson { get; init; }
}