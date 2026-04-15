import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../environments/environment';
import { ProjectAiMode, ProjectAiRequest, ProjectAiResponse } from '../models/project-ai-response.model';

const API_URL = `${environment.apiBaseUrl}/api/ai/project-assistant`;

@Injectable({ providedIn: 'root' })
export class ProjectAiService {
  constructor(private http: HttpClient) {}

  generate(projectId: string, mode: ProjectAiMode, extras?: { question?: string; scenario?: string }): Observable<ProjectAiResponse> {
    const payload: ProjectAiRequest = {
      projectId,
      mode,
      question: extras?.question,
      scenario: extras?.scenario,
    };

    return this.http.post<ProjectAiResponse>(API_URL, payload);
  }
}
