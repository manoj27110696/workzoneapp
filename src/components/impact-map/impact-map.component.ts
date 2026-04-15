import {
  AfterViewInit,
  Component,
  ElementRef,
  HostBinding,
  Input,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  ViewChild,
  computed,
  signal
} from '@angular/core';
import * as atlas from 'azure-maps-control';
import { forkJoin, of, Subscription } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AzureMapsRoutingService } from 'src/services/azure-maps-routing.service';
import { DetourService } from 'src/services/detour.service';
import { RoadworkProject } from 'src/models/roadwork-project.model';
import { DetourRequest, DetourResponse } from 'src/models/detour.model';
import { environment } from 'src/environments/environment';
import { ProjectAiService } from 'src/services/project-ai.service';
import { ProjectAiResponse } from 'src/models/project-ai-response.model';
import { BrowserVoiceService } from 'src/services/browser-voice.service';

interface GeoJSONFeature {
  type: 'Feature';
  geometry: { type: 'Polygon'; coordinates: number[][][] };
  properties: Record<string, unknown>;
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

interface RenderedDetourRoute {
  label: string;
  totalMinutes: number;
  distanceMiles: string | null;
  polyline: [number, number][];
}

@Component({
  selector: 'app-impact-map',
  templateUrl: './impact-map.component.html',
  styleUrls: ['./impact-map.component.scss'],
  standalone: false,
})
export class ImpactMapComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('mapContainer', { static: false }) mapContainer!: ElementRef<HTMLDivElement>;
  @Input() projects: RoadworkProject[] = [];
  @Input() focusedProject: RoadworkProject | null = null;
  @Input() theme: 'dark' | 'light' = 'dark';
  @Input() hideProjectCard = false;

  @HostBinding('class.dark-theme')
  get isDarkTheme(): boolean {
    return this.theme === 'dark';
  }

  workzones = signal<GeoJSONFeatureCollection>({ type: 'FeatureCollection', features: [] });
  blockedSegments = signal<BlockedSegment[]>([]);
  displayedProjects = signal<RoadworkProject[]>([]);
  displayedProjectsCount = computed(() => this.displayedProjects().length);
  mapStatusMessage = signal('');
  liveTravelTimeMinutes = signal<number | null>(null);
  travelTimeTimestamp = signal<string | null>(null);
  showTraffic = signal(false);
  showIncidents = signal(false);
  showAlternatives = signal(false);
  mapInsight = signal<ProjectAiResponse | null>(null);
  mapInsightLoading = signal(false);
  mapInsightError = signal('');
  mapInsightSpeaking = signal(false);

  private map!: atlas.Map;
  private dataSource!: atlas.source.DataSource;
  private trafficLayer!: atlas.layer.TileLayer;
  private incidentLayer!: atlas.layer.TileLayer;
  private detourMarkers: atlas.HtmlMarker[] = [];
  private currentProject: RoadworkProject | null = null;
  private mapReady = false;
  private routeLoadSub?: Subscription;
  private detourSub?: Subscription;
  private activeRoutingRequestId = 0;
  private detourCache = new Map<string, RenderedDetourRoute[]>();

  constructor(
    private readonly detourService: DetourService,
    private readonly routingService: AzureMapsRoutingService,
    private readonly projectAiService: ProjectAiService,
    private readonly voiceService: BrowserVoiceService
  ) { }

  ngAfterViewInit(): void {
    this.initMap();
    this.syncProjects();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['projects']) {
      this.syncProjects();
    }

    if (changes['focusedProject'] && !changes['projects']) {
      this.syncFocusedProject();
    }

