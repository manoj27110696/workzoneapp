using System.Linq;
using System.Text;
using DotNetEnv;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using RoadworkPlanner.Api.Data;
using RoadworkPlanner.Api.Features.Auth;
using RoadworkPlanner.Api.Features.Projects;
using RoadworkPlanner.Api.Services.AzureMaps;




// --- Detour endpoint types and handler ---

// Move this class to the end of the file, after all top-level statements

var rootEnvPath = Path.Combine(Directory.GetCurrentDirectory(), "..", ".env");
if (File.Exists(rootEnvPath))
{
    Env.Load(rootEnvPath);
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
builder.Services.AddScoped<IAuthRepository, SqliteAuthRepository>();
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
            ValidateIssuer           = true,
            ValidateAudience         = true,
            ValidateLifetime         = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer              = "RoadworkPlanner",
            ValidAudience            = "RoadworkPlannerApp",
            IssuerSigningKey         = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret))
        };
    });

builder.Services.AddAuthorization();

builder.Services.AddCors(options =>
{
    options.AddPolicy("Frontend", policy =>
    {
        policy.WithOrigins("http://localhost:4200")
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

builder.Services.AddHealthChecks()
    .AddCheck<RoadworkPlanner.Api.SqliteHealthCheck>("database", tags: ["ready"]);

var app = builder.Build();

if (string.IsNullOrWhiteSpace(azureMapsOptions.SubscriptionKey))
{
    app.Logger.LogWarning("AZURE_MAPS_KEY is not configured. Segment and detour automation endpoints will return 503 until configured.");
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
        "ODOT Planners"      => "/planner",
        "District Manager"   => "/planner",
        "Communication Team" => "/planner",
        _                    => "/login"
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
    (UpsertRoadworkProjectRequest request, IRoadworkProjectsRepository repository, CancellationToken cancellationToken) =>
    {
        var validationErrors = RoadworkProjectValidator.Validate(request);
        if (validationErrors.Count > 0)
            return TypedResults.ValidationProblem(
                validationErrors.GroupBy(e => e.Field).ToDictionary(g => g.Key, g => g.Select(e => e.Message).ToArray()));

        var created = await repository.CreateAsync(request, cancellationToken);
        return TypedResults.Created($"/api/projects/{created.Id}", created);
    })
    .WithName("CreateProject")
    .WithSummary("Create a roadwork project");

projectGroup.MapPut("/{id}", async Task<IResult>
    (string id, UpsertRoadworkProjectRequest request, IRoadworkProjectsRepository repository, CancellationToken cancellationToken) =>
    {
        var validationErrors = RoadworkProjectValidator.Validate(request);
        if (validationErrors.Count > 0)
            return TypedResults.ValidationProblem(
                validationErrors.GroupBy(e => e.Field).ToDictionary(g => g.Key, g => g.Select(e => e.Message).ToArray()));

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
        request.MaxAlternatives);

    var detourRoutes = await routingService.GetDetourRoutesAsync(azureRequest, cancellationToken);
    if (!detourRoutes.Any())
    {
        return TypedResults.NotFound("Azure Maps did not return any detour alternatives.");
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