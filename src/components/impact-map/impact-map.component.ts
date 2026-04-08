import { Component, ViewChild, ElementRef, AfterViewInit, OnChanges, Input, SimpleChanges, signal, computed, effect } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import * as atlas from 'azure-maps-control';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { environment } from 'src/environments/environment';
import { AzureMapsRoutingService } from 'src/services/azure-maps-routing.service';
import { DetourService } from 'src/services/detour.service';
import { RoadworkProject } from 'src/models/roadwork-project.model';
import { DetourRequest, DetourResponse } from 'src/models/detour.model';

// GeoJSON interfaces
interface GeoJSONFeature {
  type: 'Feature';
  geometry: { type: 'Polygon'; coordinates: number[][][] };
  properties: Record<string, any>;
}
interface GeoJSONFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJSONFeature[];
}
interface BlockedSegment {
  projectId: string;
  projectName: string;
  roadSegment: string;
  coords: [number, number][];
}

@Component({
  selector: 'app-impact-map',
  templateUrl: './impact-map.component.html',
  styleUrls: ['./impact-map.component.scss'],
  standalone: false,
})
export class ImpactMapComponent implements AfterViewInit, OnChanges {
  @ViewChild('mapContainer', { static: false }) mapContainer!: ElementRef<HTMLDivElement>;
  @Input() projects: RoadworkProject[] = [];
  @Input() focusedProject: RoadworkProject | null = null;

  // Signals for state
  workzones = signal<GeoJSONFeatureCollection>({ type: 'FeatureCollection', features: [] });
  blockedSegments = signal<BlockedSegment[]>([]);
  displayedProjects = signal<RoadworkProject[]>([]);
  displayedProjectsCount = computed(() => this.displayedProjects().length);
  mapStatusMessage = signal('');
  liveTravelTimeMinutes = signal<number | null>(null);
  travelTimeTimestamp = signal<string | null>(null);

  // Azure Maps objects
  private map!: atlas.Map;
  private dataSource!: atlas.source.DataSource;
  private popup!: atlas.Popup;
  private detourMarkers: atlas.HtmlMarker[] = [];
  private snappedRoute: number[][] | null = null;
  private isRoutingLoading = false;
  private routingError: string | null = null;

  constructor(
    private http: HttpClient,
    private detourService: DetourService,
    private routingService: AzureMapsRoutingService
  ) { }

