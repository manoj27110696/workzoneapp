using System.Text.Json;
using Dapper;
using RoadworkPlanner.Api.Data;
using RoadworkPlanner.Api.Services.ImpactPredictor;

namespace RoadworkPlanner.Api.Features.Projects;

public sealed class DapperRoadworkProjectsRepository(IDbConnectionFactory connectionFactory) : IRoadworkProjectsRepository
{
    public async Task InitializeAsync(CancellationToken cancellationToken = default)
    {
        var isSqlite = connectionFactory.Provider.Equals("Sqlite", StringComparison.OrdinalIgnoreCase);
        var isSqlServer = connectionFactory.Provider.Equals("SqlServer", StringComparison.OrdinalIgnoreCase)
                       || connectionFactory.Provider.Equals("MSSQL", StringComparison.OrdinalIgnoreCase);

        string sql;
        if (isSqlite)
        {
            sql = """
              CREATE TABLE IF NOT EXISTS roadwork_projects (
                  id TEXT PRIMARY KEY,
                  project_name TEXT NOT NULL,
                  description TEXT NOT NULL,
                  location TEXT NOT NULL,
                  lat REAL NOT NULL,
                  lng REAL NOT NULL,
                  head_lat REAL NULL,
                  head_lng REAL NULL,
                  tail_lat REAL NULL,
                  tail_lng REAL NULL,
                  road_segment TEXT NOT NULL,
                  start_date TEXT NOT NULL,
                  end_date TEXT NOT NULL,
                  impact_level TEXT NULL,
                  estimated_daily_traffic INTEGER NULL,
                  status TEXT NOT NULL,
                  created_at TEXT NOT NULL,
                  congestion_windows_json TEXT NOT NULL DEFAULT '[]',
                  detour_suggestions_json TEXT NOT NULL DEFAULT '[]',
                  impact_summary TEXT NULL,
                  public_notice TEXT NULL,
                  detours_json TEXT NULL,
                  closure_polygon_json TEXT NULL,
                  route_path_json TEXT NULL
              );
              """;
        }
        else if (isSqlServer)
        {
            sql = """
              IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'roadwork_projects')
              CREATE TABLE roadwork_projects (
                  id nvarchar(100) NOT NULL PRIMARY KEY,
                  project_name nvarchar(500) NOT NULL,
                  description nvarchar(max) NOT NULL,
                  location nvarchar(500) NOT NULL,
                  lat float NOT NULL,
                  lng float NOT NULL,
                  head_lat float NULL,
                  head_lng float NULL,
                  tail_lat float NULL,
                  tail_lng float NULL,
                  road_segment nvarchar(500) NOT NULL,
                  start_date nvarchar(50) NOT NULL,
                  end_date nvarchar(50) NOT NULL,
                  impact_level nvarchar(50) NULL,
                  estimated_daily_traffic int NULL,
                  status nvarchar(100) NOT NULL,
                  created_at nvarchar(50) NOT NULL,
                  congestion_windows_json nvarchar(max) NOT NULL DEFAULT '[]',
                  detour_suggestions_json nvarchar(max) NOT NULL DEFAULT '[]',
                  impact_summary nvarchar(max) NULL,
                  public_notice nvarchar(max) NULL,
                  detours_json nvarchar(max) NULL,
                  closure_polygon_json nvarchar(max) NULL,
                  route_path_json nvarchar(max) NULL
              );
              """;
        }
        else
        {
            sql = """
              CREATE TABLE IF NOT EXISTS roadwork_projects (
                  id text PRIMARY KEY,
                  project_name text NOT NULL,
                  description text NOT NULL,
                  location text NOT NULL,
                  lat double precision NOT NULL,
                  lng double precision NOT NULL,
                  head_lat double precision NULL,
                  head_lng double precision NULL,
                  tail_lat double precision NULL,
                  tail_lng double precision NULL,
                  road_segment text NOT NULL,
                  start_date text NOT NULL,
                  end_date text NOT NULL,
                  impact_level text NULL,
                  estimated_daily_traffic integer NULL,
                  status text NOT NULL,
                  created_at text NOT NULL,
                  congestion_windows_json text NOT NULL DEFAULT '[]',
                  detour_suggestions_json text NOT NULL DEFAULT '[]',
                  impact_summary text NULL,
                  public_notice text NULL,
                  detours_json text NULL,
                  closure_polygon_json text NULL,
                  route_path_json text NULL
              );
              """;
        }

        using var connection = connectionFactory.CreateConnection();
        connection.Open();
        await connection.ExecuteAsync(sql);

        // Migrate existing tables: add new columns if they don't exist yet
        if (isSqlite)
        {
            try { await connection.ExecuteAsync("ALTER TABLE roadwork_projects ADD COLUMN detours_json TEXT NULL;"); } catch { /* column already exists */ }
            try { await connection.ExecuteAsync("ALTER TABLE roadwork_projects ADD COLUMN closure_polygon_json TEXT NULL;"); } catch { /* column already exists */ }
            try { await connection.ExecuteAsync("ALTER TABLE roadwork_projects ADD COLUMN route_path_json TEXT NULL;"); } catch { /* column already exists */ }
        }
        else if (isSqlServer)
        {
            await connection.ExecuteAsync("IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id=OBJECT_ID('roadwork_projects') AND name='detours_json') ALTER TABLE roadwork_projects ADD detours_json nvarchar(max) NULL;");
            await connection.ExecuteAsync("IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id=OBJECT_ID('roadwork_projects') AND name='closure_polygon_json') ALTER TABLE roadwork_projects ADD closure_polygon_json nvarchar(max) NULL;");
            await connection.ExecuteAsync("IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id=OBJECT_ID('roadwork_projects') AND name='route_path_json') ALTER TABLE roadwork_projects ADD route_path_json nvarchar(max) NULL;");
        }
        else
        {
            await connection.ExecuteAsync("ALTER TABLE roadwork_projects ADD COLUMN IF NOT EXISTS detours_json text NULL;");
            await connection.ExecuteAsync("ALTER TABLE roadwork_projects ADD COLUMN IF NOT EXISTS closure_polygon_json text NULL;");
            await connection.ExecuteAsync("ALTER TABLE roadwork_projects ADD COLUMN IF NOT EXISTS route_path_json text NULL;");
        }
    }

