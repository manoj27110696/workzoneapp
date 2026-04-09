using Dapper;
using RoadworkPlanner.Api.Data;

namespace RoadworkPlanner.Api.Features.Auth;

public sealed class SqliteAuthRepository(IDbConnectionFactory connectionFactory) : IAuthRepository
{
    private bool IsSqlServer =>
        connectionFactory.Provider.Equals("SqlServer", StringComparison.OrdinalIgnoreCase)
        || connectionFactory.Provider.Equals("MSSQL", StringComparison.OrdinalIgnoreCase);

    public async Task InitializeAsync()
    {
        using var conn = connectionFactory.CreateConnection();

        if (IsSqlServer)
        {
            await conn.ExecuteAsync("""
                IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Roles')
                CREATE TABLE Roles (
                    Id   INT  IDENTITY(1,1) PRIMARY KEY,
                    Name NVARCHAR(200) NOT NULL UNIQUE
                );
                """);

            await conn.ExecuteAsync("""
                IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'Users')
                CREATE TABLE Users (
                    Id           BIGINT        IDENTITY(1,1) PRIMARY KEY,
                    FirstName    NVARCHAR(200) NOT NULL,
                    LastName     NVARCHAR(200) NOT NULL,
                    Email        NVARCHAR(500) NOT NULL UNIQUE,
                    PhoneNumber  NVARCHAR(50)  NULL,
                    PasswordHash NVARCHAR(max) NOT NULL,
                    CreatedAt    NVARCHAR(50)  NOT NULL DEFAULT CONVERT(NVARCHAR(50), GETUTCDATE(), 127)
                );
                """);

            await conn.ExecuteAsync("""
                IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'UserRoles')
                CREATE TABLE UserRoles (
                    UserId BIGINT NOT NULL,
                    RoleId INT    NOT NULL,
                    PRIMARY KEY (UserId, RoleId),
                    FOREIGN KEY (UserId) REFERENCES Users(Id)  ON DELETE CASCADE,
                    FOREIGN KEY (RoleId) REFERENCES Roles(Id)  ON DELETE CASCADE
                );
                """);
        }
        else
        {
            await conn.ExecuteAsync("""
                CREATE TABLE IF NOT EXISTS Roles (
                    Id   INTEGER PRIMARY KEY AUTOINCREMENT,
                    Name TEXT    NOT NULL UNIQUE
                );
                """);

            await conn.ExecuteAsync("""
                CREATE TABLE IF NOT EXISTS Users (
                    Id           INTEGER PRIMARY KEY AUTOINCREMENT,
                    FirstName    TEXT    NOT NULL,
                    LastName     TEXT    NOT NULL,
                    Email        TEXT    NOT NULL UNIQUE COLLATE NOCASE,
                    PhoneNumber  TEXT,
                    PasswordHash TEXT    NOT NULL,
                    CreatedAt    TEXT    NOT NULL DEFAULT (datetime('now'))
                );
                """);

            await conn.ExecuteAsync("""
                CREATE TABLE IF NOT EXISTS UserRoles (
                    UserId INTEGER NOT NULL,
                    RoleId INTEGER NOT NULL,
                    PRIMARY KEY (UserId, RoleId),
                    FOREIGN KEY (UserId) REFERENCES Users(Id)  ON DELETE CASCADE,
                    FOREIGN KEY (RoleId) REFERENCES Roles(Id)  ON DELETE CASCADE
                );
                """);
        }

        await SeedAsync(conn, IsSqlServer);
    }

