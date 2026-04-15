namespace RoadworkPlanner.Api.Services.AiAssistant;

public sealed class AzureOpenAiOptions
{
    public string Endpoint { get; init; } = string.Empty;
    public string Deployment { get; init; } = string.Empty;
    public string ApiVersion { get; init; } = "2025-01-01-preview";
    public string ApiKey { get; init; } = string.Empty;

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(Endpoint) &&
        !string.IsNullOrWhiteSpace(Deployment) &&
        !string.IsNullOrWhiteSpace(ApiKey);

    public string ChatCompletionsUrl =>
        $"{Endpoint.TrimEnd('/')}/openai/deployments/{Deployment}/chat/completions?api-version={ApiVersion}";
}