    public async Task<IReadOnlyList<RoadworkProjectDto>> GetAllAsync(CancellationToken cancellationToken = default)
    {
        const string sql = """
                           SELECT
                               id AS Id,
                               project_name AS ProjectName,
                               description AS Description,
                               location AS Location,
                               lat AS Lat,
                               lng AS Lng,
                               head_lat AS HeadLat,
                               head_lng AS HeadLng,
                               tail_lat AS TailLat,
                               tail_lng AS TailLng,
                               road_segment AS RoadSegment,
                               start_date AS StartDate,
                               end_date AS EndDate,
                               impact_level AS ImpactLevel,
                               estimated_daily_traffic AS EstimatedDailyTraffic,
                               status AS Status,
                               created_at AS CreatedAt,
                               congestion_windows_json AS CongestionWindowsJson,
                               detour_suggestions_json AS DetourSuggestionsJson,
                               impact_summary AS ImpactSummary,
                               public_notice AS PublicNotice,
                               detours_json AS DetoursJson,
                               closure_polygon_json AS ClosurePolygonJson,
                               route_path_json AS RoutePathJson
                           FROM roadwork_projects
                           ORDER BY created_at DESC;
                           """;

        using var connection = connectionFactory.CreateConnection();
        connection.Open();
        var rows = await connection.QueryAsync<RoadworkProjectRow>(sql);
        return rows.Select(ToDto).ToList();
    }

