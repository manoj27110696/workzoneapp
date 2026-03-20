using System.Data;

namespace RoadworkPlanner.Api.Data;

public interface IDbConnectionFactory
{
    string Provider { get; }

    IDbConnection CreateConnection();
}