    if (changes['theme'] && this.mapReady) {
      this.applyMapTheme();
    }
  }

  ngOnDestroy(): void {
    this.routeLoadSub?.unsubscribe();
    this.detourSub?.unsubscribe();
    this.voiceService.stopSpeaking();
    this.map?.dispose();
  }

  toggleTraffic(): void {
    const next = !this.showTraffic();
    this.showTraffic.set(next);
    if (this.trafficLayer) {
      this.trafficLayer.setOptions({ visible: next });
    }
  }

  toggleIncidents(): void {
    const next = !this.showIncidents();
    this.showIncidents.set(next);
    if (this.incidentLayer) {
      this.incidentLayer.setOptions({ visible: next });
    }
  }

  toggleAlternatives(): void {
    this.showAlternatives.set(!this.showAlternatives());
    if (this.mapReady) {
      this.updateData();
    }
  }

  get activeProject(): RoadworkProject | null {
    return this.currentProject;
  }

  get canSpeak(): boolean {
    return this.voiceService.canSpeak;
  }

  get primaryDetourSummary(): RenderedDetourRoute | null {
    const project = this.currentProject;
    if (!project) {
      return null;
    }

    return this.getDetourRoutes(project)[0] ?? null;
  }

  trackByProject(project: RoadworkProject): string {
    return project.id ?? project.projectName;
  }

  focusProjectFromList(project: RoadworkProject): void {
    this.currentProject = this.findProjectById(project.id) ?? project;
    this.mapInsight.set(null);
    this.mapInsightError.set('');
    this.mapInsightSpeaking.set(false);
    this.loadLiveTravelTime(this.currentProject);
    this.ensureDetours(this.currentProject);
    this.updateData();
  }

  explainCurrentMap(): void {
    const project = this.currentProject;
    if (!project?.id) {
      this.mapInsightError.set('Select a project on the map first.');
      return;
    }

    this.mapInsightLoading.set(true);
    this.mapInsightError.set('');

    this.projectAiService.generate(project.id, 'map', {
      question: this.buildMapExplainerPrompt(project)
    }).subscribe({
      next: (response) => {
        this.mapInsight.set(response);
        this.mapInsightLoading.set(false);
        if (this.canSpeak) {
          this.speakMapInsight();
        }
      },
      error: () => {
        this.mapInsightError.set('Map insights are unavailable right now. Please try again.');
        this.mapInsightLoading.set(false);
      }
    });
  }

  speakMapInsight(): void {
    const insight = this.mapInsight();
    if (!insight) {
      this.mapInsightError.set('Generate map insights first so there is something to read aloud.');
      return;
    }

    const text = [
      insight.summary ?? insight.answer ?? '',
      insight.items?.length ? `Key observations: ${insight.items.join('. ')}.` : '',
      insight.recommendation ? `Recommended action: ${insight.recommendation}.` : ''
    ].filter(Boolean).join(' ');

    this.mapInsightError.set('');
    this.voiceService.speak(text, {
      onStart: () => this.mapInsightSpeaking.set(true),
      onEnd: () => this.mapInsightSpeaking.set(false),
      onError: () => {
        this.mapInsightSpeaking.set(false);
        this.mapInsightError.set('Audio playback is unavailable right now.');
      }
    });
  }

  private syncProjects(): void {
    const normalizedProjects = (this.projects ?? []).filter(project => this.hasRenderableProject(project));
    this.displayedProjects.set(normalizedProjects);
    this.workzones.set(this.buildWorkzoneCollection(normalizedProjects));

    if (!normalizedProjects.length) {
      this.blockedSegments.set([]);
      this.currentProject = null;
      this.liveTravelTimeMinutes.set(null);
      this.travelTimeTimestamp.set(null);
      this.mapStatusMessage.set('');
      if (this.mapReady) {
        this.updateData();
      }
      return;
    }

    this.syncFocusedProject();
    this.loadBlockedSegments(normalizedProjects);
  }

  private syncFocusedProject(): void {
    const nextProject = this.resolveCurrentProject();
    const currentId = this.currentProject?.id ?? null;
    const nextId = nextProject?.id ?? null;

    this.currentProject = nextProject;
    this.mapInsight.set(null);
    this.mapInsightError.set('');
    this.mapInsightSpeaking.set(false);

    if (!nextProject) {
      this.liveTravelTimeMinutes.set(null);
      this.travelTimeTimestamp.set(null);
      if (this.mapReady) {
        this.updateData();
      }
      return;
    }

    if (nextId !== currentId) {
      this.loadLiveTravelTime(nextProject);
    }

    this.ensureDetours(nextProject);

    if (this.mapReady) {
      this.updateData();
    }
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
      style: this.getMapStyle(),
      showLogo: false,
      showFeedbackLink: false,
    });

    this.map.events.add('ready', () => {
      this.dataSource = new atlas.source.DataSource();
      this.map.sources.add(this.dataSource);

      this.trafficLayer = new atlas.layer.TileLayer({
        tileUrl: `https://atlas.microsoft.com/traffic/flow/tile/png?api-version=1.0&style=relative-delay&zoom={z}&x={x}&y={y}&subscription-key=${environment.azureMapsKey}`,
        opacity: 0.72,
        tileSize: 256,
        visible: false,
      });
      this.map.layers.add(this.trafficLayer, 'labels');

      this.incidentLayer = new atlas.layer.TileLayer({
        tileUrl: `https://atlas.microsoft.com/traffic/incident/tile/png?api-version=1.0&style=s3&zoom={z}&x={x}&y={y}&subscription-key=${environment.azureMapsKey}`,
        opacity: 1,
        tileSize: 256,
        visible: false,
      });
      this.map.layers.add(this.incidentLayer, 'labels');

      this.map.layers.add(new atlas.layer.PolygonLayer(this.dataSource, 'workzone-fill', {
        filter: ['==', ['get', 'layerType'], 'workzone'],
        fillColor: 'rgba(239, 68, 68, 0.10)',
      }));

      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'workzone-outline', {
        filter: ['==', ['get', 'layerType'], 'workzone'],
        strokeColor: 'rgba(220, 38, 38, 0.55)',
        strokeWidth: 2,
        strokeDashArray: [1.5, 2.5],
        strokeLineJoin: 'round',
        strokeLineCap: 'round',
      }));

      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'primary-detour-outline', {
        strokeColor: '#082b59',
        strokeWidth: 8,
        strokeLineJoin: 'round',
        strokeLineCap: 'round',
        filter: ['==', ['get', 'layerType'], 'primary-detour'],
      }));

      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'primary-detour', {
        strokeColor: '#1a73e8',
        strokeWidth: 5,
        strokeLineJoin: 'round',
        strokeLineCap: 'round',
        filter: ['==', ['get', 'layerType'], 'primary-detour'],
      }));

      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'alternative-detour-outline', {
        strokeColor: '#24446f',
        strokeWidth: 5,
        strokeLineJoin: 'round',
        strokeLineCap: 'round',
        offset: ['get', 'lineOffset'] as never,
        filter: ['==', ['get', 'layerType'], 'alternative-detour'],
      }));

      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'alternative-detour', {
        strokeColor: 'rgba(113, 164, 242, 0.58)',
        strokeWidth: 3,
        strokeLineJoin: 'round',
        strokeLineCap: 'round',
        offset: ['get', 'lineOffset'] as never,
        filter: ['==', ['get', 'layerType'], 'alternative-detour'],
      }));

      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'blocked-segment-border', {
        strokeColor: '#3b0a00',
        strokeWidth: 9,
        strokeCap: 'round',
        strokeLineJoin: 'round',
        filter: ['==', ['get', 'layerType'], 'blocked-segment'],
      }));

      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'blocked-segment-base', {
        strokeColor: '#fff7ed',
        strokeWidth: 6,
        strokeCap: 'butt',
        strokeLineJoin: 'round',
        filter: ['==', ['get', 'layerType'], 'blocked-segment'],
      }));

      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'blocked-segment-stripes', {
        strokeColor: '#f59e0b',
        strokeWidth: 6,
        strokeCap: 'butt',
        strokeLineJoin: 'round',
        strokeDashArray: [2, 2],
        filter: ['==', ['get', 'layerType'], 'blocked-segment'],
      }));

      this.mapReady = true;
      this.applyMapTheme();
      this.updateData();
    });
  }

  private applyMapTheme(): void {
    this.map.setStyle({
      style: this.getMapStyle(),
    });
  }

  private getMapStyle(): string {
    return this.theme === 'dark' ? 'night' : 'road';
  }

  private buildMapExplainerPrompt(project: RoadworkProject): string {
    const visibleRoutes = this.getVisibleDetourRoutes(project)
      .map(route => `${route.label}: ${route.totalMinutes} minutes${route.distanceMiles ? `, ${route.distanceMiles} miles` : ''}`)
      .join(' | ');

    return [
      `Explain the currently visible map view for ${project.projectName}.`,
      `Traffic overlay visible: ${this.showTraffic()}.`,
      `Incident overlay visible: ${this.showIncidents()}.`,
      `Alternative detours visible: ${this.showAlternatives()}.`,
      visibleRoutes ? `Visible route summaries: ${visibleRoutes}.` : 'No detour routes are currently visible.'
    ].join(' ');
  }

  private loadBlockedSegments(projects: RoadworkProject[]): void {
    const routableProjects = projects.filter(project => this.hasSegmentEndpoints(project));

    if (!routableProjects.length) {
      this.blockedSegments.set([]);
      this.mapStatusMessage.set('');
      if (this.mapReady) {
        this.updateData();
      }
      return;
    }

    const requestId = ++this.activeRoutingRequestId;
    this.mapStatusMessage.set('Loading road routes...');

    const routeCalls = routableProjects.map(project => {
      const cachedPath = this.normalizePath(project.routePath);
      if (cachedPath.length > 1) {
        return of(cachedPath);
      }

      return this.routingService
        .getRoute([project.headLng!, project.headLat!], [project.tailLng!, project.tailLat!])
        .pipe(
          catchError(() => of(null))
        );
    });

    this.routeLoadSub?.unsubscribe();
    this.routeLoadSub = forkJoin(routeCalls).subscribe(results => {
      if (requestId !== this.activeRoutingRequestId) {
        return;
      }

      const segments: BlockedSegment[] = routableProjects.map((project, index) => {
        const result = results[index];
        const cachedPath = Array.isArray(result) ? result as [number, number][] : [];
        const routePoints = !Array.isArray(result)
          ? this.normalizeAzureRouteResponse(result)
          : [];

        const coords: [number, number][] = cachedPath.length > 1
          ? cachedPath
          : routePoints.length > 1
            ? routePoints
            : [[project.headLng!, project.headLat!], [project.tailLng!, project.tailLat!]];

        return {
          projectId: project.id ?? project.projectName,
          projectName: project.projectName,
          roadSegment: project.roadSegment,
          coords,
        };
      });

      this.blockedSegments.set(segments);
      this.mapStatusMessage.set('');
      this.ensureDetours(this.currentProject);
      if (this.mapReady) {
        this.updateData();
      }
    });
  }

  private loadLiveTravelTime(project: RoadworkProject | null): void {
    if (!project) {
      this.liveTravelTimeMinutes.set(null);
      this.travelTimeTimestamp.set(null);
      return;
    }

    const path = this.getProjectPath(project);
    if (!path || path.length < 2) {
      this.liveTravelTimeMinutes.set(null);
      this.travelTimeTimestamp.set(null);
      return;
    }

    this.routingService.getRoute(path[0], path[path.length - 1]).subscribe({
      next: (result) => {
        const leg = result.routes?.[0]?.legs?.[0];
        const travelSeconds = leg?.summary?.travelTimeInSeconds;
        if (travelSeconds == null) {
          this.liveTravelTimeMinutes.set(null);
          this.travelTimeTimestamp.set(null);
          return;
        }

        this.liveTravelTimeMinutes.set(Math.max(1, Math.round(travelSeconds / 60)));
        this.travelTimeTimestamp.set(
          new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        );
      },
      error: () => {
        this.liveTravelTimeMinutes.set(null);
        this.travelTimeTimestamp.set(null);
      }
    });
  }

  private ensureDetours(project: RoadworkProject | null): void {
    if (!project?.id) {
      return;
    }

    const cachedRoutes = this.detourCache.get(project.id);
    if (cachedRoutes) {
      if (this.mapReady) {
        this.updateData();
      }
      return;
    }

    const workzoneRing = this.getWorkzoneRing(project);
    const blockedSegment = this.getBlockedSegment(project);
    const blockedCoords = blockedSegment?.coords ?? this.getProjectPath(project);

    if (!workzoneRing || workzoneRing.length < 4 || !blockedCoords || blockedCoords.length < 2) {
      return;
    }

    const { startAnchor, endAnchor } = getDetourAnchors(blockedCoords);

    const request: DetourRequest = {
      projectId: project.id,
      startLatitude: startAnchor[1],
      startLongitude: startAnchor[0],
      endLatitude: endAnchor[1],
      endLongitude: endAnchor[0],
      workZoneGeometry: workzoneRing.map(([lng, lat]) => ({ latitude: lat, longitude: lng })),
      blockedSegmentPoints: blockedCoords.map(([lng, lat]) => ({ latitude: lat, longitude: lng })),
      maxAlternatives: 5,
    };

    this.detourSub?.unsubscribe();
    this.detourSub = this.detourService.calculateDetour(request).subscribe({
      next: (response: DetourResponse) => {
        const routes = response.alternatives
          .map((alternative, index) => ({
            label: index === 0 ? 'Primary Detour' : `Detour ${index}`,
            totalMinutes: Math.max(1, Math.round(alternative.summary.travelTimeInSeconds / 60)),
            distanceMiles: alternative.summary.lengthInMeters > 0
              ? (alternative.summary.lengthInMeters * 0.000621371).toFixed(1)
              : null,
            polyline: alternative.points
              .map(point => [point.longitude, point.latitude] as [number, number])
              .filter(point => this.isValidCoordinate(point))
          }))
          .filter(route => route.polyline.length > 1);

        this.detourCache.set(response.projectId, routes);

        if (this.currentProject?.id === response.projectId && this.mapReady) {
          this.updateData();
        }
      },
      error: () => {
        this.detourCache.set(project.id!, []);
        if (this.currentProject?.id === project.id && this.mapReady) {
          this.updateData();
        }
      }
    });
  }

  private updateData(): void {
    if (!this.mapReady || !this.dataSource) {
      return;
    }

    this.dataSource.clear();
    this.clearMarkers();

    const project = this.currentProject;
    if (!project) {
      return;
    }

    const workzoneRing = this.getWorkzoneRing(project);
    if (workzoneRing && workzoneRing.length >= 4) {
      this.dataSource.add(new atlas.data.Feature(
        new atlas.data.Polygon([workzoneRing]),
        {
          layerType: 'workzone',
          projectId: project.id ?? project.projectName,
          projectName: project.projectName,
        }
      ));
    }

    const blockedSegment = this.getBlockedSegment(project);
    if (blockedSegment && blockedSegment.coords.length > 1) {
      this.dataSource.add(new atlas.data.Feature(
        new atlas.data.LineString(blockedSegment.coords),
        {
          layerType: 'blocked-segment',
          projectId: blockedSegment.projectId,
          projectName: blockedSegment.projectName,
          roadSegment: blockedSegment.roadSegment,
        }
      ));

      this.addEndpointMarkers(blockedSegment);
    }

    const detourRoutes = this.getVisibleDetourRoutes(project);
    detourRoutes.forEach((route, index) => {
      this.dataSource.add(new atlas.data.Feature(
        new atlas.data.LineString(route.polyline),
        {
          layerType: index === 0 ? 'primary-detour' : 'alternative-detour',
        }
      ));

      this.addTravelPill(route, index === 0, index);
    });

    const data = this.dataSource.toJson();
    if (!data.features?.length) {
      return;
    }

    const bounds = atlas.data.BoundingBox.fromData(data);
    if (bounds) {
      this.map.setCamera({ bounds, padding: 70 });
    }
  }

  private addEndpointMarkers(segment: BlockedSegment): void {
    const startCoord = segment.coords[0];
    const endCoord = segment.coords[segment.coords.length - 1];
    const { startAnchor, endAnchor } = getDetourAnchors(segment.coords);
    const startRotation = getEndcapRotation(startCoord, segment.coords[1] ?? endCoord);
    const endRotation = getEndcapRotation(segment.coords[segment.coords.length - 2] ?? startCoord, endCoord);

    const headMarker = new atlas.HtmlMarker({
      htmlContent: `
        <div class="map-pin map-pin-start" aria-label="Work zone start">
          <span class="map-pin-dot"></span>
          <span class="map-pin-label">Start</span>
        </div>
      `,
      position: startAnchor,
      anchor: 'center',
      pixelOffset: [0, -2],
      draggable: false,
    });

    const tailMarker = new atlas.HtmlMarker({
      htmlContent: `
        <div class="map-pin map-pin-end" aria-label="Work zone end">
          <span class="map-pin-dot"></span>
          <span class="map-pin-label">End</span>
        </div>
      `,
      position: endAnchor,
      anchor: 'center',
      pixelOffset: [0, 2],
      draggable: false,
    });

    const startWorkzoneMarker = new atlas.HtmlMarker({
      htmlContent: `
        <div class="map-workzone-endcap map-workzone-endcap-start" style="--endcap-rotation:${startRotation}deg;" aria-label="Work zone start point">
          <img src="assets/construction-icon.svg" alt="" />
        </div>
      `,
      position: startCoord,
      anchor: 'center',
      pixelOffset: [0, 0],
      draggable: false,
    });

    const endWorkzoneMarker = new atlas.HtmlMarker({
      htmlContent: `
        <div class="map-workzone-endcap map-workzone-endcap-end" style="--endcap-rotation:${endRotation}deg;" aria-label="Work zone end point">
          <img src="assets/construction-icon.svg" alt="" />
        </div>
      `,
      position: endCoord,
      anchor: 'center',
      pixelOffset: [0, 0],
      draggable: false,
    });

    this.map.markers.add(headMarker);
    this.map.markers.add(tailMarker);
    this.map.markers.add(startWorkzoneMarker);
    this.map.markers.add(endWorkzoneMarker);
    this.detourMarkers.push(headMarker, tailMarker, startWorkzoneMarker, endWorkzoneMarker);
  }

  private addTravelPill(route: RenderedDetourRoute, isPrimary: boolean, routeIndex = 0): void {
    const midpoint = getMidpointAlongLine(route.polyline);
    const textColor = isPrimary ? '#1f2937' : '#516071';
    const iconColor = isPrimary ? '#1a73e8' : '#7f9bb8';
    const distanceMarkup = route.distanceMiles
      ? `<div class="travel-pill-distance">${route.distanceMiles} miles</div>`
      : '';
    const pillOffsetY = isPrimary ? -6 : -(16 + routeIndex * 18);

    const marker = new atlas.HtmlMarker({
      htmlContent: `
        <div class="travel-pill ${isPrimary ? 'travel-pill-primary' : 'travel-pill-alt'}" aria-label="${route.label}">
          <svg xmlns="http://www.w3.org/2000/svg" height="20" viewBox="0 -960 960 960" width="20" fill="${iconColor}" aria-hidden="true">
            <path d="M226-260q-25 0-42.5-17.5T166-320v-308q0-18 8.5-33.5T198-687l72-97q10-14 25.5-20t32.5-6h304q17 0 32.5 6t25.5 20l72 97q15 21 23.5 36.5T794-628v308q0 25-17.5 42.5T734-260h-28v60q0 17-11.5 28.5T666-160q-17 0-28.5-11.5T626-200v-60H334v60q0 17-11.5 28.5T294-160q-17 0-28.5-11.5T254-200v-60h-28Zm0-60h508v-236H226v236Zm64-276h380l-54-74H344l-54 74Zm50 216q21 0 35.5-14.5T390-430q0-21-14.5-35.5T340-480q-21 0-35.5 14.5T290-430q0 21 14.5 35.5T340-380Zm280 0q21 0 35.5-14.5T670-430q0-21-14.5-35.5T620-480q-21 0-35.5 14.5T585-430q0 21 14.5 35.5T620-380Z"/>
          </svg>
          <div class="travel-pill-copy" style="color:${textColor}">
            <div class="travel-pill-time">${route.totalMinutes} min</div>
            ${distanceMarkup}
          </div>
        </div>
      `,
      position: midpoint,
      anchor: 'bottom',
      pixelOffset: [0, pillOffsetY],
      draggable: false,
    });

    this.map.markers.add(marker);
    this.detourMarkers.push(marker);
  }

  private clearMarkers(): void {
    if (!this.detourMarkers.length) {
      return;
    }

    this.detourMarkers.forEach(marker => this.map.markers.remove(marker));
    this.detourMarkers = [];
  }

  private getDetourRoutes(project: RoadworkProject): RenderedDetourRoute[] {
    if (!project.id) {
      return [];
    }

    return this.detourCache.get(project.id) ?? [];
  }

  private getVisibleDetourRoutes(project: RoadworkProject): RenderedDetourRoute[] {
    const routes = this.getDetourRoutes(project);
    if (!routes.length) {
      return [];
    }

    return this.showAlternatives() ? routes : routes.slice(0, 1);
  }

  private getBlockedSegment(project: RoadworkProject): BlockedSegment | null {
    const projectId = project.id ?? project.projectName;
    return this.blockedSegments().find(segment => segment.projectId === projectId) ?? null;
  }

  private getProjectPath(project: RoadworkProject): [number, number][] | null {
    const blockedSegment = this.getBlockedSegment(project);
    if (blockedSegment?.coords.length) {
      return blockedSegment.coords;
    }

    const normalizedRoutePath = this.normalizePath(project.routePath);
    if (normalizedRoutePath.length > 1) {
      return normalizedRoutePath;
    }

    if (this.hasSegmentEndpoints(project)) {
      return [[project.headLng!, project.headLat!], [project.tailLng!, project.tailLat!]];
    }

    return null;
  }

  private getWorkzoneRing(project: RoadworkProject): [number, number][] | null {
    const closureRing = this.normalizePath(project.closurePolygon);
    if (closureRing.length >= 3) {
      return ensureClosedRing(closureRing);
    }

    const blockedSegment = this.getBlockedSegment(project);
    if (blockedSegment?.coords && blockedSegment.coords.length >= 2) {
      return buildBufferedLinePolygon(blockedSegment.coords, 0.00055);
    }

    return null;
  }

  private buildWorkzoneCollection(projects: RoadworkProject[]): GeoJSONFeatureCollection {
    return {
      type: 'FeatureCollection',
      features: projects
        .map(project => {
          const ring = this.getWorkzoneRing(project);
          if (!ring || ring.length < 4) {
            return null;
          }

          return {
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [ring] },
            properties: {
              id: project.id ?? project.projectName,
              projectName: project.projectName,
            }
          } as GeoJSONFeature;
        })
        .filter((feature): feature is GeoJSONFeature => feature !== null)
    };
  }

  private resolveCurrentProject(): RoadworkProject | null {
    const focusedId = this.focusedProject?.id;
    if (focusedId) {
      return this.findProjectById(focusedId) ?? this.focusedProject;
    }

    const currentId = this.currentProject?.id;
    if (currentId) {
      const matchedCurrent = this.findProjectById(currentId);
      if (matchedCurrent) {
        return matchedCurrent;
      }
    }

    return this.displayedProjects()[0] ?? null;
  }

  private findProjectById(projectId?: string): RoadworkProject | null {
    if (!projectId) {
      return null;
    }

    return this.displayedProjects().find(project => project.id === projectId) ?? null;
  }

  private hasRenderableProject(project: RoadworkProject): boolean {
    return this.hasSegmentEndpoints(project) || this.normalizePath(project.routePath).length > 1;
  }

  private hasSegmentEndpoints(project: RoadworkProject): boolean {
    return Number.isFinite(project.headLat) &&
      Number.isFinite(project.headLng) &&
      Number.isFinite(project.tailLat) &&
      Number.isFinite(project.tailLng);
  }

  private normalizeAzureRouteResponse(result: unknown): [number, number][] {
    const points = (result as any)?.routes?.[0]?.legs?.[0]?.points;
    if (!Array.isArray(points)) {
      return [];
    }

    return points
      .map((point: any) => [Number(point.longitude), Number(point.latitude)] as [number, number])
      .filter(point => this.isValidCoordinate(point));
  }

  private normalizePath(path: unknown): [number, number][] {
    if (!Array.isArray(path)) {
      return [];
    }

    return path
      .map((point: any) => {
        if (Array.isArray(point) && point.length >= 2) {
          return [Number(point[0]), Number(point[1])] as [number, number];
        }

        if (point && typeof point === 'object') {
          return [Number(point.lng ?? point.longitude), Number(point.lat ?? point.latitude)] as [number, number];
        }

        return null;
      })
      .filter((point): point is [number, number] => point !== null && this.isValidCoordinate(point));
  }

  private isValidCoordinate(point: [number, number]): boolean {
    const [lng, lat] = point;
    return Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180;
  }
}

