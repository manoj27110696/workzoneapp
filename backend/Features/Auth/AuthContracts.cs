namespace RoadworkPlanner.Api.Features.Auth;

public record LoginRequest(string Email, string Password);

public record LoginResponse(
    string Token,
    string Email,
    string FirstName,
    string LastName,
    string Role,
    string RedirectUrl);

public record UserEntity(
    long Id,
    string FirstName,
    string LastName,
    string Email,
    string PhoneNumber,
    string PasswordHash);

public record RoleEntity(int Id, string Name);
