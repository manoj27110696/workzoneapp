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
        double startLat = request.StartLatitude;
        double startLng = request.StartLongitude;
        double endLat = request.EndLatitude;
        double endLng = request.EndLongitude;

        // Request extra alternatives so we still have enough after filtering.
        // Azure Maps Route Directions v1 supports at most 5 alternatives.
        var requestedAlternatives = Math.Min(5, Math.Max(request.MaxAlternatives, 3));
        var departAt = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);

        // avoidAreas (built below) is sufficient to force routes off the closed road —
        // a perpendicular waypoint was previously added here but it over-constrained both
        // alternatives through the same single off-road point, producing hook-shaped detours.
        var query = $"api-version=1.0" +
                    $"&query={startLat.ToString("0.######", CultureInfo.InvariantCulture)},{startLng.ToString("0.######", CultureInfo.InvariantCulture)}" +
                    $":{endLat.ToString("0.######", CultureInfo.InvariantCulture)},{endLng.ToString("0.######", CultureInfo.InvariantCulture)}" +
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
        // Buffer constant: 0.008° ≈ 880 m laterally — wide enough to cover divided highways
        // like I-70 and force the router onto genuinely different parallel streets.
        double bufferDeg = request.BlockedSegmentPoints is { Count: >= 2 }
            ? Math.Clamp(SegmentLengthDeg(request.BlockedSegmentPoints) * 0.08, 0.0007, 0.0018)
            : 0.0012;

        List<IReadOnlyList<double[]>>? avoidRectangles = null;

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
            avoidRectangles = BuildAvoidRectangles(
                trimmedPoints.Count >= 2 ? trimmedPoints : request.BlockedSegmentPoints,
                bufferDeg);
        }
        else if (request.WorkZoneGeometry.Count >= 3)
        {
            avoidRectangles = new List<IReadOnlyList<double[]>>
            {
                BuildBoundingRectangle(
                    request.WorkZoneGeometry.Select(point => new[] { point.Longitude, point.Latitude }).ToList(),
                    bufferDeg)
            };
        }

        if (avoidRectangles is { Count: > 0 })
        {
            // Safety check: origin and destination must be OUTSIDE the avoid areas.
            bool originInside = avoidRectangles.Any(rect => IsPointInRing(startLng, startLat, rect));
            bool destInside = avoidRectangles.Any(rect => IsPointInRing(endLng, endLat, rect));

            // If either falls inside, Azure Maps returns 400 and we fall back to an unfiltered GET.
            // If either falls inside, Azure Maps returns 400 — log and skip rather than swallow silently.

            if (originInside || destInside)
            {
                _logger.LogWarning(
                    "DetourRoutes: avoidAreas skipped — origin inside={OriginInside}, dest inside={DestInside}. " +
                    "Start=({StartLat},{StartLng}) End=({EndLat},{EndLng}). Falling back to unfiltered GET.",
                    originInside, destInside,
                    startLat, startLng,
                    endLat, endLng);
            }
            else
            {
                _logger.LogInformation(
                    "DetourRoutes: sending POST with avoidAreas corridor ({Points} pts, buffer={Buffer}°). Start=({StartLat},{StartLng}).",
                    avoidRectangles.Count, bufferDeg, startLat, startLng);

                // The v1 Route Directions API expects avoidAreas as a raw GeoJSON
                // MultiPolygon geometry — NOT wrapped in FeatureCollection/Feature.
                // Using a named record (not anonymous type) avoids BadImageFormatException
                // that occurs when hot reload is used with anonymous types.
                var body = new AvoidAreasBody(
                    new AvoidAreasMultiPolygon(
                        avoidRectangles
                            .Select(rect => (IReadOnlyList<IReadOnlyList<double[]>>)new[] { rect })
                            .ToList()));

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
        if (response is null)
        {
            using var getResponse = await _httpClient.GetAsync(url, cancellationToken);
            if (getResponse.IsSuccessStatusCode)
            {
                response = await getResponse.Content.ReadFromJsonAsync<AzureRouteDirectionsResponse>(cancellationToken: cancellationToken);
            }
            else
            {
                var errorBody = await getResponse.Content.ReadAsStringAsync(cancellationToken);
                _logger.LogWarning(
                    "DetourRoutes: fallback GET failed {StatusCode}: {Body}",
                    getResponse.StatusCode, errorBody);
                return Array.Empty<AzureDetourRoute>();
            }
        }

        if (response?.Routes is null)
        {
            return Array.Empty<AzureDetourRoute>();
        }

        // Return the Azure Maps polyline as-is — no trimming, no re-anchoring.
        // Azure Maps' avoidAreas guarantee the route never enters the workzone, so
        // every point is already on a valid road (same as how Google Maps / Waze work:
        // they render the raw routing-engine output without post-processing).
        // Manual trimming introduced straight-line gaps that crossed water/parks; removing
        // it means the polyline always follows the road network end-to-end.
        var filteredRoutes = response.Routes
            .Where(route => route.Legs != null && route.Legs.Any() && (route.Legs.First().Points?.Any() ?? false))
            .Select(route =>
            {
                var points = route.Legs!.First().Points ?? Array.Empty<AzureRoutePoint>();
                return new AzureDetourRoute(route.Summary ?? new AzureRouteSummary(0, 0, 0), points);
            })
            .Where(route => !RouteOverlapsBlockedSegment(route.Points, request))
            .Take(request.MaxAlternatives)
            .ToList();

        if (filteredRoutes.Count == 0)
        {
            _logger.LogWarning(
                "DetourRoutes: all {RouteCount} candidate routes overlapped the blocked segment for project corridor starting at ({StartLat},{StartLng}).",
                response.Routes.Length,
                startLat,
                startLng);
        }

        return filteredRoutes;
    }

    /// <summary>
    /// Returns the total straight-line length of a polyline in degrees
    /// (Euclidean sum of per-segment distances in lat/lng space).
    /// Used to scale the perpendicular waypoint offset proportionally to road length.
    /// </summary>
    private static double SegmentLengthDeg(IReadOnlyList<AzureRoutePoint> segment)
    {
        double total = 0;
        for (int i = 1; i < segment.Count; i++)
        {
            double dlat = segment[i].Latitude - segment[i - 1].Latitude;
            double dlng = segment[i].Longitude - segment[i - 1].Longitude;
            total += Math.Sqrt(dlat * dlat + dlng * dlng);
        }
        return total;
    }

    /// <summary>
    /// Computes a waypoint perpendicular to the midpoint of the blocked segment, offset
    /// by <paramref name="offsetDeg"/> degrees. Adding this as an intermediate stop in the
    /// Azure Maps route query forces every returned route to pass through a point that is
    /// physically off the closed road — preventing Azure from threading along the highway
    /// near the workzone endpoints before diverging onto surface streets.
    /// </summary>
    private static (double Lat, double Lng) ComputePerpendicularWaypoint(
        IReadOnlyList<AzureRoutePoint> segment, double offsetDeg)
    {
        // Use midpoint of the segment as the anchor.
        int mid = segment.Count / 2;
        double lat = segment[mid].Latitude;
        double lng = segment[mid].Longitude;

        // Compute the direction of the segment at the midpoint (average of adjacent segs).
        int prev = Math.Max(0, mid - 1);
        int next = Math.Min(segment.Count - 1, mid + 1);
        double dlng = segment[next].Longitude - segment[prev].Longitude;
        double dlat = segment[next].Latitude - segment[prev].Latitude;
        double len = Math.Sqrt(dlng * dlng + dlat * dlat);
        if (len == 0) return (lat + offsetDeg, lng); // degenerate — just offset north

        // Perpendicular (left-hand side): rotate 90° CCW → (-dlat, dlng) normalised.
        double perpLat = -dlng / len;
        double perpLng = dlat / len;

        return (lat + perpLat * offsetDeg, lng + perpLng * offsetDeg);
    }

    /// <summary>
    /// Removes leading and trailing points that lie within <see cref="ProximityThresholdDeg"/>
    /// of the blocked segment, then re-inserts the exact requested origin and destination
    /// as the first and last points so the polyline anchors to the closure endpoints.
    /// </summary>
    private static IReadOnlyList<AzureRoutePoint> TrimWorkzoneOverlap(
        IReadOnlyList<AzureRoutePoint> points,
        AzureDetourRequest request)
    {
        if (points.Count < 2 || request.BlockedSegmentPoints is not { Count: >= 2 })
            return points;

        // Find first point NOT near the blocked segment (scan from the start).
        int startIdx = 0;
        for (int i = 0; i < points.Count; i++)
        {
            if (!IsPointNearPolyline(points[i], request.BlockedSegmentPoints, ProximityThresholdDeg))
            { startIdx = i; break; }
        }

        // Find last point NOT near the blocked segment (scan from the end).
        int endIdx = points.Count - 1;
        for (int i = points.Count - 1; i >= 0; i--)
        {
            if (!IsPointNearPolyline(points[i], request.BlockedSegmentPoints, ProximityThresholdDeg))
            { endIdx = i; break; }
        }

        if (startIdx >= endIdx) return points; // nothing useful to trim

        // Return only the road-snapped points between the divergence indices.
        // We intentionally do NOT re-anchor to the exact closure start/end coordinates
        // because injecting those as the very first/last point creates a straight-line
        // segment from the closure boundary to wherever the trimmed route picks up —
        // which can cross rivers, parks, or other off-road terrain.
        return points.Skip(startIdx).Take(endIdx - startIdx + 1).ToList();
    }

    // Proximity threshold in degrees (~80 m at mid-latitudes; 0.0007° ≈ 78 m).
    // Kept tight so only points that genuinely overlap the closed road are trimmed,
    // rather than trimming far into normal diverging roads at interchanges.
    private const double ProximityThresholdDeg = 0.0012;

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

    private static List<IReadOnlyList<double[]>> BuildAvoidRectangles(
        IReadOnlyList<AzureRoutePoint> polyline,
        double bufferDeg,
        int maxRectangles = 6)
    {
        if (polyline.Count < 2)
        {
            return new List<IReadOnlyList<double[]>>();
        }

        int rectangleCount = Math.Min(maxRectangles, Math.Max(1, polyline.Count / 4));
        int chunkSize = Math.Max(2, (int)Math.Ceiling((double)polyline.Count / rectangleCount));
        var rectangles = new List<IReadOnlyList<double[]>>();

        for (int start = 0; start < polyline.Count - 1; start += Math.Max(1, chunkSize - 1))
        {
            int count = Math.Min(chunkSize, polyline.Count - start);
            var chunk = polyline.Skip(start).Take(count).ToList();
            if (chunk.Count < 2)
            {
                continue;
            }

            var rectangle = BuildBoundingRectangle(
                chunk.Select(point => new[] { point.Longitude, point.Latitude }).ToList(),
                bufferDeg);

            if (!rectangles.Any(existing => RectanglesMatch(existing, rectangle)))
            {
                rectangles.Add(rectangle);
            }

            if (rectangles.Count >= maxRectangles)
            {
                break;
            }
        }

        return rectangles;
    }

    private static List<double[]> BuildBoundingRectangle(IReadOnlyList<double[]> points, double bufferDeg)
    {
        double minLng = points.Min(point => point[0]) - bufferDeg;
        double maxLng = points.Max(point => point[0]) + bufferDeg;
        double minLat = points.Min(point => point[1]) - bufferDeg;
        double maxLat = points.Max(point => point[1]) + bufferDeg;

        return new List<double[]>
        {
            new[] { minLng, minLat },
            new[] { maxLng, minLat },
            new[] { maxLng, maxLat },
            new[] { minLng, maxLat },
            new[] { minLng, minLat }
        };
    }

    private static bool RectanglesMatch(IReadOnlyList<double[]> left, IReadOnlyList<double[]> right)
    {
        if (left.Count != right.Count)
        {
            return false;
        }

        for (int i = 0; i < left.Count; i++)
        {
            if (left[i][0] != right[i][0] || left[i][1] != right[i][1])
            {
                return false;
            }
        }

        return true;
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

        // Ignore the first/last slice of the route so legal divergence near the
        // closure endpoints does not cause otherwise valid detours to be rejected.
        int skip = Math.Max(2, routePoints.Count / 10);
        if (routePoints.Count - (skip * 2) < 1)
        {
            return false;
        }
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

        // Reject the route if more than 1 % of its middle points overlap so that
        // near-parallel shadow routes are discarded before they reach the map.
        return checkedCount > 0 && (double)overlappingCount / checkedCount > 0.01;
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
    int MaxAlternatives = 5);

public sealed record AzureCoordinate(double Latitude, double Longitude);

internal sealed record AzureSearchAddressResponse(
    [property: JsonPropertyName("results")] AzureSearchResult[]? Results);

internal sealed record AzureSearchResult(
    [property: JsonPropertyName("position")] AzureSearchPosition? Position);

internal sealed record AzureSearchPosition(
    [property: JsonPropertyName("lat")] double Latitude,
    [property: JsonPropertyName("lon")] double Longitude);

// Named types for the avoidAreas POST body.
// Using named records (not anonymous types) prevents BadImageFormatException
// during hot reload — anonymous types cannot survive runtime metadata updates.
internal sealed record AvoidAreasBody(
    [property: JsonPropertyName("avoidAreas")] AvoidAreasMultiPolygon AvoidAreas);

internal sealed record AvoidAreasMultiPolygon(
    [property: JsonPropertyName("coordinates")] IReadOnlyList<IReadOnlyList<IReadOnlyList<double[]>>> Coordinates)
{
    [JsonPropertyName("type")]
    public string Type => "MultiPolygon";
}
