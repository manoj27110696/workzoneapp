using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.IdentityModel.Tokens;

namespace RoadworkPlanner.Api.Features.Auth;

public sealed class JwtTokenService(IConfiguration config)
{
    private const int ExpiryHours = 8;

    public string Generate(UserEntity user, string role)
    {
        var secret = config["Jwt:Secret"]
            ?? Environment.GetEnvironmentVariable("JWT_SECRET")
            ?? throw new InvalidOperationException("JWT secret is not configured.");

        var key  = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);

        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub,   user.Id.ToString()),
            new Claim(JwtRegisteredClaimNames.Email, user.Email),
            new Claim(ClaimTypes.GivenName,          user.FirstName),
            new Claim(ClaimTypes.Surname,            user.LastName),
            new Claim(ClaimTypes.Role,               role),
            new Claim(JwtRegisteredClaimNames.Jti,   Guid.NewGuid().ToString()),
        };

        var token = new JwtSecurityToken(
            issuer:   "RoadworkPlanner",
            audience: "RoadworkPlannerApp",
            claims:   claims,
            expires:  DateTime.UtcNow.AddHours(ExpiryHours),
            signingCredentials: creds);

        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}
