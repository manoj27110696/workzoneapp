using RoadworkPlanner.Api.Data;
using RoadworkPlanner.Api.Features.Projects;

var builder = WebApplication.CreateBuilder(args);

var databaseOptions = new DatabaseOptions
{
    Provider = Environment.GetEnvironmentVariable("ROADWORK_DB_PROVIDER") ?? "Sqlite",
    ConnectionString = Environment.GetEnvironmentVariable("ROADWORK_DB_CONNECTION") ?? "Data Source=roadwork.db"
};

builder.Services.AddSingleton(databaseOptions);
builder.Services.AddSingleton<IDbConnectionFactory, DbConnectionFactory>();
builder.Services.AddScoped<IRoadworkProjectsRepository, DapperRoadworkProjectsRepository>();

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
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

var app = builder.Build();

app.UseExceptionHandler();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors("Frontend");

using (var scope = app.Services.CreateScope())
{
    var repository = scope.ServiceProvider.GetRequiredService<IRoadworkProjectsRepository>();
    await repository.InitializeAsync();
}

var projectGroup = app.MapGroup("/api/projects").WithTags("Projects");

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
        var created = await repository.CreateAsync(request, cancellationToken);
        return TypedResults.Created($"/api/projects/{created.Id}", created);
    })
    .WithName("CreateProject")
    .WithSummary("Create a roadwork project");

projectGroup.MapPut("/{id}", async Task<IResult>
    (string id, UpsertRoadworkProjectRequest request, IRoadworkProjectsRepository repository, CancellationToken cancellationToken) =>
    {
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

app.Run();