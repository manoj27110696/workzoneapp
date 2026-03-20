namespace RoadworkPlanner.Api.Data;

public sealed class DatabaseOptions
{
    public string Provider { get; init; } = "Sqlite";

    public string ConnectionString { get; init; } = "Data Source=roadwork.db";
}