import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, forkJoin } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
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
    const constructions$ = this.http.get<any>('/assets/roadwork-events.json').pipe(
      map((payload) => Array.isArray(payload?.value) ? payload.value : []),
      catchError(() => of([]))
    );

    const events$ = this.http.get<any[]>('/assets/roadwork-events.json').pipe(
      catchError(() => of([]))
    );

    return forkJoin({ constructions: constructions$, events: events$ }).pipe(
      map(({ constructions, events }) => {
        const constructionProjects = constructions
          .map((construction: any) => this.mapConstructionToProject(construction))
          .filter((project: RoadworkProject | null): project is RoadworkProject => project !== null);

        if (constructionProjects.length > 0) {
          return constructionProjects;
        }

        return events.map((event) => this.mapEventToProject(event));
      })
    );
  }

  private mapConstructionToProject(construction: any): RoadworkProject | null {
    const routePath = this.parsePolylineToPositions(
      construction?.WorkZoneLines?.[0]?.Polyline ??
      construction?.workZoneLines?.[0]?.Polyline ??
      construction?.Polyline
    );

    const rawLat = Number(construction?.Latitude);
    const rawLng = Number(construction?.Longitude);
    const lat = this.isValidLatLng(rawLat, rawLng) ? rawLat : (routePath[0]?.[1] ?? NaN);
    const lng = this.isValidLatLng(rawLat, rawLng) ? rawLng : (routePath[0]?.[0] ?? NaN);

    if (!this.isValidLatLng(lat, lng)) {
      return null;
    }

    return {
      id: construction?.Id || construction?.WorkZoneProjectId,
      projectName: construction?.RouteName || 'ODOT Planned Roadwork',
      description: construction?.Description || '',
      location: construction?.Location || construction?.District || 'Ohio',
      roadSegment: this.buildRoadSegment(construction),
      headLat: lat,
      headLng: lng,
      tailLat: routePath.length ? routePath[routePath.length - 1][1] : lat,
      tailLng: routePath.length ? routePath[routePath.length - 1][0] : lng,
      lat,
      lng,
      startDate: this.toDateStr(construction?.StartDate),
      endDate: this.toDateStr(construction?.EndDate),
      impactLevel: this.mapConstructionImpactLevel(construction?.Level),
      estimatedDailyTraffic: 0,
      status: this.mapConstructionStatus(construction?.Status),
      routePath,
    };
  }

  private buildRoadSegment(construction: any): string {
    const routeName = construction?.RouteName || '';
    const direction = construction?.Direction || '';
    const location = construction?.Location || '';
    return [routeName, direction, location].filter((part: string) => !!part?.trim()).join(' - ');
  }

  private toDateStr(value: string): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-US', {
      month: '2-digit',
      day: '2-digit',
      year: 'numeric'
    });
  }

  private mapConstructionImpactLevel(level: unknown): 'Low' | 'Medium' | 'High' {
    const normalized = String(level ?? '').trim().toLowerCase();
    if (normalized === 'high') return 'High';
    if (normalized === 'low') return 'Low';
    return 'Medium';
  }

  private mapConstructionStatus(status: unknown): 'Draft' | 'Active' | 'Completed' {
    const normalized = String(status ?? '').trim().toLowerCase();
    if (normalized.includes('complete') || normalized.includes('close') || normalized.includes('ended')) {
      return 'Completed';
    }
    if (normalized.includes('active') || normalized.includes('open') || normalized.includes('planned')) {
      return 'Active';
    }
    return 'Draft';
  }

  private parsePolylineToPositions(polyline: unknown): [number, number][] {
    if (!Array.isArray(polyline) || polyline.length === 0) {
      return [];
    }

    const numberList = polyline.every((item) => typeof item === 'number');
    if (numberList) {
      const coords = polyline as number[];
      const positions: [number, number][] = [];
      for (let i = 0; i + 1 < coords.length; i += 2) {
        const lng = Number(coords[i]);
        const lat = Number(coords[i + 1]);
        if (this.isValidLatLng(lat, lng)) {
          positions.push([lng, lat]);
        }
      }
      return positions;
    }

    const positions: [number, number][] = [];
    for (const point of polyline as any[]) {
      if (Array.isArray(point) && point.length >= 2) {
        const lng = Number(point[0]);
        const lat = Number(point[1]);
        if (this.isValidLatLng(lat, lng)) {
          positions.push([lng, lat]);
        }
      }
    }

    return positions;
  }

  private isValidLatLng(lat: number, lng: number): boolean {
    return Number.isFinite(lat) && Number.isFinite(lng) &&
      lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 &&
      !(lat === 0 && lng === 0);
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
      headLat: loc?.Latitude ?? 0,
      headLng: loc?.Longitude ?? 0,
      tailLat: event?.TailLocation?.Latitude ?? loc?.Latitude ?? 0,
      tailLng: event?.TailLocation?.Longitude ?? loc?.Longitude ?? 0,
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
        headLat: parseFloat(obj['head_lat'] || obj['head_latitude'] || obj['lat'] || obj['latitude'] || '0'),
        headLng: parseFloat(obj['head_lng'] || obj['head_longitude'] || obj['lng'] || obj['longitude'] || '0'),
        tailLat: parseFloat(obj['tail_lat'] || obj['tail_latitude'] || obj['lat'] || obj['latitude'] || '0'),
        tailLng: parseFloat(obj['tail_lng'] || obj['tail_longitude'] || obj['lng'] || obj['longitude'] || '0'),
        lat: parseFloat(obj['lat'] || obj['latitude'] || obj['head_lat'] || obj['head_latitude'] || '0'),
        lng: parseFloat(obj['lng'] || obj['longitude'] || obj['head_lng'] || obj['head_longitude'] || '0'),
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
