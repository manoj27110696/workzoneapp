using System.Linq;
using System.Text;
using DotNetEnv;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using RoadworkPlanner.Api.Data;
using RoadworkPlanner.Api.Features.Auth;
using RoadworkPlanner.Api.Features.Projects;
using RoadworkPlanner.Api.Services.AiAssistant;
using RoadworkPlanner.Api.Services.AzureMaps;
using RoadworkPlanner.Api.Services.ImpactPredictor;




// --- Detour endpoint types and handler ---

// Move this class to the end of the file, after all top-level statements

var envCandidates = new[]
{
    Path.Combine(Directory.GetCurrentDirectory(), ".env"),
    Path.Combine(Directory.GetCurrentDirectory(), "backend", ".env"),
    Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), "..", ".env")),
    Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), "..", "backend", ".env"))
}
.Where(File.Exists)
.Distinct(StringComparer.OrdinalIgnoreCase)
.ToList();

if (envCandidates.Count > 0)
{
    foreach (var envPath in envCandidates)
    {
        Env.Load(envPath);
    }
}
else
{
    Env.Load();
}

var builder = WebApplication.CreateBuilder(args);

var azureMapsOptions = new AzureMapsOptions
{
    SubscriptionKey = builder.Configuration["AZURE_MAPS_KEY"]
        ?? Environment.GetEnvironmentVariable("AZURE_MAPS_KEY")
        ?? string.Empty
};

var databaseOptions = new DatabaseOptions
{
    Provider = Environment.GetEnvironmentVariable("ROADWORK_DB_PROVIDER") ?? "Sqlite",
    ConnectionString = Environment.GetEnvironmentVariable("ROADWORK_DB_CONNECTION") ?? "Data Source=roadwork.db"
};

builder.Services.AddSingleton(databaseOptions);
builder.Services.AddSingleton<IDbConnectionFactory, DbConnectionFactory>();
builder.Services.AddScoped<IRoadworkProjectsRepository, DapperRoadworkProjectsRepository>();
builder.Services.AddScoped<IAuthRepository, SqlAuthRepository>();
builder.Services.AddSingleton<JwtTokenService>();

// JWT Authentication
var jwtSecret = builder.Configuration["Jwt:Secret"]
    ?? Environment.GetEnvironmentVariable("JWT_SECRET")
    ?? throw new InvalidOperationException("JWT_SECRET is not configured.");

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = "RoadworkPlanner",
            ValidAudience = "RoadworkPlannerApp",
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret))
        };
    });

builder.Services.AddAuthorization();

builder.Services.AddCors(options =>
{
    options.AddPolicy("Frontend", policy =>
    {
        policy.WithOrigins(
                "http://localhost:4200",
                "https://localhost:4200"
            )
            .AllowAnyHeader()
            .AllowAnyMethod();
    });
});

builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<RoadworkPlanner.Api.GlobalExceptionHandler>();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();
builder.Services.AddSingleton(azureMapsOptions);
builder.Services.AddHttpClient<AzureMapsRoutingService>();

var azureOpenAiOptions = new AzureOpenAiOptions
{
    Endpoint = Environment.GetEnvironmentVariable("AZURE_OPENAI_ENDPOINT") ?? string.Empty,
    Deployment = Environment.GetEnvironmentVariable("AZURE_OPENAI_DEPLOYMENT") ?? string.Empty,
    ApiVersion = Environment.GetEnvironmentVariable("AZURE_OPENAI_API_VERSION") ?? "2025-01-01-preview",
    ApiKey = Environment.GetEnvironmentVariable("AZURE_OPENAI_API_KEY") ?? string.Empty
};
builder.Services.AddSingleton(azureOpenAiOptions);
builder.Services.AddHttpClient<ProjectAssistantService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(60);
});

// Impact Predictor (Azure ML)
var impactPredictorOptions = new ImpactPredictorOptions
{
    EndpointUrl = Environment.GetEnvironmentVariable("IMPACT_PREDICTOR_URL"),
    ApiKey = Environment.GetEnvironmentVariable("IMPACT_PREDICTOR_KEY"),
    AzureMapsKey = Environment.GetEnvironmentVariable("AZURE_MAPS_KEY") ?? string.Empty
};
builder.Services.AddSingleton(impactPredictorOptions);
builder.Services.AddHttpClient<ImpactPredictorService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(120);
});