    public async Task<RoadworkProjectDto?> GetByIdAsync(string id, CancellationToken cancellationToken = default)
    {
        const string sql = """
                           SELECT
                               id AS Id,
                               project_name AS ProjectName,
                               description AS Description,
                               location AS Location,
                               lat AS Lat,
                               lng AS Lng,
                               head_lat AS HeadLat,
                               head_lng AS HeadLng,
                               tail_lat AS TailLat,
                               tail_lng AS TailLng,
                               road_segment AS RoadSegment,
                               start_date AS StartDate,
                               end_date AS EndDate,
                               impact_level AS ImpactLevel,
                               estimated_daily_traffic AS EstimatedDailyTraffic,
                               status AS Status,
                               created_at AS CreatedAt,
                               congestion_windows_json AS CongestionWindowsJson,
                               detour_suggestions_json AS DetourSuggestionsJson,
                               impact_summary AS ImpactSummary,
                               public_notice AS PublicNotice,
                               detours_json AS DetoursJson,
                               closure_polygon_json AS ClosurePolygonJson,
                               route_path_json AS RoutePathJson
                           FROM roadwork_projects
                           WHERE id = @Id;
                           """;

        using var connection = connectionFactory.CreateConnection();
        connection.Open();
        var row = await connection.QuerySingleOrDefaultAsync<RoadworkProjectRow>(sql, new { Id = id });
        return row is null ? null : ToDto(row);
    }

    public async Task<RoadworkProjectDto> CreateAsync(UpsertRoadworkProjectRequest request, CancellationToken cancellationToken = default)
    {
        var id = string.IsNullOrWhiteSpace(request.Id) ? Guid.NewGuid().ToString() : request.Id;
        var createdAt = string.IsNullOrWhiteSpace(request.CreatedAt)
            ? DateTime.UtcNow.ToString("O")
            : request.CreatedAt;

        const string sql = """
                           INSERT INTO roadwork_projects (
                               id,
                               project_name,
                               description,
                               location,
                               lat,
                               lng,
                               head_lat,
                               head_lng,
                               tail_lat,
                               tail_lng,
                               road_segment,
                               start_date,
                               end_date,
                               impact_level,
                               estimated_daily_traffic,
                               status,
                               created_at,
                               congestion_windows_json,
                               detour_suggestions_json,
                               impact_summary,
                               public_notice,
                               detours_json,
                               closure_polygon_json,
                               route_path_json
                           ) VALUES (
                               @Id,
                               @ProjectName,
                               @Description,
                               @Location,
                               @Lat,
                               @Lng,
                               @HeadLat,
                               @HeadLng,
                               @TailLat,
                               @TailLng,
                               @RoadSegment,
                               @StartDate,
                               @EndDate,
                               @ImpactLevel,
                               @EstimatedDailyTraffic,
                               @Status,
                               @CreatedAt,
                               @CongestionWindowsJson,
                               @DetourSuggestionsJson,
                               @ImpactSummary,
                               @PublicNotice,
                               @DetoursJson,
                               @ClosurePolygonJson,
                               @RoutePathJson
                           );
                           """;

        using var connection = connectionFactory.CreateConnection();
        connection.Open();
        await connection.ExecuteAsync(sql, BuildParameters(request, id!, createdAt!));

        var created = await GetByIdAsync(id!, cancellationToken);
        return created!;
    }

    public async Task<RoadworkProjectDto?> UpdateAsync(string id, UpsertRoadworkProjectRequest request, CancellationToken cancellationToken = default)
    {
        const string sql = """
                           UPDATE roadwork_projects
                           SET
                               project_name = @ProjectName,
                               description = @Description,
                               location = @Location,
                               lat = @Lat,
                               lng = @Lng,
                               head_lat = @HeadLat,
                               head_lng = @HeadLng,
                               tail_lat = @TailLat,
                               tail_lng = @TailLng,
                               road_segment = @RoadSegment,
                               start_date = @StartDate,
                               end_date = @EndDate,
                               impact_level = @ImpactLevel,
                               estimated_daily_traffic = @EstimatedDailyTraffic,
                               status = @Status,
                               congestion_windows_json = @CongestionWindowsJson,
                               detour_suggestions_json = @DetourSuggestionsJson,
                               impact_summary = @ImpactSummary,
                               public_notice = @PublicNotice,
                               detours_json = @DetoursJson,
                               closure_polygon_json = @ClosurePolygonJson,
                               route_path_json = @RoutePathJson
                           WHERE id = @Id;
                           """;

        var existing = await GetByIdAsync(id, cancellationToken);
        if (existing is null)
        {
            return null;
        }

        using var connection = connectionFactory.CreateConnection();
        connection.Open();
        await connection.ExecuteAsync(sql, BuildParameters(request, id, existing.CreatedAt));
        return await GetByIdAsync(id, cancellationToken);
    }

