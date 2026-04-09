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
        // Request extra alternatives so we still have enough after filtering.
        var requestedAlternatives = Math.Max(request.MaxAlternatives, 3);
        var departAt = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        var builder = new UriBuilder("https://atlas.microsoft.com/route/directions/json");
        builder.Query = $"api-version=1.0" +
                        $"&query={request.StartLatitude.ToString("0.######", CultureInfo.InvariantCulture)},{request.StartLongitude.ToString("0.######", CultureInfo.InvariantCulture)}" +
                        $":{request.EndLatitude.ToString("0.######", CultureInfo.InvariantCulture)},{request.EndLongitude.ToString("0.######", CultureInfo.InvariantCulture)}" +
                        "&travelMode=car&routeType=fastest" +
                        $"&maxAlternatives={requestedAlternatives}" +
                        "&traffic=true" +
                        $"&departAt={Uri.EscapeDataString(departAt)}" +
                        $"&subscription-key={_options.SubscriptionKey}";

        var response = await _httpClient.GetFromJsonAsync<AzureRouteDirectionsResponse>(builder.Uri, cancellationToken);
        if (response?.Routes is null)
        {
            return Array.Empty<AzureDetourRoute>();
        }

        return response.Routes
            .Where(route => route.Legs != null && route.Legs.Any() && (route.Legs.First().Points?.Any() ?? false))
            // Discard any alternative whose middle section overlaps the blocked road segment.
            .Where(route => !RouteOverlapsBlockedSegment(route.Legs!.First().Points!, request))
            .Take(request.MaxAlternatives)
            .Select(route => new AzureDetourRoute(
                route.Summary ?? new AzureRouteSummary(0, 0, 0),
                route.Legs!.First().Points ?? Array.Empty<AzureRoutePoint>()))
            .ToList();
    }

    // Proximity threshold in degrees (~100 m at mid-latitudes; 0.001° ≈ 111 m).
    private const double ProximityThresholdDeg = 0.001;

    /// <summary>
    /// Returns true if the middle section of a candidate route follows the blocked segment.
    /// Primary method: nearest-point-on-segment proximity check against the blocked segment polyline.
    /// Fallback (no segment points supplied): point-in-polygon check against the closure polygon.
    /// The first and last 10 % of route points are skipped so that routes whose
    /// endpoints are on the boundary aren't incorrectly discarded.
    /// </summary>
    private static bool RouteOverlapsBlockedSegment(
        IReadOnlyList<AzureRoutePoint> routePoints,
        AzureDetourRequest request)
    {
        if (routePoints.Count < 3) return false;

        int skip = Math.Max(1, routePoints.Count / 10);
        int checkedCount = 0;
        int overlappingCount = 0;

        for (int i = skip; i < routePoints.Count - skip; i++)
        {
            checkedCount++;
            var pt = routePoints[i];

            bool overlaps = false;

            // --- Primary: distance to the blocked segment polyline ---
            if (request.BlockedSegmentPoints is { Count: >= 2 })
            {
                overlaps = IsPointNearPolyline(pt, request.BlockedSegmentPoints, ProximityThresholdDeg);
            }

            // --- Fallback: point-in-polygon against the closure polygon ---
            if (!overlaps && request.WorkZoneGeometry.Count >= 3)
            {
                overlaps = IsPointInPolygon(pt.Latitude, pt.Longitude, request.WorkZoneGeometry);
            }

            if (overlaps) overlappingCount++;
        }

        // Reject the route if more than 15 % of its middle points overlap so that
        // routes that merely begin/end near the work zone are not discarded.
        return checkedCount > 0 && (double)overlappingCount / checkedCount > 0.15;
    }

    /// <summary>
    /// Returns true if the point is within <paramref name="thresholdDeg"/> degrees of
    /// any line segment in the polyline (using squared-distance on the segment, which
    /// is fast and accurate enough for the small distances involved here).
    /// </summary>
    private static bool IsPointNearPolyline(
        AzureRoutePoint pt,
        IReadOnlyList<AzureRoutePoint> polyline,
        double thresholdDeg)
    {
        double threshSq = thresholdDeg * thresholdDeg;
        for (int i = 0; i < polyline.Count - 1; i++)
        {
            if (SquaredDistanceToSegment(pt, polyline[i], polyline[i + 1]) <= threshSq)
                return true;
        }
        return false;
    }

    /// <summary>
    /// Minimum squared distance from point <paramref name="p"/> to the segment [<paramref name="a"/>, <paramref name="b"/>].
    /// </summary>
    private static double SquaredDistanceToSegment(AzureRoutePoint p, AzureRoutePoint a, AzureRoutePoint b)
    {
        double dx = b.Latitude - a.Latitude;
        double dy = b.Longitude - a.Longitude;
        double lenSq = dx * dx + dy * dy;
        if (lenSq == 0) // degenerate segment — treat as point
        {
            double ex = p.Latitude - a.Latitude;
            double ey = p.Longitude - a.Longitude;
            return ex * ex + ey * ey;
        }
        double t = Math.Clamp(((p.Latitude - a.Latitude) * dx + (p.Longitude - a.Longitude) * dy) / lenSq, 0, 1);
        double fx = p.Latitude - (a.Latitude + t * dx);
        double fy = p.Longitude - (a.Longitude + t * dy);
        return fx * fx + fy * fy;
    }

    /// <summary>
    /// Ray-casting point-in-polygon test (Jordan curve theorem).
    /// </summary>
    private static bool IsPointInPolygon(double lat, double lng, IReadOnlyList<AzureRoutePoint> polygon)
    {
        int n = polygon.Count;
        bool inside = false;
        for (int i = 0, j = n - 1; i < n; j = i++)
        {
            double xi = polygon[i].Latitude, yi = polygon[i].Longitude;
            double xj = polygon[j].Latitude, yj = polygon[j].Longitude;
            if ((yi > lng) != (yj > lng) &&
                lat < (xj - xi) * (lng - yi) / (yj - yi) + xi)
            {
                inside = !inside;
            }
        }
        return inside;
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
    IReadOnlyList<AzureRoutePoint>? BlockedSegmentPoints = null,
    int MaxAlternatives = 3);

public sealed record AzureCoordinate(double Latitude, double Longitude);

internal sealed record AzureSearchAddressResponse(
    [property: JsonPropertyName("results")] AzureSearchResult[]? Results);

internal sealed record AzureSearchResult(
    [property: JsonPropertyName("position")] AzureSearchPosition? Position);

internal sealed record AzureSearchPosition(
    [property: JsonPropertyName("lat")] double Latitude,
    [property: JsonPropertyName("lon")] double Longitude);