builder.Services.AddHealthChecks()
    .AddCheck<RoadworkPlanner.Api.SqliteHealthCheck>("database", tags: ["ready"]);

var app = builder.Build();

if (string.IsNullOrWhiteSpace(azureMapsOptions.SubscriptionKey))
{
    app.Logger.LogWarning("AZURE_MAPS_KEY is not configured. Segment and detour automation endpoints will return 503 until configured.");
}
if (!azureOpenAiOptions.IsConfigured)
{
    app.Logger.LogWarning("Azure OpenAI is not configured. AI assistant endpoints will return 503 until configured.");
}

app.UseExceptionHandler();

app.UseSwagger();
app.UseSwaggerUI();

app.UseCors("Frontend");
app.UseAuthentication();
app.UseAuthorization();

app.MapHealthChecks("/health", new Microsoft.AspNetCore.Diagnostics.HealthChecks.HealthCheckOptions
{
    ResponseWriter = WriteHealthCheckResponse
});
app.MapHealthChecks("/ready", new Microsoft.AspNetCore.Diagnostics.HealthChecks.HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready"),
    ResponseWriter = WriteHealthCheckResponse
});

using (var scope = app.Services.CreateScope())
{
    var repository = scope.ServiceProvider.GetRequiredService<IRoadworkProjectsRepository>();
    await repository.InitializeAsync();

    var authRepo = scope.ServiceProvider.GetRequiredService<IAuthRepository>();
    await authRepo.InitializeAsync();
}

// ── Auth endpoints ──────────────────────────────────────────────────────────
var authGroup = app.MapGroup("/api/auth").WithTags("Auth");

authGroup.MapPost("/login", async Task<IResult> (
    LoginRequest request,
    IAuthRepository authRepo,
    JwtTokenService jwtService,
    CancellationToken cancellationToken) =>
{
    if (string.IsNullOrWhiteSpace(request.Email) || string.IsNullOrWhiteSpace(request.Password))
        return TypedResults.BadRequest("Email and password are required.");

    var user = await authRepo.GetUserByEmailAsync(request.Email, cancellationToken);
    if (user is null || !BCrypt.Net.BCrypt.Verify(request.Password, user.PasswordHash))
        return TypedResults.Unauthorized();

    var role = await authRepo.GetUserRoleAsync(user.Id, cancellationToken) ?? string.Empty;

    var redirectUrl = role switch
    {
        "ODOT Planners" => "/planner",
        "District Manager" => "/planner",
        "Communication Team" => "/planner",
        _ => "/login"
    };

    var token = jwtService.Generate(user, role);

    return TypedResults.Ok(new LoginResponse(
        token,
        user.Email,
        user.FirstName,
        user.LastName,
        role,
        redirectUrl));
})
.WithName("Login")
.WithSummary("Authenticate a user and return a JWT token")
.AllowAnonymous();

var projectGroup = app.MapGroup("/api/projects").WithTags("Projects");

var segmentGroup = projectGroup.MapGroup("/segments");
segmentGroup.MapPost("/resolve", HandleResolveRoadSegment)
    .WithName("ResolveRoadSegment")
    .WithSummary("Generate a segment polyline using Azure Maps");
segmentGroup.MapPost("/resolve-by-query", HandleResolveRoadSegmentByQuery)
    .WithName("ResolveRoadSegmentByQuery")
    .WithSummary("Generate a segment polyline by searching for start and end queries");
segmentGroup.MapPost("/detours", HandleGenerateDetour)
    .WithName("GenerateDetour")
    .WithSummary("Calculate detour alternatives around a work zone");

projectGroup.MapGet("/", async (IRoadworkProjectsRepository repository, CancellationToken cancellationToken) =>
    {
        var projects = await repository.GetAllAsync(cancellationToken);
        return TypedResults.Ok(projects);
    })
    .WithName("GetProjects")
    .WithSummary("Get all roadwork projects");

