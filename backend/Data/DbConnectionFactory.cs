using System.Data;
using Microsoft.Data.Sqlite;
using Npgsql;

namespace RoadworkPlanner.Api.Data;

public sealed class DbConnectionFactory(DatabaseOptions options) : IDbConnectionFactory
{
    public string Provider => options.Provider;

    public IDbConnection CreateConnection()
    {
        if (options.Provider.Equals("Postgres", StringComparison.OrdinalIgnoreCase)
            || options.Provider.Equals("PostgreSQL", StringComparison.OrdinalIgnoreCase))
        {
            return new NpgsqlConnection(options.ConnectionString);
        }

        return new SqliteConnection(options.ConnectionString);
    }
}