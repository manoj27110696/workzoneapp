using Dapper;
using RoadworkPlanner.Api.Data;

namespace RoadworkPlanner.Api.Features.Auth;

public sealed class SqliteAuthRepository(IDbConnectionFactory connectionFactory) : IAuthRepository
{
    public async Task InitializeAsync()
    {
        using var conn = connectionFactory.CreateConnection();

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

        await SeedAsync(conn);
    }

    private static async Task SeedAsync(System.Data.IDbConnection conn)
    {
        // Seed roles (idempotent)
        string[] roles = ["District Manager", "ODOT Planners", "Communication Team"];
        foreach (var role in roles)
        {
            await conn.ExecuteAsync(
                "INSERT OR IGNORE INTO Roles (Name) VALUES (@Name);",
                new { Name = role });
        }

        // Seed one demo user per role (idempotent via IGNORE)
        var seedUsers = new[]
        {
            new { FirstName = "Alex",  LastName = "Smith",   Email = "planner@odot.gov",  Phone = "503-555-0101", RawPassword = "OdotPlanner1!",  Role = "ODOT Planners"      },
            new { FirstName = "Morgan",LastName = "Jones",   Email = "manager@odot.gov",  Phone = "503-555-0102", RawPassword = "Manager1!",       Role = "District Manager"  },
            new { FirstName = "Taylor",LastName = "Lee",     Email = "comms@odot.gov",    Phone = "503-555-0103", RawPassword = "Comms1!",         Role = "Communication Team" },
        };

        foreach (var u in seedUsers)
        {
            var hash = BCrypt.Net.BCrypt.HashPassword(u.RawPassword, workFactor: 12);

            await conn.ExecuteAsync("""
                INSERT OR IGNORE INTO Users (FirstName, LastName, Email, PhoneNumber, PasswordHash)
                VALUES (@FirstName, @LastName, @Email, @PhoneNumber, @PasswordHash);
                """,
                new { u.FirstName, u.LastName, u.Email, PhoneNumber = u.Phone, PasswordHash = hash });

            // Map the user to their role
            await conn.ExecuteAsync("""
                INSERT OR IGNORE INTO UserRoles (UserId, RoleId)
                SELECT u.Id, r.Id
                FROM   Users u, Roles r
                WHERE  u.Email = @Email AND r.Name = @Role;
                """,
                new { u.Email, u.Role });
        }
    }

    public async Task<UserEntity?> GetUserByEmailAsync(string email, CancellationToken ct = default)
    {
        using var conn = connectionFactory.CreateConnection();
        var result = await conn.QuerySingleOrDefaultAsync<UserEntity>(
            """
            SELECT Id, FirstName, LastName, Email, PhoneNumber, PasswordHash
            FROM   Users
            WHERE  Email = @Email COLLATE NOCASE;
            """,
            new { Email = email });
        return result;
    }

    public async Task<string?> GetUserRoleAsync(long userId, CancellationToken ct = default)
    {
        using var conn = connectionFactory.CreateConnection();
        // Returns the first role assigned to the user
        var role = await conn.QueryFirstOrDefaultAsync<string>(
            """
            SELECT r.Name
            FROM   UserRoles ur
            JOIN   Roles r ON r.Id = ur.RoleId
            WHERE  ur.UserId = @UserId
            LIMIT 1;
            """,
            new { UserId = userId });
        return role;
    }
}