projectGroup.MapGet("/{id}", async Task<IResult>
    (string id, IRoadworkProjectsRepository repository, CancellationToken cancellationToken) =>
    {
        var project = await repository.GetByIdAsync(id, cancellationToken);
        return project is null ? TypedResults.NotFound() : TypedResults.Ok(project);
    })
    .WithName("GetProjectById")
    .WithSummary("Get roadwork project by id");

projectGroup.MapPost("/", async Task<IResult>
    (UpsertRoadworkProjectRequest request, IRoadworkProjectsRepository repository, ImpactPredictorService impactPredictor, AzureMapsRoutingService routingService, CancellationToken cancellationToken) =>
    {
        var validationErrors = RoadworkProjectValidator.Validate(request);
        if (validationErrors.Count > 0)
            return TypedResults.ValidationProblem(
                validationErrors.GroupBy(e => e.Field).ToDictionary(g => g.Key, g => g.Select(e => e.Message).ToArray()));

        request = await EnrichWithImpactPrediction(request, impactPredictor, cancellationToken);
        request = await EnrichWithRoutePath(request, routingService, cancellationToken);
        var created = await repository.CreateAsync(request, cancellationToken);
        return TypedResults.Created($"/api/projects/{created.Id}", created);
    })
    .WithName("CreateProject")
    .WithSummary("Create a roadwork project");

projectGroup.MapPut("/{id}", async Task<IResult>
    (string id, UpsertRoadworkProjectRequest request, IRoadworkProjectsRepository repository, ImpactPredictorService impactPredictor, AzureMapsRoutingService routingService, CancellationToken cancellationToken) =>
    {
        var validationErrors = RoadworkProjectValidator.Validate(request);
        if (validationErrors.Count > 0)
            return TypedResults.ValidationProblem(
                validationErrors.GroupBy(e => e.Field).ToDictionary(g => g.Key, g => g.Select(e => e.Message).ToArray()));

        request = await EnrichWithImpactPrediction(request, impactPredictor, cancellationToken);
        request = await EnrichWithRoutePath(request, routingService, cancellationToken);
        var updated = await repository.UpdateAsync(id, request, cancellationToken);
        return updated is null ? TypedResults.NotFound() : TypedResults.Ok(updated);
    })
    .WithName("UpdateProject")
    .WithSummary("Update a roadwork project");

projectGroup.MapDelete("/{id}", async Task<IResult>
    (string id, IRoadworkProjectsRepository repository, CancellationToken cancellationToken) =>
    {
        var deleted = await repository.DeleteAsync(id, cancellationToken);
        return deleted ? TypedResults.NoContent() : TypedResults.NotFound();
    })
    .WithName("DeleteProject")
    .WithSummary("Delete a roadwork project");

// ── Impact Predictor test endpoint ───────────────────────────────────────────
var app2 = app.MapGroup("/api/impact-predictor").WithTags("Impact Predictor");

app2.MapPost("/predict", async Task<IResult>
    (ImpactPredictorRequest request, ImpactPredictorService impactPredictor, CancellationToken cancellationToken) =>
    {
        // Build a minimal UpsertRoadworkProjectRequest from the raw predictor fields
        var parts = request.HeadLatLong.Split(',');
        var headLat = parts.Length > 0 && double.TryParse(parts[0], out var hl) ? hl : 0;
        var headLng = parts.Length > 1 && double.TryParse(parts[1], out var hln) ? hln : 0;
        var tailParts = request.TailLatLong.Split(',');
        var tailLat = tailParts.Length > 0 && double.TryParse(tailParts[0], out var tl) ? tl : 0;
        var tailLng = tailParts.Length > 1 && double.TryParse(tailParts[1], out var tln) ? tln : 0;

        var projectRequest = new UpsertRoadworkProjectRequest(
            Id: null,
            ProjectName: "Test",
            Description: request.RoadworkDetails,
            Location: string.Empty,
            Lat: headLat, Lng: headLng,
            HeadLat: headLat, HeadLng: headLng,
            TailLat: tailLat, TailLng: tailLng,
            RoadSegment: string.Empty,
            StartDate: request.StartTime,
            EndDate: request.EndTime,
            ImpactLevel: null, EstimatedDailyTraffic: null,
            Status: "planned",
            CongestionWindows: null, DetourSuggestions: null,
            ImpactSummary: null, PublicNotice: null,
            CreatedAt: null);

        var output = await impactPredictor.PredictAsync(projectRequest, cancellationToken);
        return output is null
            ? TypedResults.Problem("Impact predictor returned no output. Check that IMPACT_PREDICTOR_URL and IMPACT_PREDICTOR_KEY are configured.", statusCode: 503)
            : TypedResults.Ok(output);
    })
    .WithName("PredictImpact")
    .WithSummary("Test the Azure ML impact predictor directly")
    .WithDescription("Calls the Azure ML scoring endpoint with the supplied coordinates and returns the raw impact prediction output.");

