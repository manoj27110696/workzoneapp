namespace RoadworkPlanner.Api.Services.AiAssistant;

public sealed record ProjectAssistantRequest(
    string ProjectId,
    string Mode,
    string? Question,
    string? Scenario);

public sealed record ProjectAssistantResponse(
    string Mode,
    string Title,
    string? Summary,
    string? Answer,
    IReadOnlyList<string>? Items,
    IReadOnlyList<string>? BulletPoints,
    IReadOnlyList<string>? FollowUpSuggestions,
    string? ResidentNotice,
    string? SmsAlert,
    string? WebBanner,
    string? SocialPost,
    string? Recommendation,
    IReadOnlyList<string>? Pros,
    IReadOnlyList<string>? Cons,
    string GeneratedAt);
