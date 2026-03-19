import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { RoadworkProject } from '../models/roadwork-project.model';

const STORAGE_KEY = 'roadwork_projects';

@Injectable({ providedIn: 'root' })
export class RoadworkService {

  constructor(private http: HttpClient) {}

  getAll(): RoadworkProject[] {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  }

  getById(id: string): RoadworkProject | undefined {
    return this.getAll().find(p => p.id === id);
  }

  save(project: RoadworkProject): RoadworkProject {
    const all = this.getAll();
    if (project.id) {
      const idx = all.findIndex(p => p.id === project.id);
      if (idx > -1) {
        all[idx] = project;
      } else {
        all.push(project);
      }
    } else {
      project.id = crypto.randomUUID();
      project.createdAt = new Date().toISOString();
      all.push(project);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    return project;
  }

  delete(id: string): void {
    const updated = this.getAll().filter(p => p.id !== id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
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
