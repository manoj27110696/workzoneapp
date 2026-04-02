namespace RoadworkPlanner.Api.Features.Auth;

public interface IAuthRepository
{
    Task InitializeAsync();
    Task<UserEntity?> GetUserByEmailAsync(string email, CancellationToken ct = default);
    Task<string?> GetUserRoleAsync(long userId, CancellationToken ct = default);
}
