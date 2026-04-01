using Microsoft.Extensions.Diagnostics.HealthChecks;
using RoadworkPlanner.Api.Data;

namespace RoadworkPlanner.Api;

public sealed class SqliteHealthCheck(IDbConnectionFactory connectionFactory) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context,
        CancellationToken cancellationToken = default)
    {
        try
        {
            using var connection = connectionFactory.CreateConnection();
            connection.Open();

            using var command = connection.CreateCommand();
            command.CommandText = "SELECT 1";
            var result = command.ExecuteScalar();

            return result is not null
                ? HealthCheckResult.Healthy("Database connection is healthy.", new Dictionary<string, object> { ["provider"] = connectionFactory.Provider })
                : HealthCheckResult.Unhealthy("Database returned null for SELECT 1.");
        }
        catch (Exception ex)
        {
            return HealthCheckResult.Unhealthy("Database connection failed.", ex);
        }
    }
}
