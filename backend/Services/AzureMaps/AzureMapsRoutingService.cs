using System.Globalization;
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

    private static (double MinLat, double MinLon, double MaxLat, double MaxLon) GetBoundingBox(IReadOnlyList<AzureRoutePoint> points)
    {
        if (!points.Any())
        {
            return (0, 0, 0, 0);
        }

        var latitudes = points.Select(point => point.Latitude);
        var longitudes = points.Select(point => point.Longitude);
        return (
            latitudes.Min(),
            longitudes.Min(),
            latitudes.Max(),
            longitudes.Max());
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

    public async Task<IReadOnlyList<AzureDetourRoute>> GetDetourRoutesAsync(
        AzureDetourRequest request,
        CancellationToken cancellationToken)
    {
        var (minLat, minLon, maxLat, maxLon) = GetBoundingBox(request.WorkZoneGeometry);
        var avoidAreas = string.Join(",",
            minLat.ToString("0.######", CultureInfo.InvariantCulture),
            minLon.ToString("0.######", CultureInfo.InvariantCulture),
            maxLat.ToString("0.######", CultureInfo.InvariantCulture),
            maxLon.ToString("0.######", CultureInfo.InvariantCulture));

        var builder = new UriBuilder("https://atlas.microsoft.com/route/directions/json");
        var departAt = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        var query = $"api-version=1.0&query={request.StartLatitude},{request.StartLongitude}:{request.EndLatitude},{request.EndLongitude}" +
                    "&travelMode=car&routeType=fastest" +
                    $"&maxAlternatives={request.MaxAlternatives}" +
                    "&traffic=true" +
                    $"&departAt={Uri.EscapeDataString(departAt)}" +
                    $"&avoidAreas={avoidAreas}" +
                    $"&subscription-key={_options.SubscriptionKey}";
        builder.Query = query;

        var response = await _httpClient.GetFromJsonAsync<AzureRouteDirectionsResponse>(builder.Uri, cancellationToken);
        if (response?.Routes is null)
        {
            return Array.Empty<AzureDetourRoute>();
        }

        return response.Routes
            .Where(route => route.Legs != null && route.Legs.Any() && (route.Legs.First().Points?.Any() ?? false))
            .Where(route => !route.Legs!.First().Points!.Any(p =>
                p.Latitude >= minLat && p.Latitude <= maxLat &&
                p.Longitude >= minLon && p.Longitude <= maxLon))
            .Select(route => new AzureDetourRoute(
                route.Summary ?? new AzureRouteSummary(0, 0, 0),
                route.Legs!.First().Points ?? Array.Empty<AzureRoutePoint>()))
            .ToList();
    }

    public async Task<AzureCoordinate?> SearchAddressAsync(string query, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(query))
        {
            return null;
        }

        var requestUrl = new UriBuilder("https://atlas.microsoft.com/search/address/json")
        {
            Query = $"api-version=1.0&query={Uri.EscapeDataString(query)}&limit=1&subscription-key={_options.SubscriptionKey}"
        };

        var response = await _httpClient.GetFromJsonAsync<AzureSearchAddressResponse>(requestUrl.Uri, cancellationToken);
        var position = response?.Results?.FirstOrDefault()?.Position;
        if (position is null)
        {
            return null;
        }

        return new AzureCoordinate(position.Latitude, position.Longitude);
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

public sealed record SegmentQueryRouteRequest(
    string StartQuery,
    string EndQuery,
    string RoadwayName,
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
    [property: JsonPropertyName("legs")] AzureRouteLeg[]? Legs,
    [property: JsonPropertyName("summary")] AzureRouteSummary? Summary);

internal sealed record AzureRouteLeg(
    [property: JsonPropertyName("points")] AzureRoutePoint[]? Points);

public sealed record AzureRoutePoint(
    [property: JsonPropertyName("latitude")] double Latitude,
    [property: JsonPropertyName("longitude")] double Longitude);

public sealed record AzureDetourRoute(
    AzureRouteSummary Summary,
    IReadOnlyList<AzureRoutePoint> Points);

public sealed record AzureRouteSummary(
    [property: JsonPropertyName("lengthInMeters")] double LengthInMeters,
    [property: JsonPropertyName("travelTimeInSeconds")] double TravelTimeInSeconds,
    [property: JsonPropertyName("trafficDelayInSeconds")] double TrafficDelayInSeconds);

public sealed record AzureDetourRequest(
    double StartLatitude,
    double StartLongitude,
    double EndLatitude,
    double EndLongitude,
    IReadOnlyList<AzureRoutePoint> WorkZoneGeometry,
    int MaxAlternatives = 3);

public sealed record AzureCoordinate(double Latitude, double Longitude);

internal sealed record AzureSearchAddressResponse(
    [property: JsonPropertyName("results")] AzureSearchResult[]? Results);

internal sealed record AzureSearchResult(
    [property: JsonPropertyName("position")] AzureSearchPosition? Position);

internal sealed record AzureSearchPosition(
    [property: JsonPropertyName("lat")] double Latitude,
    [property: JsonPropertyName("lon")] double Longitude);