function ensureClosedRing(points: [number, number][]): [number, number][] {
  if (!points.length) {
    return [];
  }

  const first = points[0];
  const last = points[points.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) {
    return points;
  }

  return [...points, first];
}

function getMidpointAlongLine(points: [number, number][]): [number, number] {
  if (points.length === 1) {
    return points[0];
  }

  let totalLength = 0;
  const segmentLengths: number[] = [];
  for (let index = 1; index < points.length; index++) {
    const length = Math.hypot(
      points[index][0] - points[index - 1][0],
      points[index][1] - points[index - 1][1]
    );
    segmentLengths.push(length);
    totalLength += length;
  }

  let traversed = 0;
  const halfway = totalLength / 2;

  for (let index = 1; index < points.length; index++) {
    const segmentLength = segmentLengths[index - 1];
    if (traversed + segmentLength >= halfway) {
      const ratio = segmentLength === 0 ? 0 : (halfway - traversed) / segmentLength;
      return [
        points[index - 1][0] + (points[index][0] - points[index - 1][0]) * ratio,
        points[index - 1][1] + (points[index][1] - points[index - 1][1]) * ratio,
      ];
    }
    traversed += segmentLength;
  }

  return points[Math.floor(points.length / 2)];
}

function getDetourAnchors(points: [number, number][]): { startAnchor: [number, number]; endAnchor: [number, number] } {
  if (points.length < 2) {
    return {
      startAnchor: points[0] ?? [0, 0],
      endAnchor: points[points.length - 1] ?? [0, 0],
    };
  }

  const totalLength = getLineLength(points);
  const anchorDistance = Math.min(0.0018, Math.max(0.0008, totalLength * 0.15));

  return {
    startAnchor: extendPointFromSegment(points[0], points[1], anchorDistance),
    endAnchor: extendPointFromSegment(points[points.length - 1], points[points.length - 2], anchorDistance),
  };
}

