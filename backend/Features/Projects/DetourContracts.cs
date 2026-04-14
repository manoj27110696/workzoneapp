using RoadworkPlanner.Api.Services.AzureMaps;

namespace RoadworkPlanner.Api.Features.Projects;

public sealed record DetourRequest(
    string ProjectId,
    double StartLatitude,
    double StartLongitude,
    double EndLatitude,
    double EndLongitude,
    IReadOnlyList<AzureRoutePoint> WorkZoneGeometry,
    IReadOnlyList<AzureRoutePoint>? BlockedSegmentPoints = null,
    int MaxAlternatives = 5);

public sealed record DetourResponse(string ProjectId, IReadOnlyList<DetourRouteDto> Alternatives);

public sealed record DetourRouteDto(DetourSummaryDto Summary, IReadOnlyList<AzureRoutePoint> Points);

public sealed record DetourSummaryDto(
    double TravelTimeInSeconds,
    double LengthInMeters,
    double TrafficDelayInSeconds);
