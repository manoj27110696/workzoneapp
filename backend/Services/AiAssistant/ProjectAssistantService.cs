using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using RoadworkPlanner.Api.Features.Projects;

namespace RoadworkPlanner.Api.Services.AiAssistant;

public sealed class ProjectAssistantService
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = false
    };

    private readonly HttpClient _httpClient;
    private readonly AzureOpenAiOptions _options;
    private readonly ILogger<ProjectAssistantService> _logger;

    public ProjectAssistantService(
        HttpClient httpClient,
        AzureOpenAiOptions options,
        ILogger<ProjectAssistantService> logger)
    {
        _httpClient = httpClient;
        _options = options;
        _logger = logger;
    }

    public bool IsConfigured => _options.IsConfigured;

    public async Task<ProjectAssistantResponse?> GenerateAsync(
        RoadworkProjectDto project,
        ProjectAssistantRequest request,
        CancellationToken cancellationToken = default)
    {
        if (!_options.IsConfigured)
        {
            _logger.LogWarning("Azure OpenAI is not configured. Skipping project assistant generation.");
            return null;
        }

        var mode = NormalizeMode(request.Mode);
        var messages = BuildMessages(project, request, mode);
        var body = new
        {
            messages,
            temperature = 0.2,
            max_tokens = 700
        };

        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, _options.ChatCompletionsUrl)
        {
            Content = new StringContent(JsonSerializer.Serialize(body, JsonOptions), Encoding.UTF8, "application/json")
        };
        httpRequest.Headers.Add("api-key", _options.ApiKey);
        httpRequest.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        try
        {
            using var response = await _httpClient.SendAsync(httpRequest, cancellationToken);
            var raw = await response.Content.ReadAsStringAsync(cancellationToken);

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("ProjectAssistant returned {StatusCode}: {Body}", (int)response.StatusCode, raw);
                return null;
            }

            var content = ExtractContent(raw);
            if (string.IsNullOrWhiteSpace(content))
            {
                _logger.LogWarning("ProjectAssistant returned no content.");
                return null;
            }

            var parsed = DeserializeAssistantResponse(content, mode);
            return parsed with { GeneratedAt = DateTimeOffset.UtcNow.ToString("O") };
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            _logger.LogError(ex, "Failed to generate project assistant response.");
            return null;
        }
    }

    private static string NormalizeMode(string? mode)
    {
        return string.IsNullOrWhiteSpace(mode) ? "copilot" : mode.Trim().ToLowerInvariant();
    }

    private static object[] BuildMessages(RoadworkProjectDto project, ProjectAssistantRequest request, string mode)
    {
        var systemPrompt = mode switch
        {
            "map" => """
                You are an ODOT map explainer. Summarize what a planner should notice first in the current map view.
                Return JSON only with keys: title, summary, items, recommendation.
                items must be an array of short spatial observations or route differences.
                recommendation should be a short planner action if warranted.
                """,
            "explain" => """
                You are an ODOT planner assistant. Explain route choices and project impacts clearly and concisely.
                Return JSON only with keys: title, summary, items, recommendation.
                items must be an array of short actionable bullets.
                """,
            "comms" => """
                You are an ODOT communications specialist. Draft clear public-facing transportation notices.
                Return JSON only with keys: title, summary, residentNotice, smsAlert, webBanner, socialPost.
                Keep smsAlert under 280 characters and webBanner under 140 characters.
                """,
            "compare" => """
                You are an ODOT operations advisor comparing roadwork options.
                Return JSON only with keys: title, summary, recommendation, pros, cons, items.
                pros, cons, and items must each be arrays of concise strings.
                """,
            _ => """
                You are an ODOT planner copilot. Answer questions about a selected roadwork project using only the supplied data.
                Return JSON only with keys: title, summary, answer, bulletPoints, followUpSuggestions.
                bulletPoints and followUpSuggestions must be arrays of concise strings.
                """
        };

        var facts = new
        {
            project.Id,
            project.ProjectName,
            project.Description,
            project.Location,
            project.RoadSegment,
            project.StartDate,
            project.EndDate,
            project.ImpactLevel,
            project.Status,
            project.CongestionWindows,
            project.DetourSuggestions,
            project.ImpactSummary,
            project.PublicNotice,
            Weather = (string?)null,
            StartRoutes = project.Detours?.StartRoutes?.Select(route => new
            {
                route.Label,
                route.DelayMin,
                route.TotalMin
            }),
            EndRoutes = project.Detours?.EndRoutes?.Select(route => new
            {
                route.Label,
                route.DelayMin,
                route.TotalMin
            })
        };

        var userPrompt = mode switch
        {
            "map" => $$"""
                Explain the current map view for the selected roadwork project.
                Focus on likely impact areas, meaningful differences between visible detours, and what a planner should notice first.

                MAP VIEW CONTEXT:
                {{request.Question ?? "Explain the current map view with the active route overlays and work-zone markers."}}

                PROJECT FACTS:
                {{JsonSerializer.Serialize(facts, JsonOptions)}}
                """,
            "explain" => $$"""
                Explain the selected project's impact level and the recommended detours.
                Focus on route choice, likely disruption, and one or two operational watchouts.

                PROJECT FACTS:
                {{JsonSerializer.Serialize(facts, JsonOptions)}}
                """,
            "comms" => $$"""
                Create a communications pack for this project.
                Use practical, public-friendly transportation language and avoid jargon.

                PROJECT FACTS:
                {{JsonSerializer.Serialize(facts, JsonOptions)}}
                """,
            "compare" => $$"""
                Compare the current project plan against this alternative scenario:
                {{request.Scenario ?? "Compare the current closure plan with an overnight closure alternative."}}

                PROJECT FACTS:
                {{JsonSerializer.Serialize(facts, JsonOptions)}}
                """,
            _ => $$"""
                Answer this planner question about the selected project:
                {{request.Question ?? "Summarize the key planning considerations for this project."}}

                PROJECT FACTS:
                {{JsonSerializer.Serialize(facts, JsonOptions)}}
                """
        };

        return
        [
            new { role = "system", content = systemPrompt },
            new { role = "user", content = userPrompt }
        ];
    }

    private static string? ExtractContent(string rawResponse)
    {
        using var doc = JsonDocument.Parse(rawResponse);
        if (!doc.RootElement.TryGetProperty("choices", out var choices) ||
            choices.ValueKind != JsonValueKind.Array ||
            choices.GetArrayLength() == 0)
        {
            return null;
        }

        var message = choices[0].GetProperty("message");
        if (!message.TryGetProperty("content", out var content))
        {
            return null;
        }

        return content.ValueKind switch
        {
            JsonValueKind.String => content.GetString(),
            JsonValueKind.Array => string.Concat(content.EnumerateArray()
                .Select(item => item.TryGetProperty("text", out var text) ? text.GetString() : null)
                .Where(text => !string.IsNullOrWhiteSpace(text))),
            _ => null
        };
    }

    private static ProjectAssistantResponse DeserializeAssistantResponse(string content, string mode)
    {
        var cleaned = content.Trim();
        if (cleaned.StartsWith("```", StringComparison.Ordinal))
        {
            cleaned = cleaned.Trim('`').Trim();
            if (cleaned.StartsWith("json", StringComparison.OrdinalIgnoreCase))
            {
                cleaned = cleaned[4..].Trim();
            }
        }

        using var doc = JsonDocument.Parse(cleaned);
        var root = doc.RootElement;

        return new ProjectAssistantResponse(
            Mode: mode,
            Title: GetString(root, "title") ?? DefaultTitle(mode),
            Summary: GetString(root, "summary"),
            Answer: GetString(root, "answer"),
            Items: GetStringArray(root, "items"),
            BulletPoints: GetStringArray(root, "bulletPoints"),
            FollowUpSuggestions: GetStringArray(root, "followUpSuggestions"),
            ResidentNotice: GetString(root, "residentNotice"),
            SmsAlert: GetString(root, "smsAlert"),
            WebBanner: GetString(root, "webBanner"),
            SocialPost: GetString(root, "socialPost"),
            Recommendation: GetString(root, "recommendation"),
            Pros: GetStringArray(root, "pros"),
            Cons: GetStringArray(root, "cons"),
            GeneratedAt: string.Empty
        );
    }

    private static string DefaultTitle(string mode) => mode switch
    {
        "map" => "AI Map Insights",
        "explain" => "AI Detour Explanation",
        "comms" => "AI Communications Pack",
        "compare" => "AI Scenario Comparison",
        _ => "Planner Copilot"
    };

    private static string? GetString(JsonElement root, string propertyName)
    {
        return root.TryGetProperty(propertyName, out var property) && property.ValueKind == JsonValueKind.String
            ? property.GetString()
            : null;
    }

    private static IReadOnlyList<string>? GetStringArray(JsonElement root, string propertyName)
    {
        if (!root.TryGetProperty(propertyName, out var property) || property.ValueKind != JsonValueKind.Array)
        {
            return null;
        }

        return property.EnumerateArray()
            .Where(item => item.ValueKind == JsonValueKind.String)
            .Select(item => item.GetString())
            .Where(text => !string.IsNullOrWhiteSpace(text))
            .Cast<string>()
            .ToList();
    }
}