var aiGroup = app.MapGroup("/api/ai").WithTags("AI");

aiGroup.MapPost("/project-assistant", async Task<IResult> (
    ProjectAssistantRequest request,
    IRoadworkProjectsRepository repository,
    ProjectAssistantService assistantService,
    CancellationToken cancellationToken) =>
{
    if (!assistantService.IsConfigured)
    {
        return TypedResults.Problem(
            title: "Azure OpenAI is not configured",
            detail: "Set AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT, AZURE_OPENAI_API_VERSION, and AZURE_OPENAI_API_KEY in your environment or .env file.",
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    if (string.IsNullOrWhiteSpace(request.ProjectId) || string.IsNullOrWhiteSpace(request.Mode))
    {
        return TypedResults.BadRequest("projectId and mode are required.");
    }

    var project = await repository.GetByIdAsync(request.ProjectId, cancellationToken);
    if (project is null)
    {
        return TypedResults.NotFound();
    }

    var response = await assistantService.GenerateAsync(project, request, cancellationToken);
    return response is null
        ? TypedResults.Problem("The AI assistant could not generate a response.", statusCode: StatusCodes.Status502BadGateway)
        : TypedResults.Ok(response);
})
.WithName("ProjectAssistant")
.WithSummary("Generate project-specific AI assistance for explanations, communications, comparison, and copilot Q&A");


static async Task<UpsertRoadworkProjectRequest> EnrichWithImpactPrediction(
    UpsertRoadworkProjectRequest request,
    ImpactPredictorService impactPredictor,
    CancellationToken cancellationToken)
{
    var prediction = await impactPredictor.PredictAsync(request, cancellationToken);
    if (prediction is null) return request;

    // Build detour suggestion labels from the start routes returned by the predictor
    var detourSuggestions = prediction.Detours?.StartRoutes
        ?.Select(r => r.Label)
        .ToList() as IReadOnlyList<string>
        ?? request.DetourSuggestions
        ?? [];

    // Score 1-3 → Low, 4-6 → Medium, 7-10 → High
    var impactLevel = int.TryParse(prediction.Score, out var score)
        ? score switch { <= 3 => "Low", <= 6 => "Medium", _ => "High" }
        : request.ImpactLevel;

    // Build impact summary and public notice from prediction fields
    var impactSummary = prediction.ImpactBrief ?? request.ImpactSummary;

    var publicNoticeLines = new List<string>();
    if (!string.IsNullOrWhiteSpace(prediction.ImpactBrief)) publicNoticeLines.Add(prediction.ImpactBrief);
    if (!string.IsNullOrWhiteSpace(prediction.Recommendation)) publicNoticeLines.Add($"Recommendation: {prediction.Recommendation}");
    if (!string.IsNullOrWhiteSpace(prediction.TrendWarning)) publicNoticeLines.Add($"Trend: {prediction.TrendWarning}");
    if (!string.IsNullOrWhiteSpace(prediction.SafetyWarning)) publicNoticeLines.Add($"Safety: {prediction.SafetyWarning}");
    if (prediction.Weather is not null) publicNoticeLines.Add($"Weather: {prediction.Weather.Condition}");
    var publicNotice = publicNoticeLines.Count > 0
        ? string.Join(" ", publicNoticeLines)
        : request.PublicNotice;

    // Derive congestion windows from the ML time_window field,
    // merged with any windows the user already entered manually.
    var congestionWindows = BuildCongestionWindows(
        prediction.TimeWindow,
        request.CongestionWindows);

    return request with
    {
        ImpactLevel = impactLevel,
        CongestionWindows = congestionWindows,
        DetourSuggestions = detourSuggestions,
        ImpactSummary = impactSummary,
        PublicNotice = publicNotice,
        Detours = prediction.Detours,
        ClosurePolygon = prediction.ClosurePolygon
    };
}

static async Task<UpsertRoadworkProjectRequest> EnrichWithRoutePath(
    UpsertRoadworkProjectRequest request,
    AzureMapsRoutingService routingService,
    CancellationToken cancellationToken)
{
    // Skip if already populated or coords are missing
    if (request.RoutePath is { Count: > 1 }) return request;
    if (request.HeadLat is not { } headLat || request.HeadLng is not { } headLng) return request;
    if (request.TailLat is not { } tailLat || request.TailLng is not { } tailLng) return request;

    try
    {
        var pts = await routingService.GetRoutePointsAsync(headLat, headLng, tailLat, tailLng, cancellationToken);
        if (pts.Count > 1)
        {
            // Store as [lng, lat] arrays to match GeoJSON / frontend convention
            var routePath = pts.Select(p => new double[] { p.Longitude, p.Latitude }).ToList();
            return request with { RoutePath = routePath };
        }
    }
    catch
    {
        // Route fetch is best-effort; do not fail the save operation
    }

    return request;
}

// Builds congestion window strings from the ML-returned time_window value,
// merged with any windows the user already entered.
// Example time_window: "2026-04-05T10:00:00Z to 2026-04-06T08:00:00Z"
static IReadOnlyList<string> BuildCongestionWindows(string? timeWindow, IReadOnlyList<string>? existing)
{
    var result = new List<string>(existing ?? []);

    if (!string.IsNullOrWhiteSpace(timeWindow))
    {
        // Parse "START to END" format from the ML output
        var parts = timeWindow.Split(" to ", StringSplitOptions.TrimEntries);
        if (parts.Length == 2
            && DateTime.TryParse(parts[0], null, System.Globalization.DateTimeStyles.RoundtripKind, out var start)
            && DateTime.TryParse(parts[1], null, System.Globalization.DateTimeStyles.RoundtripKind, out var end))
        {
            var window = $"{start.ToLocalTime():ddd MMM d h:mm tt} – {end.ToLocalTime():h:mm tt zzz}";
            if (!result.Contains(window))
                result.Insert(0, window);
        }
        else
        {
            // Fallback: store raw string if it can't be parsed
            if (!result.Contains(timeWindow))
                result.Insert(0, timeWindow);
        }
    }

    return result;
}

static async Task<IResult> HandleResolveRoadSegment(
    SegmentRouteRequest request,
    AzureMapsRoutingService routingService,
    AzureMapsOptions azureMapsOptions,
    CancellationToken cancellationToken)
{
    if (string.IsNullOrWhiteSpace(azureMapsOptions.SubscriptionKey))
    {
        return TypedResults.Problem(
            title: "Azure Maps key is not configured",
            detail: "Set AZURE_MAPS_KEY in your environment or .env file to use route automation endpoints.",
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    var points = await routingService.GetRoutePointsAsync(
        request.HeadLatitude,
        request.HeadLongitude,
        request.TailLatitude,
        request.TailLongitude,
        cancellationToken);

    if (points.Count == 0)
    {
        return TypedResults.BadRequest("Unable to resolve a route for the supplied coordinates.");
    }

    var candidate = points[0];
    var segmentName = string.IsNullOrWhiteSpace(request.RoadSegment)
        ? request.BuildSegmentName()
        : request.RoadSegment;

    return TypedResults.Ok(new SegmentRouteResponse(
        segmentName,
        candidate.Latitude,
        candidate.Longitude,
        new[] { new WorkZoneLineDto(points.Select(point => new[] { point.Longitude, point.Latitude }).ToList()) }
    ));
}

static async Task<IResult> HandleResolveRoadSegmentByQuery(
    SegmentQueryRouteRequest request,
    AzureMapsRoutingService routingService,
    AzureMapsOptions azureMapsOptions,
    CancellationToken cancellationToken)
{
    if (string.IsNullOrWhiteSpace(azureMapsOptions.SubscriptionKey))
    {
        return TypedResults.Problem(
            title: "Azure Maps key is not configured",
            detail: "Set AZURE_MAPS_KEY in your environment or .env file to use route automation endpoints.",
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    var start = await routingService.SearchAddressAsync(request.StartQuery, cancellationToken);
    var end = await routingService.SearchAddressAsync(request.EndQuery, cancellationToken);

    if (start is null || end is null)
    {
        return TypedResults.BadRequest("Unable to find coordinates for the supplied queries.");
    }

    var points = await routingService.GetRoutePointsAsync(
        start.Latitude,
        start.Longitude,
        end.Latitude,
        end.Longitude,
        cancellationToken);

    if (!points.Any())
    {
        return TypedResults.BadRequest("Unable to resolve a route for the supplied coordinates.");
    }

    var candidate = points[0];
    var segmentName = request.BuildSegmentName();

    return TypedResults.Ok(new SegmentRouteResponse(
        segmentName,
        candidate.Latitude,
        candidate.Longitude,
        new[] { new WorkZoneLineDto(points.Select(point => new[] { point.Longitude, point.Latitude }).ToList()) }
    ));
}

static async Task<IResult> HandleGenerateDetour(
    DetourRequest request,
    AzureMapsRoutingService routingService,
    AzureMapsOptions azureMapsOptions,
    CancellationToken cancellationToken)
{
    if (string.IsNullOrWhiteSpace(azureMapsOptions.SubscriptionKey))
    {
        return TypedResults.Problem(
            title: "Azure Maps key is not configured",
            detail: "Set AZURE_MAPS_KEY in your environment or .env file to use detour generation.",
            statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    if (request.WorkZoneGeometry is null || request.WorkZoneGeometry.Count < 2)
    {
        return TypedResults.BadRequest("At least two work zone coordinates are required to generate a detour.");
    }

    if (request.MaxAlternatives < 1)
    {
        return TypedResults.BadRequest("Max alternatives must be at least 1.");
    }

    var azureRequest = new AzureDetourRequest(
        request.StartLatitude,
        request.StartLongitude,
        request.EndLatitude,
        request.EndLongitude,
        request.WorkZoneGeometry,
        request.BlockedSegmentPoints,
        request.MaxAlternatives);

    var detourRoutes = await routingService.GetDetourRoutesAsync(azureRequest, cancellationToken);
    if (!detourRoutes.Any())
    {
        return TypedResults.Ok(new DetourResponse(request.ProjectId, new List<DetourRouteDto>()));
    }

    var alternatives = detourRoutes
        .OrderBy(route => route.Summary.TravelTimeInSeconds)
        .Select(route => new DetourRouteDto(
            new DetourSummaryDto(
                route.Summary.TravelTimeInSeconds,
                route.Summary.LengthInMeters,
                route.Summary.TrafficDelayInSeconds),
            route.Points))
        .ToList();

    return TypedResults.Ok(new DetourResponse(request.ProjectId, alternatives));
}

app.Run();

static async Task WriteHealthCheckResponse(HttpContext context, Microsoft.Extensions.Diagnostics.HealthChecks.HealthReport report)
{
    context.Response.ContentType = "application/json";
    var result = new
    {
        status = report.Status.ToString(),
        totalDuration = report.TotalDuration.TotalMilliseconds + "ms",
        checks = report.Entries.Select(e => new
        {
            name = e.Key,
            status = e.Value.Status.ToString(),
            duration = e.Value.Duration.TotalMilliseconds + "ms",
            description = e.Value.Description,
            data = e.Value.Data?.Count > 0 ? e.Value.Data : null,
            exception = e.Value.Exception?.Message
        })
    };
    await context.Response.WriteAsJsonAsync(result);
}