function getLineLength(points: [number, number][]): number {
  let totalLength = 0;
  for (let index = 1; index < points.length; index++) {
    totalLength += Math.hypot(
      points[index][0] - points[index - 1][0],
      points[index][1] - points[index - 1][1]
    );
  }

  return totalLength;
}

function extendPointFromSegment(
  anchor: [number, number],
  neighbor: [number, number],
  distance: number
): [number, number] {
  const dx = anchor[0] - neighbor[0];
  const dy = anchor[1] - neighbor[1];
  const length = Math.hypot(dx, dy) || 1;

  return [
    anchor[0] + (dx / length) * distance,
    anchor[1] + (dy / length) * distance,
  ];
}

function getEndcapRotation(from: [number, number], to: [number, number]): number {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const angle = Math.atan2(dy, dx) * (180 / Math.PI);
  return angle - 90;
}

function buildBufferedLinePolygon(points: [number, number][], bufferDegrees: number): [number, number][] {
  if (points.length < 2) {
    return ensureClosedRing(points);
  }

  const left: [number, number][] = [];
  const right: [number, number][] = [];

  for (let index = 0; index < points.length; index++) {
    const previous = points[Math.max(index - 1, 0)];
    const next = points[Math.min(index + 1, points.length - 1)];
    const dx = next[0] - previous[0];
    const dy = next[1] - previous[1];
    const length = Math.hypot(dx, dy) || 1;
    const normalX = -dy / length;
    const normalY = dx / length;

    left.push([points[index][0] + normalX * bufferDegrees, points[index][1] + normalY * bufferDegrees]);
    right.push([points[index][0] - normalX * bufferDegrees, points[index][1] - normalY * bufferDegrees]);
  }

  return ensureClosedRing([...left, ...right.reverse()]);
}
