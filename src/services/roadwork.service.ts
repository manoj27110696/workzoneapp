import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { map } from 'rxjs/operators';
import { RoadworkProject } from '../models/roadwork-project.model';

const STORAGE_KEY = 'roadwork_projects';

@Injectable({ providedIn: 'root' })
export class RoadworkService {

  constructor(private http: HttpClient) { }

  private readStorage(): RoadworkProject[] {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
  }

  private writeStorage(projects: RoadworkProject[]): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
  }

  getAll(): Observable<RoadworkProject[]> {
    return of(this.readStorage());
  }

  getById(id: string): Observable<RoadworkProject> {
    const project = this.readStorage().find(p => p.id === id);
    if (!project) throw new Error(`Project ${id} not found`);
    return of(project);
  }

  save(project: RoadworkProject): Observable<RoadworkProject> {
    const all = this.readStorage();
    if (project.id) {
      const idx = all.findIndex(p => p.id === project.id);
      if (idx >= 0) all[idx] = project; else all.push(project);
    } else {
      project = { ...project, id: crypto.randomUUID() };
      all.push(project);
    }
    this.writeStorage(all);
    return of(project);
  }

  saveMany(projects: RoadworkProject[]): Observable<RoadworkProject[]> {
    const saved = projects.map(p => {
      if (!p.id) p = { ...p, id: crypto.randomUUID() };
      return p;
    });
    const all = this.readStorage();
    saved.forEach(p => {
      const idx = all.findIndex(e => e.id === p.id);
      if (idx >= 0) all[idx] = p; else all.push(p);
    });
    this.writeStorage(all);
    return of(saved);
  }

  delete(id: string): Observable<void> {
    this.writeStorage(this.readStorage().filter(p => p.id !== id));
    return of(void 0);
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