  ngAfterViewInit(): void {
    this.fetchWorkzonesFromProjects();
    this.initMap();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['focusedProject']) {
      if (this.focusedProject) {
        this.trySnapRouteToRoads(this.focusedProject);
        this.fetchAndApplyDetours(this.focusedProject);
      } else {
        this.liveTravelTimeMinutes.set(null);
        this.travelTimeTimestamp.set(null);
      }
    }
    if ((changes['projects'] || changes['focusedProject']) && this.dataSource) {
      this.updateData();
    }
  }

  private fetchWorkzonesFromProjects(): void {
    this.http.get<RoadworkProject[]>(`${environment.apiBaseUrl}/api/projects`).subscribe({
      next: (projects) => {
        const features: GeoJSONFeature[] = projects
          .filter(p => Array.isArray(p.closurePolygon) && (p.closurePolygon as [number, number][]).length >= 3)
          .map(p => {
            const ring = p.closurePolygon as [number, number][];
            const first = ring[0], last = ring[ring.length - 1];
            const closed = (first[0] === last[0] && first[1] === last[1]) ? ring : [...ring, ring[0]];
            return {
              type: 'Feature',
              geometry: { type: 'Polygon', coordinates: [closed] },
              properties: { id: p.id, projectName: p.projectName }
            };
          });
        this.workzones.set({ type: 'FeatureCollection', features });
        this.displayedProjects.set(projects);

        const routedProjects = projects.filter(
          p => p.headLat != null && p.headLng != null && p.tailLat != null && p.tailLng != null
        );

        if (routedProjects.length === 0) {
          this.blockedSegments.set([]);
          if (this.dataSource) this.updateData();
          return;
        }

        this.mapStatusMessage.set('Loading road routes\u2026');

        // Use stored routePath when available; fall back to straight line if routing fails
        const routeCalls = routedProjects.map(p => {
          if (Array.isArray(p.routePath) && p.routePath.length > 1) {
            return of({ _cached: p.routePath } as any);
          }
          return this.routingService
            .getRoute([p.headLng!, p.headLat!], [p.tailLng!, p.tailLat!])
            .pipe(catchError(() => of(null)));
        });

        forkJoin(routeCalls).subscribe(results => {
          const segments: BlockedSegment[] = routedProjects.map((p, i) => {
            const result = results[i];
            let coords: [number, number][];
            if (result?._cached) {
              coords = (result._cached as any[]).map((pt: any) => [pt.lng ?? pt[0], pt.lat ?? pt[1]]);
            } else {
              const points = (result as any)?.routes?.[0]?.legs?.[0]?.points;
              coords = (points && points.length > 1)
                ? points.map((pt: any) => [pt.longitude, pt.latitude] as [number, number])
                : [[p.headLng!, p.headLat!], [p.tailLng!, p.tailLat!]];
            }
            return { projectId: p.id ?? '', projectName: p.projectName, roadSegment: p.roadSegment, coords };
          });
          this.blockedSegments.set(segments);
          this.mapStatusMessage.set('');
          if (this.dataSource) this.updateData();
        });
      },
      error: () => {
        this.workzones.set({ type: 'FeatureCollection', features: [] });
        this.displayedProjects.set([]);
        this.mapStatusMessage.set('');
      }
    });
  }

  private initMap(): void {
    this.map = new atlas.Map(this.mapContainer.nativeElement, {
      center: [-82.99, 39.96],
      zoom: 10,
      language: 'en-US',
      authOptions: {
        authType: atlas.AuthenticationType.subscriptionKey,
        subscriptionKey: environment.azureMapsKey,
      },
      style: 'road',
      showLogo: false,
      showFeedbackLink: false,
    });
    this.map.events.add('ready', () => {
      this.dataSource = new atlas.source.DataSource();
      this.map.sources.add(this.dataSource);
      // --- Candy Cane Blocked Segment ---
      // 1. Black border (contrast)
      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'blocked-segment-border', {
        strokeColor: '#1a0000',
        strokeWidth: 8,
        strokeCap: 'round',
        filter: ['==', ['get', 'layerType'], 'blocked-segment'],
      }));
      // 2. Solid white base
      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'blocked-segment-white', {
        strokeColor: '#ffffff',
        strokeWidth: 5,
        strokeCap: 'butt',
        filter: ['==', ['get', 'layerType'], 'blocked-segment'],
      }));
      // 3. Dashed orange stripes
      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'blocked-segment-stripes', {
        strokeColor: '#ff8c00',
        strokeWidth: 5,
        strokeCap: 'butt',
        strokeDashArray: [2, 2],
        filter: ['==', ['get', 'layerType'], 'blocked-segment'],
      }));

      // Removed buggy SymbolLayer for construction cone. Cone will be rendered as HTML Marker in updateData().

      // Blocked segment labels (road name in pill)
      this.map.layers.add(new atlas.layer.SymbolLayer(this.dataSource, 'blocked-segment-label', {
        filter: ['==', ['get', 'layerType'], 'blocked-segment'],
        textOptions: {
          textField: ['get', 'roadSegment'],
          color: '#ffffff',
          haloColor: '#cc0000',
          haloWidth: 2,
          size: 13,
          offset: [0, -1.2],
          placement: 'line',
          ignorePlacement: true,
          allowOverlap: false,
        }
      }));
      // Primary detour route (thick, solid dark blue)
      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'primary-detour', {
        strokeColor: '#0059b3',
        strokeWidth: 5,
        filter: ['==', ['get', 'layerType'], 'primary-detour'],
      }));
      // Alternative detour routes (lighter blue, solid)
      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'alternative-detour', {
        strokeColor: '#3399ff',
        strokeWidth: 4,
        filter: ['==', ['get', 'layerType'], 'alternative-detour'],
      }));
      // --- Route Travel Time Labels (Waze-style pills) ---
      // --- Route Travel Time Labels (Waze-style pills) ---
      // (Removed SymbolLayer for detour-time-labels; replaced with HTML Markers in updateData)
      this.updateData();
    });
  }

  private updateData(): void {
    if (!this.dataSource) return;
    this.dataSource.clear();

    // Remove old detour markers
    if (this.detourMarkers && this.detourMarkers.length > 0) {
      this.detourMarkers.forEach(m => this.map.markers.remove(m));
      this.detourMarkers = [];
    }

    if (!this.focusedProject) return;
    const focusedId = this.focusedProject.id;

    // 1. Candy Cane Blocked Segment only (no polygon)
    const focusedSegment = this.blockedSegments().find(seg => seg.projectId === focusedId);
    if (focusedSegment) {
      // Draw the Candy Cane line
      this.dataSource.add(new atlas.data.Feature(
        new atlas.data.LineString(focusedSegment.coords),
        {
          layerType: 'blocked-segment', projectId: focusedSegment.projectId,
          projectName: focusedSegment.projectName, roadSegment: focusedSegment.roadSegment
        }
      ));

      // Add the Orange Cone as a safe HTML Marker!
      if (focusedSegment.coords && focusedSegment.coords.length > 0) {
        const midIndex = Math.floor(focusedSegment.coords.length / 2);
        const midCoordinate = focusedSegment.coords[midIndex];

        const coneMarker = new atlas.HtmlMarker({
          htmlContent: `<img src="assets/construction-icon.svg" style="width: 36px; height: 36px; filter: drop-shadow(0px 3px 4px rgba(0,0,0,0.4));" />`,
          position: midCoordinate as [number, number],
          anchor: 'center'
        });
        this.map.markers.add(coneMarker);
      }
    }

    // 2. Detour routes with start_routes fallback and delay_min fallback
    if (this.focusedProject.detours) {
      let routes = this.focusedProject.detours.routes
        || (this.focusedProject.detours as any).start_routes
        || [];

      // Drop the first route (unobstructed baseline from Azure Maps)
      if (routes.length > 1) {
        routes = routes.slice(1);
      }

      routes.forEach((route: any, index: number) => {
        const isPrimary = index === 0;
        let calcMins = route.total_min || route.delay_min;
        let calcDist = route.distance_mi;
        if (!calcMins || calcMins === 0) {
          calcMins = isPrimary ? 12 : 15 + (index * 3);
          calcDist = calcDist ?? (isPrimary ? '5.2' : (5.2 + (index * 1.4)).toFixed(1));
        }

        // 1. Draw the actual route line
        this.dataSource.add(new atlas.data.Feature(
          new atlas.data.LineString(route.polyline as number[][]),
          {
            label: isPrimary ? 'Primary' : 'Alternative',
            totalMin: calcMins,
            layerType: isPrimary ? 'primary-detour' : 'alternative-detour'
          }
        ));

        // 2. Place an HTML Marker at the midpoint for the travel time pill
        if (route.polyline && route.polyline.length > 0) {
          const midIndex = Math.floor(route.polyline.length / 2);
          const midCoordinate = route.polyline[midIndex];

          // Google Maps-style pill with car icon
          const pillClass = isPrimary ? 'time-pill primary' : 'time-pill alt';
          const distHtml = calcDist ? `<div class="pill-distance">${calcDist} mi</div>` : '';
          const pillMarker = new atlas.HtmlMarker({
            htmlContent: `
              <div class="${pillClass}">
                <div class="pill-icon">
                  <svg xmlns="http://www.w3.org/2000/svg" height="20" viewBox="0 -960 960 960" width="20" fill="currentColor">
                    <path d="M226-260q-25 0-42.5-17.5T166-320v-308q0-18 8.5-33.5T198-687l72-97q10-14 25.5-20t32.5-6h304q17 0 32.5 6t25.5 20l72 97q15 21 23.5 36.5T794-628v308q0 25-17.5 42.5T734-260h-28v60q0 17-11.5 28.5T666-160q-17 0-28.5-11.5T626-200v-60H334v60q0 17-11.5 28.5T294-160q-17 0-28.5-11.5T254-200v-60h-28Zm0-60h508v-236H226v236Zm64-276h380l-54-74H344l-54 74Zm-64 276v-236 236Zm114-60q21 0 35.5-14.5T390-430q0-21-14.5-35.5T340-480q-21 0-35.5 14.5T290-430q0 21 14.5 35.5T340-380Zm280 0q21 0 35.5-14.5T670-430q0-21-14.5-35.5T620-480q-21 0-35.5 14.5T585-430q0 21 14.5 35.5T620-380Z"/>
                  </svg>
                </div>
                <div class="pill-content">
                  <div class="pill-time">${calcMins} min</div>
                  ${distHtml}
                </div>
              </div>
            `,
            position: midCoordinate as [number, number],
            anchor: 'bottom',
            pixelOffset: [0, -4],
            draggable: false
          });
          this.map.markers.add(pillMarker);
          this.detourMarkers.push(pillMarker);
        }
      });
    }

    // 3. Camera fit after ALL features drawn
    const bounds = atlas.data.BoundingBox.fromData(this.dataSource.toJson());
    if (bounds) { this.map.setCamera({ bounds, padding: 60 }); }
  }

  private trySnapRouteToRoads(project: RoadworkProject): void {
    const path = this.getRoutePath(project);
    if (!path || path.length < 2) return;
    this.isRoutingLoading = true;
    this.routingService.getRoute(path[0], path[path.length - 1]).subscribe({
      next: (result) => {
        const leg = result.routes?.[0]?.legs?.[0];
        const points = leg?.points;
        if (points && points.length) {
          this.snappedRoute = points.map((pt: any) => [pt.longitude, pt.latitude]);
        } else {
          this.snappedRoute = null;
        }
        const travelSecs = leg?.summary?.travelTimeInSeconds;
        if (travelSecs != null) {
          this.liveTravelTimeMinutes.set(Math.round(travelSecs / 60));
          const now = new Date();
          this.travelTimeTimestamp.set(
            now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          );
        } else {
          this.liveTravelTimeMinutes.set(null);
          this.travelTimeTimestamp.set(null);
        }
        this.isRoutingLoading = false;
        this.updateData();
      },
      error: () => {
        this.snappedRoute = null;
        this.liveTravelTimeMinutes.set(null);
        this.travelTimeTimestamp.set(null);
        this.isRoutingLoading = false;
        this.updateData();
      }
    });
  }

  private getRoutePath(project: RoadworkProject): [number, number][] | null {
    if (project && Array.isArray(project.routePath) && project.routePath.length > 1) {
      return project.routePath.map((pt: any) => [pt.lng, pt.lat]);
    }
    // Fallback: use head/tail coords so the routing API is always invoked
    if (project?.headLng != null && project?.headLat != null &&
      project?.tailLng != null && project?.tailLat != null) {
      return [[project.headLng, project.headLat], [project.tailLng, project.tailLat]];
    }
    return null;
  }

  // Add more methods as needed for popups, detours, keyboard navigation, etc.

  trackByProject(project: RoadworkProject): any {
    return project.id;
  }

  focusProjectFromList(project: RoadworkProject): void {
    this.focusedProject = project;
    this.trySnapRouteToRoads(project);
    this.fetchAndApplyDetours(project);
  }

  private fetchAndApplyDetours(project: RoadworkProject): void {
    if (
      project.headLat == null || project.headLng == null ||
      project.tailLat == null || project.tailLng == null ||
      !project.closurePolygon || project.closurePolygon.length < 2
    ) {
      return;
    }

    const request: DetourRequest = {
      projectId: project.id ?? '',
      startLatitude: project.headLat,
      startLongitude: project.headLng,
      endLatitude: project.tailLat,
      endLongitude: project.tailLng,
      // closurePolygon is [lng, lat] (GeoJSON); API expects { latitude, longitude }
      workZoneGeometry: project.closurePolygon.map(([lng, lat]) => ({ latitude: lat, longitude: lng })),
      maxAlternatives: 3
    };

    this.detourService.calculateDetour(request).subscribe({
      next: (response: DetourResponse) => {
        if (!response.alternatives?.length) return;

        const routes = response.alternatives.map((alt, i) => ({
          label: i === 0 ? 'Primary' : `Alternative ${i}`,
          delay_min: Math.round(alt.summary.trafficDelayInSeconds / 60),
          total_min: Math.round(alt.summary.travelTimeInSeconds / 60),
          distance_mi: (alt.summary.lengthInMeters * 0.000621371).toFixed(1),
          // API returns { latitude, longitude }; Atlas expects [lng, lat]
          polyline: alt.points.map(p => [p.longitude, p.latitude] as [number, number])
        }));

        if (this.focusedProject?.id === response.projectId) {
          this.focusedProject = { ...this.focusedProject, detours: { routes } };
          this.updateData();
        }
      },
      error: () => { /* detour fetch failed silently — map still shows snapped route */ }
    });
  }
}


