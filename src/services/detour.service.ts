import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import { DetourRequest, DetourResponse } from '../models/detour.model';

@Injectable({ providedIn: 'root' })
export class DetourService {
    private readonly endpoint = `${environment.apiBaseUrl}/api/projects/segments/detours`;

    constructor(private readonly http: HttpClient) { }

    calculateDetour(request: DetourRequest): Observable<DetourResponse> {
        return this.http.post<DetourResponse>(this.endpoint, request);
    }
}