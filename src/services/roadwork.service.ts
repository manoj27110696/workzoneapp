import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, forkJoin } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { RoadworkProject } from '../models/roadwork-project.model';
import { environment } from '../environments/environment';

const API_URL = `${environment.apiBaseUrl}/api/projects`;

@Injectable({ providedIn: 'root' })
export class RoadworkService {

  constructor(private http: HttpClient) { }

  getAll(): Observable<RoadworkProject[]> {
    return this.http.get<RoadworkProject[]>(API_URL);
  }

  getById(id: string): Observable<RoadworkProject> {
    return this.http.get<RoadworkProject>(`${API_URL}/${id}`);
  }

  save(project: RoadworkProject): Observable<RoadworkProject> {
    if (project.id) {
      return this.http.put<RoadworkProject>(`${API_URL}/${project.id}`, project);
    }
    return this.http.post<RoadworkProject>(API_URL, project);
  }

  saveMany(projects: RoadworkProject[]): Observable<RoadworkProject[]> {
    const requests = projects.map(p =>
      p.id
        ? this.http.put<RoadworkProject>(`${API_URL}/${p.id}`, p)
        : this.http.post<RoadworkProject>(API_URL, p)
    );
    if (requests.length === 0) return of([]);
    return forkJoin(requests);
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(`${API_URL}/${id}`);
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
    const result = this.parseCsvWithValidation(csvText);
    return result.validProjects;
  }

