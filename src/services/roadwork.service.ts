import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, forkJoin, of } from 'rxjs';
import { map } from 'rxjs/operators';
import { RoadworkProject } from '../models/roadwork-project.model';
import { environment } from 'src/enviroments/enviroment';

@Injectable({ providedIn: 'root' })
export class RoadworkService {
  private readonly projectsUrl = `${environment.apiBaseUrl}/projects`;

  constructor(private http: HttpClient) { }

  getAll(): Observable<RoadworkProject[]> {
    return this.http.get<RoadworkProject[]>(this.projectsUrl);
  }

  getById(id: string): Observable<RoadworkProject> {
    return this.http.get<RoadworkProject>(`${this.projectsUrl}/${id}`);
  }

  save(project: RoadworkProject): Observable<RoadworkProject> {
    if (project.id) {
      return this.http.put<RoadworkProject>(`${this.projectsUrl}/${project.id}`, project);
    }

    return this.http.post<RoadworkProject>(this.projectsUrl, project);
  }

  saveMany(projects: RoadworkProject[]): Observable<RoadworkProject[]> {
    if (projects.length === 0) {
      return of([]);
    }

    return forkJoin(projects.map(project => this.save(project)));
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(`${this.projectsUrl}/${id}`);
  }

  importFromEventsJson(): Observable<RoadworkProject[]> {
    return this.http.get<any[]>('/assets/roadwork-events.json').pipe(
      map(events => events.map(e => this.mapEventToProject(e)))
    );
  }

  private mapEventToProject(event: any): RoadworkProject {
    const severity = parseInt(event.Severity || '3', 10);
    const impactLevel: 'Low' | 'Medium' | 'High' =
      event.FullClosure ? 'High' :
        severity >= 4 ? 'High' :
          severity >= 3 ? 'Medium' : 'Low';
    const loc = event.HeadLocation;
    const roadwayName: string = loc?.RoadwayName || '';
    const segment = loc
      ? `${roadwayName} — ${loc.UpstreamLocation || ''} to ${loc.DownstreamLocation || ''}`
      : roadwayName;
    const toDateStr = (iso: string) =>
      iso ? new Date(iso).toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }) : '';
    return {
      projectName: roadwayName,
      description: event.Description || '',
      location: loc?.County ? `${loc.County}, OH` : '',
      roadSegment: segment,
      lat: loc?.Latitude ?? 0,
      lng: loc?.Longitude ?? 0,
      startDate: toDateStr(event.ScheduleStart),
      endDate: toDateStr(event.ScheduleEnd),
      impactLevel,
      estimatedDailyTraffic: 0,
      status: event.IsActive ? 'Active' : 'Draft',
      workZoneLines: event.WorkZoneLines ?? [],
    };
  }

  parseCsv(csvText: string): Partial<RoadworkProject>[] {
    const lines = csvText.trim().split('\n');
    if (lines.length < 2) return [];
    const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
    return lines.slice(1).map(line => {
      const values = line.split(',').map(v => v.trim().replace(/^"|"$/g, ''));
      const obj: any = {};
      headers.forEach((h, i) => obj[h] = values[i] ?? '');
      return {
        projectName: obj['project_name'] || obj['name'] || '',
        description: obj['description'] || '',
        location: obj['location'] || '',
        lat: parseFloat(obj['lat'] || obj['latitude'] || '0'),
        lng: parseFloat(obj['lng'] || obj['longitude'] || '0'),
        roadSegment: obj['road_segment'] || obj['segment'] || '',
        startDate: obj['start_date'] || '',
        endDate: obj['end_date'] || '',
        impactLevel: obj['impact_level'] || 'Medium',
        estimatedDailyTraffic: parseInt(obj['daily_traffic'] || obj['estimated_daily_traffic'] || '0', 10),
        status: 'Draft' as const,
      };
    }).filter(p => p.projectName);
  }
}