    private static async Task SeedAsync(System.Data.IDbConnection conn, bool isSqlServer)
    {
        // Seed roles (idempotent)
        string[] roles = ["District Manager", "ODOT Planners", "Communication Team"];
        foreach (var role in roles)
        {
            if (isSqlServer)
                await conn.ExecuteAsync(
                    "IF NOT EXISTS (SELECT 1 FROM Roles WHERE Name = @Name) INSERT INTO Roles (Name) VALUES (@Name);",
                    new { Name = role });
            else
                await conn.ExecuteAsync(
                    "INSERT OR IGNORE INTO Roles (Name) VALUES (@Name);",
                    new { Name = role });
        }

        // Seed one demo user per role (idempotent)
        var seedUsers = new[]
        {
            new { FirstName = "Alex",  LastName = "Smith",   Email = "planner@odot.gov",  Phone = "503-555-0101", RawPassword = "OdotPlanner1!",  Role = "ODOT Planners"      },
            new { FirstName = "Morgan",LastName = "Jones",   Email = "manager@odot.gov",  Phone = "503-555-0102", RawPassword = "Manager1!",       Role = "District Manager"  },
            new { FirstName = "Taylor",LastName = "Lee",     Email = "comms@odot.gov",    Phone = "503-555-0103", RawPassword = "Comms1!",         Role = "Communication Team" },
        };

        foreach (var u in seedUsers)
        {
            var hash = BCrypt.Net.BCrypt.HashPassword(u.RawPassword, workFactor: 12);

            if (isSqlServer)
            {
                await conn.ExecuteAsync("""
                    IF NOT EXISTS (SELECT 1 FROM Users WHERE Email = @Email)
                    INSERT INTO Users (FirstName, LastName, Email, PhoneNumber, PasswordHash)
                    VALUES (@FirstName, @LastName, @Email, @PhoneNumber, @PasswordHash);
                    """,
                    new { u.FirstName, u.LastName, u.Email, PhoneNumber = u.Phone, PasswordHash = hash });

                await conn.ExecuteAsync("""
                    INSERT INTO UserRoles (UserId, RoleId)
                    SELECT u.Id, r.Id
                    FROM   Users u CROSS JOIN Roles r
                    WHERE  u.Email = @Email AND r.Name = @Role
                    AND NOT EXISTS (
                        SELECT 1 FROM UserRoles ur WHERE ur.UserId = u.Id AND ur.RoleId = r.Id
                    );
                    """,
                    new { u.Email, u.Role });
            }
            else
            {
                await conn.ExecuteAsync("""
                    INSERT OR IGNORE INTO Users (FirstName, LastName, Email, PhoneNumber, PasswordHash)
                    VALUES (@FirstName, @LastName, @Email, @PhoneNumber, @PasswordHash);
                    """,
                    new { u.FirstName, u.LastName, u.Email, PhoneNumber = u.Phone, PasswordHash = hash });

                await conn.ExecuteAsync("""
                    INSERT OR IGNORE INTO UserRoles (UserId, RoleId)
                    SELECT u.Id, r.Id
                    FROM   Users u, Roles r
                    WHERE  u.Email = @Email AND r.Name = @Role;
                    """,
                    new { u.Email, u.Role });
            }
        }
    }

    public async Task<UserEntity?> GetUserByEmailAsync(string email, CancellationToken ct = default)
    {
        using var conn = connectionFactory.CreateConnection();
        var sql = IsSqlServer
            ? """
              SELECT Id, FirstName, LastName, Email, PhoneNumber, PasswordHash
              FROM   Users
              WHERE  Email = @Email;
              """
            : """
              SELECT Id, FirstName, LastName, Email, PhoneNumber, PasswordHash
              FROM   Users
              WHERE  Email = @Email COLLATE NOCASE;
              """;
        return await conn.QuerySingleOrDefaultAsync<UserEntity>(sql, new { Email = email });
    }

    public async Task<string?> GetUserRoleAsync(long userId, CancellationToken ct = default)
    {
        using var conn = connectionFactory.CreateConnection();
        var sql = IsSqlServer
            ? """
              SELECT TOP 1 r.Name
              FROM   UserRoles ur
              JOIN   Roles r ON r.Id = ur.RoleId
              WHERE  ur.UserId = @UserId;
              """
            : """
              SELECT r.Name
              FROM   UserRoles ur
              JOIN   Roles r ON r.Id = ur.RoleId
              WHERE  ur.UserId = @UserId
              LIMIT 1;
              """;
        return await conn.QueryFirstOrDefaultAsync<string>(sql, new { UserId = userId });
    }
}