    public async Task<bool> DeleteAsync(string id, CancellationToken cancellationToken = default)
    {
        const string sql = "DELETE FROM roadwork_projects WHERE id = @Id;";

        using var connection = connectionFactory.CreateConnection();
        connection.Open();
        var rows = await connection.ExecuteAsync(sql, new { Id = id });
        return rows > 0;
    }

    private static DynamicParameters BuildParameters(UpsertRoadworkProjectRequest request, string id, string createdAt)
    {
        var parameters = new DynamicParameters();
        parameters.Add("Id", id);
        parameters.Add("ProjectName", request.ProjectName);
        parameters.Add("Description", request.Description);
        parameters.Add("Location", request.Location);
        parameters.Add("Lat", request.Lat != 0 ? request.Lat : request.HeadLat ?? 0);
        parameters.Add("Lng", request.Lng != 0 ? request.Lng : request.HeadLng ?? 0);
        parameters.Add("HeadLat", request.HeadLat);
        parameters.Add("HeadLng", request.HeadLng);
        parameters.Add("TailLat", request.TailLat);
        parameters.Add("TailLng", request.TailLng);
        parameters.Add("RoadSegment", request.RoadSegment);
        parameters.Add("StartDate", request.StartDate);
        parameters.Add("EndDate", request.EndDate);
        parameters.Add("ImpactLevel", request.ImpactLevel);
        parameters.Add("EstimatedDailyTraffic", request.EstimatedDailyTraffic);
        parameters.Add("Status", request.Status);
        parameters.Add("CreatedAt", createdAt);
        parameters.Add("CongestionWindowsJson", JsonSerializer.Serialize(request.CongestionWindows ?? Array.Empty<string>()));
        parameters.Add("DetourSuggestionsJson", JsonSerializer.Serialize(request.DetourSuggestions ?? Array.Empty<string>()));
        parameters.Add("ImpactSummary", request.ImpactSummary);
        parameters.Add("PublicNotice", request.PublicNotice);
        parameters.Add("DetoursJson", request.Detours is not null ? JsonSerializer.Serialize(request.Detours) : null);
        parameters.Add("ClosurePolygonJson", request.ClosurePolygon is not null ? JsonSerializer.Serialize(request.ClosurePolygon) : null);
        parameters.Add("RoutePathJson", request.RoutePath is not null ? JsonSerializer.Serialize(request.RoutePath) : null);
        return parameters;
    }

    private static RoadworkProjectDto ToDto(RoadworkProjectRow row)
    {
        var detours = string.IsNullOrWhiteSpace(row.DetoursJson)
            ? null
            : JsonSerializer.Deserialize<ImpactPredictorDetours>(row.DetoursJson);
        var closurePolygon = string.IsNullOrWhiteSpace(row.ClosurePolygonJson)
            ? null
            : JsonSerializer.Deserialize<IReadOnlyList<double[]>>(row.ClosurePolygonJson);
        var routePath = string.IsNullOrWhiteSpace(row.RoutePathJson)
            ? null
            : JsonSerializer.Deserialize<IReadOnlyList<double[]>>(row.RoutePathJson);

        return new RoadworkProjectDto(
            row.Id,
            row.ProjectName,
            row.Description,
            row.Location,
            row.Lat,
            row.Lng,
            row.HeadLat,
            row.HeadLng,
            row.TailLat,
            row.TailLng,
            row.RoadSegment,
            row.StartDate,
            row.EndDate,
            row.ImpactLevel,
            row.EstimatedDailyTraffic,
            row.Status,
            row.CreatedAt,
            DeserializeList(row.CongestionWindowsJson),
            DeserializeList(row.DetourSuggestionsJson),
            row.ImpactSummary,
            row.PublicNotice,
            detours,
            closurePolygon,
            routePath);
    }

    private static IReadOnlyList<string> DeserializeList(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return [];
        }

        return JsonSerializer.Deserialize<List<string>>(json) ?? [];
    }
}