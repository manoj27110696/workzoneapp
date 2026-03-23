using System.Linq;
using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace RoadworkPlanner.Api.Services.AzureMaps;

public sealed class AzureMapsRoutingService
{
    private readonly HttpClient _httpClient;
    private readonly AzureMapsOptions _options;

    public AzureMapsRoutingService(HttpClient httpClient, AzureMapsOptions options)
    {
        _httpClient = httpClient;
        _options = options;
    }

    public async Task<IReadOnlyList<AzureRoutePoint>> GetRoutePointsAsync(
        double headLatitude,
        double headLongitude,
        double tailLatitude,
        double tailLongitude,
        CancellationToken cancellationToken)
    {
        var requestUrl = new UriBuilder("https://atlas.microsoft.com/route/directions/json")
        {
            Query = $"api-version=1.0&query={headLatitude},{headLongitude}:{tailLatitude},{tailLongitude}&travelMode=car&subscription-key={_options.SubscriptionKey}"
        };

        var response = await _httpClient.GetFromJsonAsync<AzureRouteDirectionsResponse>(requestUrl.Uri, cancellationToken);
        var legs = response?.Routes?.FirstOrDefault()?.Legs;
        return legs?.FirstOrDefault()?.Points ?? Array.Empty<AzureRoutePoint>();
    }
}

public sealed record AzureMapsOptions
{
    public string SubscriptionKey { get; init; } = string.Empty;
}

public sealed record SegmentRouteRequest(
    string RoadwayName,
    double HeadLatitude,
    double HeadLongitude,
    double TailLatitude,
    double TailLongitude,
    string? UpstreamLocation,
    string? DownstreamLocation,
    string? RoadSegment)
{
    public string BuildSegmentName()
    {
        if (!string.IsNullOrWhiteSpace(RoadSegment))
        {
            return RoadSegment;
        }

        var upstream = string.IsNullOrWhiteSpace(UpstreamLocation) ? "start" : UpstreamLocation;
        var downstream = string.IsNullOrWhiteSpace(DownstreamLocation) ? "end" : DownstreamLocation;
        return $"{RoadwayName} — {upstream} to {downstream}";
    }
}

public sealed record SegmentRouteResponse(
    string RoadSegment,
    double Latitude,
    double Longitude,
    IReadOnlyList<WorkZoneLineDto> WorkZoneLines);

public sealed record WorkZoneLineDto(IReadOnlyList<double[]> Polyline);

internal sealed record AzureRouteDirectionsResponse(
    [property: JsonPropertyName("routes")] AzureRoute[]? Routes);

internal sealed record AzureRoute(
    [property: JsonPropertyName("legs")] AzureRouteLeg[]? Legs);

internal sealed record AzureRouteLeg(
    [property: JsonPropertyName("points")] AzureRoutePoint[]? Points);

internal sealed record AzureRoutePoint(
    [property: JsonPropertyName("latitude")] double Latitude,
    [property: JsonPropertyName("longitude")] double Longitude);
