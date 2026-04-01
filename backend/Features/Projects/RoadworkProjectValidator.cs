namespace RoadworkPlanner.Api.Features.Projects;

public sealed record ValidationError(string Field, string Message);

public static class RoadworkProjectValidator
{
    public static List<ValidationError> Validate(UpsertRoadworkProjectRequest request)
    {
        var errors = new List<ValidationError>();

        if (string.IsNullOrWhiteSpace(request.ProjectName))
            errors.Add(new("projectName", "Project name is required."));
        else if (request.ProjectName.Length > 200)
            errors.Add(new("projectName", "Project name must be 200 characters or fewer."));

        if (string.IsNullOrWhiteSpace(request.Description))
            errors.Add(new("description", "Description is required."));
        else if (request.Description.Length > 2000)
            errors.Add(new("description", "Description must be 2000 characters or fewer."));

        if (string.IsNullOrWhiteSpace(request.Location))
            errors.Add(new("location", "Location is required."));
        else if (request.Location.Length > 300)
            errors.Add(new("location", "Location must be 300 characters or fewer."));

        if (string.IsNullOrWhiteSpace(request.RoadSegment))
            errors.Add(new("roadSegment", "Road segment is required."));
        else if (request.RoadSegment.Length > 300)
            errors.Add(new("roadSegment", "Road segment must be 300 characters or fewer."));

        if (string.IsNullOrWhiteSpace(request.StartDate))
            errors.Add(new("startDate", "Start date is required."));
        else if (!TryParseDate(request.StartDate))
            errors.Add(new("startDate", "Start date is not a valid date."));

        if (string.IsNullOrWhiteSpace(request.EndDate))
            errors.Add(new("endDate", "End date is required."));
        else if (!TryParseDate(request.EndDate))
            errors.Add(new("endDate", "End date is not a valid date."));

        if (TryParseDate(request.StartDate) && TryParseDate(request.EndDate))
        {
            var start = ParseDate(request.StartDate);
            var end = ParseDate(request.EndDate);
            if (start > end)
                errors.Add(new("endDate", "End date must be on or after start date."));
        }

        ValidateCoordinate(errors, request.Lat, "lat", -90, 90, "Latitude");
        ValidateCoordinate(errors, request.Lng, "lng", -180, 180, "Longitude");

        if (request.HeadLat.HasValue)
            ValidateCoordinate(errors, request.HeadLat.Value, "headLat", -90, 90, "Head latitude");
        if (request.HeadLng.HasValue)
            ValidateCoordinate(errors, request.HeadLng.Value, "headLng", -180, 180, "Head longitude");
        if (request.TailLat.HasValue)
            ValidateCoordinate(errors, request.TailLat.Value, "tailLat", -90, 90, "Tail latitude");
        if (request.TailLng.HasValue)
            ValidateCoordinate(errors, request.TailLng.Value, "tailLng", -180, 180, "Tail longitude");

        if (request.ImpactLevel is not null &&
            request.ImpactLevel is not ("Low" or "Medium" or "High"))
            errors.Add(new("impactLevel", "Impact level must be Low, Medium, or High."));

        if (request.Status is not null &&
            request.Status is not ("Draft" or "Active" or "Completed"))
            errors.Add(new("status", "Status must be Draft, Active, or Completed."));

        return errors;
    }

    private static void ValidateCoordinate(List<ValidationError> errors, double value, string field, double min, double max, string label)
    {
        if (value < min || value > max)
            errors.Add(new(field, $"{label} must be between {min} and {max}."));
    }

    private static bool TryParseDate(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return false;
        return DateOnly.TryParse(value, out _)
            || DateTime.TryParse(value, out _);
    }

    private static DateTime ParseDate(string? value)
    {
        if (DateOnly.TryParse(value, out var d)) return d.ToDateTime(TimeOnly.MinValue);
        DateTime.TryParse(value, out var dt);
        return dt;
    }
}