  parseCsvWithValidation(csvText: string, existingProjects: RoadworkProject[] = []): CsvParseResult {
    const errors: CsvValidationError[] = [];
    const validProjects: Partial<RoadworkProject>[] = [];
    const lines = csvText.trim().split('\n');

    if (lines.length < 2) {
      errors.push({ row: 0, field: 'file', message: 'CSV must have a header row and at least one data row.' });
      return { validProjects, errors, duplicates: [] };
    }

    const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));

    const requiredHeaders = ['project_name', 'name'];
    const hasNameHeader = requiredHeaders.some(rh => headers.includes(rh));
    if (!hasNameHeader) {
      errors.push({ row: 0, field: 'header', message: 'CSV must contain a "project_name" or "name" column.' });
      return { validProjects, errors, duplicates: [] };
    }

    const seenKeys = new Set<string>();
    const duplicates: CsvDuplicateEntry[] = [];

    // Normalize date to YYYY-MM-DD for consistent duplicate key comparison
    const normalizeDate = (d: string | undefined): string => {
      if (!d) return '';
      const parsed = new Date(d);
      return isNaN(parsed.getTime()) ? d : parsed.toISOString().split('T')[0];
    };

    // Build a set of existing project keys for duplicate detection
    const existingKeys = new Set(existingProjects.map(p =>
      `${normalizeDate(p.startDate)}|${normalizeDate(p.endDate)}|${p.headLat}|${p.headLng}|${p.tailLat}|${p.tailLng}`
    ));

    const duplicateRowNumbers = new Set<number>();

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const values = line.split(',').map(v => v.trim().replace(/^"|"$/g, ''));
      const obj: any = {};
      headers.forEach((h, idx) => obj[h] = values[idx] ?? '');

      const rowNum = i + 1; // 1-based row number (accounting for header)
      const rowErrors: string[] = [];

      // Required field: projectName
      const projectName = (obj['project_name'] || obj['name'] || '').trim();
      if (!projectName) {
        rowErrors.push('Project Name is required.');
      }

      // Required field: location
      const location = (obj['location'] || '').trim();
      if (!location) {
        rowErrors.push('Location is required.');
      }

      // Required field: roadSegment
      const roadSegment = (obj['road_segment'] || obj['segment'] || '').trim();
      if (!roadSegment) {
        rowErrors.push('Road Segment is required.');
      }

      // Required field: startDate
      const startDate = (obj['start_date'] || '').trim();
      if (!startDate) {
        rowErrors.push('Start Date is required.');
      } else if (isNaN(Date.parse(startDate))) {
        rowErrors.push(`Start Date "${startDate}" is not a valid date.`);
      }

      // Required field: endDate
      const endDate = (obj['end_date'] || '').trim();
      if (!endDate) {
        rowErrors.push('End Date is required.');
      } else if (isNaN(Date.parse(endDate))) {
        rowErrors.push(`End Date "${endDate}" is not a valid date.`);
      }

      // Date range validation
      if (startDate && endDate && !isNaN(Date.parse(startDate)) && !isNaN(Date.parse(endDate))) {
        if (new Date(startDate) > new Date(endDate)) {
          rowErrors.push('Start Date cannot be after End Date.');
        }
      }

      // Parse coordinates BEFORE validation
      const parsedHeadLat = parseFloat(obj['head_lat'] || obj['head_latitude'] || obj['lat'] || obj['latitude'] || '0');
      const parsedHeadLng = parseFloat(obj['head_lng'] || obj['head_longitude'] || obj['lng'] || obj['longitude'] || '0');
      const parsedTailLat = parseFloat(obj['tail_lat'] || obj['tail_latitude'] || '0');
      const parsedTailLng = parseFloat(obj['tail_lng'] || obj['tail_longitude'] || '0');

      // Coordinate validation (optional but must be valid numbers if provided)
      if (!isNaN(parsedHeadLat) && (parsedHeadLat < -90 || parsedHeadLat > 90)) {
        rowErrors.push(`Head Latitude ${parsedHeadLat} must be between -90 and 90.`);
      }
      if (!isNaN(parsedHeadLng) && (parsedHeadLng < -180 || parsedHeadLng > 180)) {
        rowErrors.push(`Head Longitude ${parsedHeadLng} must be between -180 and 180.`);
      }

      // Build duplicate key from normalized dates and coordinates
      const dupKey = `${normalizeDate(startDate)}|${normalizeDate(endDate)}|${parsedHeadLat}|${parsedHeadLng}|${parsedTailLat}|${parsedTailLng}`;

      // Duplicate detection: within CSV
      let isDuplicate = false;
      if (seenKeys.has(dupKey)) {
        duplicates.push({ row: rowNum, projectName, reason: 'Duplicate within CSV: same dates and coordinates as another row.' });
        isDuplicate = true;
      }
      // Duplicate detection: against existing projects in DB
      if (existingKeys.has(dupKey)) {
        duplicates.push({ row: rowNum, projectName, reason: 'Duplicate in database: a project with the same dates and coordinates already exists.' });
        isDuplicate = true;
      }
      seenKeys.add(dupKey);

      if (isDuplicate) {
        duplicateRowNumbers.add(rowNum);
        continue; // Skip duplicate rows — do not add to validProjects
      }

      if (rowErrors.length > 0) {
        rowErrors.forEach(msg => errors.push({ row: rowNum, field: projectName || `Row ${rowNum}`, message: msg }));
        continue; // Skip invalid rows
      }

      validProjects.push({
        projectName,
        description: obj['description'] || '',
        location,
        headLat: isNaN(parsedHeadLat) ? 0 : parsedHeadLat,
        headLng: isNaN(parsedHeadLng) ? 0 : parsedHeadLng,
        tailLat: parsedTailLat,
        tailLng: parsedTailLng,
        lat: isNaN(parsedHeadLat) ? 0 : parsedHeadLat,
        lng: isNaN(parsedHeadLng) ? 0 : parsedHeadLng,
        roadSegment,
        startDate,
        endDate,
        status: 'Draft' as const,
      });
    }

    return { validProjects, errors, duplicates };
  }
}

export interface CsvValidationError {
  row: number;
  field: string;
  message: string;
}

export interface CsvDuplicateEntry {
  row: number;
  projectName: string;
  reason: string;
}

export interface CsvParseResult {
  validProjects: Partial<RoadworkProject>[];
  errors: CsvValidationError[];
  duplicates: CsvDuplicateEntry[];
}
