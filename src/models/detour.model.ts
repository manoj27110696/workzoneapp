export interface DetourPoint {
    latitude: number;
    longitude: number;
}

export interface DetourSummary {
    travelTimeInSeconds: number;
    lengthInMeters: number;
    trafficDelayInSeconds: number;
}

export interface DetourRoute {
    summary: DetourSummary;
    points: DetourPoint[];
}

export interface DetourResponse {
    projectId: string;
    alternatives: DetourRoute[];
}

export interface DetourRequest {
    projectId: string;
    startLatitude: number;
    startLongitude: number;
    endLatitude: number;
    endLongitude: number;
    workZoneGeometry: DetourPoint[];
    /** Snapped GPS coordinates of the blocked road segment ([lng, lat] pairs from routePath). */
    blockedSegmentPoints?: DetourPoint[];
    maxAlternatives?: number;
}