import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';

export interface AzureMapsRouteResponse {
    routes: Array<{
        legs: Array<{
            summary: { travelTimeInSeconds: number };
            points: Array<{ latitude: number; longitude: number }>;
        }>;
    }>;
}

@Injectable({ providedIn: 'root' })
export class AzureMapsRoutingService {
    private readonly endpoint =
        'https://atlas.microsoft.com/route/directions/json?api-version=1.0';

    constructor(private readonly http: HttpClient) { }

    getRoute(
        start: [number, number],
        end: [number, number]
    ): Observable<AzureMapsRouteResponse> {
        const [startLng, startLat] = start;
        const [endLng, endLat] = end;
        const url = `${this.endpoint}` +
            `&subscription-key=${environment.azureMapsKey}` +
            `&query=${startLat},${startLng}:${endLat},${endLng}` +
            `&travelMode=car`;
        return this.http.get<AzureMapsRouteResponse>(url);
    }
}
