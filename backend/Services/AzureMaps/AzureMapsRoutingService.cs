using System.Globalization;
using System.Linq;
using System.Net.Http.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Logging;

namespace RoadworkPlanner.Api.Services.AzureMaps;

public sealed class AzureMapsRoutingService
{
    private readonly HttpClient _httpClient;
    private readonly AzureMapsOptions _options;
    private readonly ILogger<AzureMapsRoutingService> _logger;

    public AzureMapsRoutingService(HttpClient httpClient, AzureMapsOptions options, ILogger<AzureMapsRoutingService> logger)
    {
        _httpClient = httpClient;
        _options = options;
        _logger = logger;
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

        var query = $"api-version=1.0" +
                    $"&query={request.StartLatitude.ToString("0.######", CultureInfo.InvariantCulture)},{request.StartLongitude.ToString("0.######", CultureInfo.InvariantCulture)}" +
                    $":{request.EndLatitude.ToString("0.######", CultureInfo.InvariantCulture)},{request.EndLongitude.ToString("0.######", CultureInfo.InvariantCulture)}" +
                    "&travelMode=car&routeType=fastest" +
                    $"&maxAlternatives={requestedAlternatives}" +
                    "&traffic=true" +
                    $"&departAt={Uri.EscapeDataString(departAt)}" +
                    $"&subscription-key={_options.SubscriptionKey}";

        var url = new Uri($"https://atlas.microsoft.com/route/directions/json?{query}");

        AzureRouteDirectionsResponse? response = null;

        // Use POST with avoidAreas so Azure Maps physically routes around the work zone.
        //
        // Two known issues with a naive avoidAreas approach:
        //   1. The user-drawn closure polygon is tight around the road surface — Azure Maps may
        //      still return routes on the same road just outside the polygon boundary.
        //   2. Azure Maps returns 400 if the route origin/destination falls inside avoidAreas.
        //
        // Fix: build the avoid polygon from the blocked-segment corridor (buffered by
        // ~200 m laterally) rather than the raw closure polygon, and verify the start/end
        // points are outside that buffered shape before sending.
        //
        // Buffer constant: 0.004° ≈ 440 m laterally — wide enough to cover divided highways
        // and force the router onto genuinely different parallel streets.
        const double BufferDeg = 0.004;

        List<double[]>? avoidRing = null;

        if (request.BlockedSegmentPoints is { Count: >= 2 })
        {
            // Use the middle 70% of the blocked segment to build the corridor.
            // Trimming the ends means the corridor never swallows the upstream/downstream
            // offset start/end points, eliminating the silent GET fallback.
            int trimCount = Math.Max(1, request.BlockedSegmentPoints.Count / 7);
            var trimmedPoints = request.BlockedSegmentPoints
                .Skip(trimCount)
                .Take(request.BlockedSegmentPoints.Count - trimCount * 2)
                .ToList();
            avoidRing = trimmedPoints.Count >= 2
                ? BuildBufferedCorridor(trimmedPoints, BufferDeg)
                : BuildBufferedCorridor(request.BlockedSegmentPoints, BufferDeg);
        }
        else if (request.WorkZoneGeometry.Count >= 3)
        {
            // Fall back to the user polygon, expanded outward by the buffer.
            avoidRing = ExpandPolygon(
                request.WorkZoneGeometry.Select(p => new double[] { p.Longitude, p.Latitude }).ToList(),
                BufferDeg);
        }

        if (avoidRing is { Count: >= 4 })
        {
            // Ensure the ring is closed.
            var first = avoidRing[0];
            var last = avoidRing[avoidRing.Count - 1];
            if (first[0] != last[0] || first[1] != last[1])
                avoidRing.Add(first);

            // Safety check: origin and destination must be OUTSIDE the avoidArea.
            // If either falls inside, Azure Maps returns 400 — log and skip rather than swallow silently.
            bool originInside = IsPointInRing(request.StartLongitude, request.StartLatitude, avoidRing);
            bool destInside = IsPointInRing(request.EndLongitude, request.EndLatitude, avoidRing);

            if (originInside || destInside)
            {
                _logger.LogWarning(
                    "DetourRoutes: avoidAreas skipped — origin inside={OriginInside}, dest inside={DestInside}. " +
                    "Start=({StartLat},{StartLng}) End=({EndLat},{EndLng}). Falling back to unfiltered GET.",
                    originInside, destInside,
                    request.StartLatitude, request.StartLongitude,
                    request.EndLatitude, request.EndLongitude);
            }
            else
            {
                _logger.LogInformation(
                    "DetourRoutes: sending POST with avoidAreas corridor ({Points} pts, buffer={Buffer}°). Start=({StartLat},{StartLng}).",
                    avoidRing.Count, BufferDeg, request.StartLatitude, request.StartLongitude);

                var body = new
                {
                    avoidAreas = new
                    {
                        type = "FeatureCollection",
                        features = new[]
                        {
                            new
                            {
                                type = "Feature",
                                properties = new { },
                                geometry = new
                                {
                                    type = "MultiPolygon",
                                    coordinates = new[] { new[] { avoidRing } }
                                }
                            }
                        }
                    }
                };

                using var postResponse = await _httpClient.PostAsJsonAsync(url, body, cancellationToken);
                _logger.LogInformation(
                    "DetourRoutes: POST avoidAreas response {StatusCode}.",
                    postResponse.StatusCode);
                if (postResponse.IsSuccessStatusCode)
                {
                    response = await postResponse.Content.ReadFromJsonAsync<AzureRouteDirectionsResponse>(cancellationToken: cancellationToken);
                }
                else
                {
                    var errorBody = await postResponse.Content.ReadAsStringAsync(cancellationToken);
                    _logger.LogWarning(
                        "DetourRoutes: POST avoidAreas failed {StatusCode}: {Body}",
                        postResponse.StatusCode, errorBody);
                }
            }
        }

        // Fall back to a plain GET if POST wasn't possible or failed.
        response ??= await _httpClient.GetFromJsonAsync<AzureRouteDirectionsResponse>(url, cancellationToken);

        if (response?.Routes is null)
        {
            return Array.Empty<AzureDetourRoute>();
        }

        return response.Routes
            .Where(route => route.Legs != null && route.Legs.Any() && (route.Legs.First().Points?.Any() ?? false))
            // Secondary safety net: discard any route whose middle section still overlaps the blocked segment.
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
    /// Builds a corridor polygon that follows the road's actual direction by offsetting
    /// each polyline point perpendicularly left and right by <paramref name="bufferDeg"/>.
    /// The resulting "sausage" shape tightly wraps the road regardless of its heading,
    /// so Azure Maps cannot thread a route along the diagonal of a loose bounding box.
    ///
    /// Algorithm: walk points forward collecting left-side offsets, then walk backward
    /// collecting right-side offsets, close the ring.  At interior points the perpendicular
    /// is averaged from the incoming and outgoing segments to keep corners smooth.
    /// </summary>
    private static List<double[]> BuildBufferedCorridor(IReadOnlyList<AzureRoutePoint> polyline, double bufferDeg)
    {
        int n = polyline.Count;
        if (n < 2) return new List<double[]>();

        // Pre-compute per-segment unit perpendicular vectors (pointing "left").
        // Perpendicular of (dx, dy) is (-dy, dx) — rotated 90° CCW.
        var segPerp = new (double nx, double ny)[n - 1];
        for (int i = 0; i < n - 1; i++)
        {
            double dx = polyline[i + 1].Longitude - polyline[i].Longitude;
            double dy = polyline[i + 1].Latitude - polyline[i].Latitude;
            double len = Math.Sqrt(dx * dx + dy * dy);
            if (len == 0) { segPerp[i] = (0, 0); continue; }
            segPerp[i] = (-dy / len, dx / len); // unit left-perpendicular
        }

        // Per-point averaged perpendicular.
        (double nx, double ny) PointPerp(int i)
        {
            if (i == 0) return segPerp[0];
            if (i == n - 1) return segPerp[n - 2];
            double ax = (segPerp[i - 1].nx + segPerp[i].nx) / 2;
            double ay = (segPerp[i - 1].ny + segPerp[i].ny) / 2;
            double len = Math.Sqrt(ax * ax + ay * ay);
            return len == 0 ? (0, 0) : (ax / len, ay / len);
        }

        var left = new List<double[]>(n);
        var right = new List<double[]>(n);
        for (int i = 0; i < n; i++)
        {
            var (nx, ny) = PointPerp(i);
            double lng = polyline[i].Longitude;
            double lat = polyline[i].Latitude;
            left.Add(new[] { lng + nx * bufferDeg, lat + ny * bufferDeg });
            right.Add(new[] { lng - nx * bufferDeg, lat - ny * bufferDeg });
        }

        // Ring: left side forward → right side backward → close.
        var ring = new List<double[]>(n * 2 + 1);
        ring.AddRange(left);
        for (int i = right.Count - 1; i >= 0; i--) ring.Add(right[i]);
        ring.Add(ring[0]); // close
        return ring;
    }

    /// <summary>
    /// Expands each vertex of a polygon outward by <paramref name="bufferDeg"/> degrees
    /// by moving it away from the centroid of the polygon.
    /// </summary>
    private static List<double[]> ExpandPolygon(List<double[]> ring, double bufferDeg)
    {
        if (ring.Count < 3) return ring;
        double cx = ring.Average(p => p[0]);
        double cy = ring.Average(p => p[1]);
        return ring.Select(p =>
        {
            double dx = p[0] - cx;
            double dy = p[1] - cy;
            double len = Math.Sqrt(dx * dx + dy * dy);
            if (len == 0) return p;
            return new[] { p[0] + dx / len * bufferDeg, p[1] + dy / len * bufferDeg };
        }).ToList();
    }

    /// <summary>
    /// Ray-casting point-in-ring test using a [lng, lat] ring in GeoJSON order.
    /// </summary>
    private static bool IsPointInRing(double lng, double lat, IReadOnlyList<double[]> ring)
    {
        int n = ring.Count;
        bool inside = false;
        for (int i = 0, j = n - 1; i < n; j = i++)
        {
            double xi = ring[i][0], yi = ring[i][1];
            double xj = ring[j][0], yj = ring[j][1];
            if ((yi > lat) != (yj > lat) &&
                lng < (xj - xi) * (lat - yi) / (yj - yi) + xi)
                inside = !inside;
        }
        return inside;
    }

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
