namespace RoadworkPlanner.Api.Features.Projects;

public interface IRoadworkProjectsRepository
{
    Task InitializeAsync(CancellationToken cancellationToken = default);

    Task<IReadOnlyList<RoadworkProjectDto>> GetAllAsync(CancellationToken cancellationToken = default);

    Task<RoadworkProjectDto?> GetByIdAsync(string id, CancellationToken cancellationToken = default);

    Task<RoadworkProjectDto> CreateAsync(UpsertRoadworkProjectRequest request, CancellationToken cancellationToken = default);

    Task<RoadworkProjectDto?> UpdateAsync(string id, UpsertRoadworkProjectRequest request, CancellationToken cancellationToken = default);

    Task<bool> DeleteAsync(string id, CancellationToken cancellationToken = default);
}