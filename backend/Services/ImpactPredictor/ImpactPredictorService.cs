using System.Net.Http.Json;
using System.Text.Json;
using RoadworkPlanner.Api.Features.Projects;

namespace RoadworkPlanner.Api.Services.ImpactPredictor;

public sealed class ImpactPredictorService
{
    private readonly HttpClient _httpClient;
    private readonly ImpactPredictorOptions _options;
    private readonly ILogger<ImpactPredictorService> _logger;

    public ImpactPredictorService(
        HttpClient httpClient,
        ImpactPredictorOptions options,
        ILogger<ImpactPredictorService> logger)
    {
        _httpClient = httpClient;
        _options = options;
        _logger = logger;
    }

    /// <summary>
    /// Calls the Azure ML impact predictor endpoint using project data and returns
    /// enriched fields to be persisted on the project record.
    /// Returns null if the endpoint is not configured or the call fails.
    /// </summary>
    public async Task<ImpactPredictorOutput?> PredictAsync(
        UpsertRoadworkProjectRequest project,
        CancellationToken cancellationToken = default)
    {
        if (!_options.IsConfigured)
        {
            _logger.LogWarning("ImpactPredictor endpoint is not configured. Skipping prediction.");
            return null;
        }

        var headLat = project.HeadLat ?? project.Lat;
        var headLng = project.HeadLng ?? project.Lng;
        var tailLat = project.TailLat ?? project.Lat;
        var tailLng = project.TailLng ?? project.Lng;

        // Derive duration from dates for the roadwork details string
        var durationDescription = BuildDurationDescription(project.StartDate, project.EndDate);
        var roadworkDetails = string.IsNullOrWhiteSpace(durationDescription)
            ? project.Description
            : $"{project.Description} {durationDescription}";

        // Format dates to ISO 8601 — the endpoint expects UTC strings
        var startTime = FormatDateIso(project.StartDate);
        var endTime = FormatDateIso(project.EndDate);

        var request = new ImpactPredictorRequest(
            HeadLatLong: $"{headLat:0.######},{headLng:0.######}",
            TailLatLong: $"{tailLat:0.######},{tailLng:0.######}",
            RoadworkDetails: roadworkDetails,
            ApiKey: _options.AzureMapsKey,
            StartTime: startTime,
            EndTime: endTime,
            ClosureHeadLatLong: $"{headLat:0.######},{headLng:0.######}",
            ClosureTailLatLong: $"{tailLat:0.######},{tailLng:0.######}");

        await WriteLogAsync("REQUEST", JsonSerializer.Serialize(request), cancellationToken);

        try
        {
            using var httpRequest = new HttpRequestMessage(HttpMethod.Post, _options.EndpointUrl)
            {
                Content = JsonContent.Create(request),
                Headers = { { "Authorization", $"Bearer {_options.ApiKey}" } }
            };
            httpRequest.Content.Headers.ContentType!.MediaType = "application/json";

            using var response = await _httpClient.SendAsync(httpRequest, cancellationToken);

            if (!response.IsSuccessStatusCode)
            {
                var errorBody = await response.Content.ReadAsStringAsync(cancellationToken);
                _logger.LogWarning(
                    "ImpactPredictor returned {StatusCode}: {Body}",
                    (int)response.StatusCode, errorBody);
                return null;
            }

            // The endpoint may return an array [ {...} ] or a single object { ... }
            var rawJson = await response.Content.ReadAsStringAsync(cancellationToken);
            await WriteLogAsync("RESPONSE", rawJson, cancellationToken);
            using var doc = JsonDocument.Parse(rawJson);

            ImpactPredictorOutput? output = null;
            if (doc.RootElement.ValueKind == JsonValueKind.Array)
            {
                output = JsonSerializer.Deserialize<ImpactPredictorResponse[]>(rawJson)
                    ?.FirstOrDefault()?.Output;
            }
            else if (doc.RootElement.ValueKind == JsonValueKind.Object)
            {
                // Try { "result": { ... } } envelope first (current endpoint shape)
                if (doc.RootElement.TryGetProperty("result", out _))
                {
                    output = JsonSerializer.Deserialize<ImpactPredictorResultEnvelope>(rawJson)?.Result;
                }
                // Fall back to { "output": { ... } } legacy shape
                else
                {
                    output = JsonSerializer.Deserialize<ImpactPredictorResponse>(rawJson)?.Output;
                }
            }

            if (output is null)
            {
                _logger.LogWarning("ImpactPredictor returned an empty or unrecognised response: {Json}", rawJson);
            }
            return output;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            _logger.LogError(ex, "Failed to call ImpactPredictor endpoint.");
            return null;
        }
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private static string BuildDurationDescription(string startDate, string endDate)
    {
        if (!DateTime.TryParse(startDate, out var start) ||
            !DateTime.TryParse(endDate, out var end))
        {
            return string.Empty;
        }

        var hours = (end - start).TotalHours;
        return hours > 0
            ? $"Expected duration: {hours:0} hours."
            : string.Empty;
    }

    private static async Task WriteLogAsync(string label, string json, CancellationToken ct)
    {
        var logPath = Path.Combine(AppContext.BaseDirectory, "impact-predictor.log");
        var entry = $"[{DateTime.UtcNow:yyyy-MM-dd HH:mm:ss.fff}Z] [{label}]{Environment.NewLine}{json}{Environment.NewLine}{new string('-', 80)}{Environment.NewLine}";
        await using var stream = new FileStream(
            logPath,
            FileMode.Append,
            FileAccess.Write,
            FileShare.ReadWrite,
            bufferSize: 4096,
            useAsync: true);
        await using var writer = new StreamWriter(stream);
        await writer.WriteAsync(entry);
    }

    private static string FormatDateIso(string date)
    {
        if (DateTime.TryParse(date, out var parsed))
        {
            return parsed.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ");
        }
        return date;
    }
}
