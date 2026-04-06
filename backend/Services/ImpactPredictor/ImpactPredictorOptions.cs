namespace RoadworkPlanner.Api.Services.ImpactPredictor;

public sealed class ImpactPredictorOptions
{
    public string? EndpointUrl { get; init; }
    public string? ApiKey { get; init; }
    public string AzureMapsKey { get; init; } = string.Empty;

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(EndpointUrl) && !string.IsNullOrWhiteSpace(ApiKey);
}
