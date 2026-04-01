
import { Component, Input, OnChanges, AfterViewInit, ElementRef, ViewChild, SimpleChanges } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { finalize } from 'rxjs/operators';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { DetourRequest, DetourResponse, DetourRoute } from '../../models/detour.model';
import { DetourService } from '../../services/detour.service';
import * as atlas from 'azure-maps-control';
import { environment } from 'src/environments/environment';

@Component({
  selector: 'app-impact-map',
  templateUrl: './impact-map.component.html',
  styleUrls: ['./impact-map.component.scss'],
  standalone: false,
})
export class ImpactMapComponent implements AfterViewInit, OnChanges {
  @Input() projects: RoadworkProject[] = [];
  @Input() focusedProject: RoadworkProject | null = null;
  @ViewChild('mapContainer') mapContainer!: ElementRef;
  displayedProjectsCount = 0;
  displayedProjects: RoadworkProject[] = [];
  mapStatusMessage = '';

  private detourSource!: atlas.source.DataSource;
  private detourRequestInFlight = false;

  private map!: atlas.Map;
  private dataSource!: atlas.source.DataSource;
  private popup: atlas.Popup = new atlas.Popup();
  private readonly AZURE_MAPS_KEY = environment.azureMapsKey; // Replace with your key
  private readonly LIVE_TRAFFIC_FLOW: atlas.TrafficOptions['flow'] = 'relative';
  private readonly routeCatalog: Record<string, atlas.data.Position[]> = {
    'I-80/I-90 East — I-280/SR-420 to SR-51': [
      [-83.1505, 41.6563],
      [-83.1272, 41.6148],
      [-83.0993, 41.5701],
      [-83.0684, 41.5407]
    ],
    'I-90 Eastbound Clear Path': [
      [-83.1201, 41.7902],
      [-82.9824, 41.7609],
      [-82.8408, 41.7306]
    ]
  };

  constructor(
    private readonly detourService: DetourService,
    private readonly http: HttpClient
  ) { }

  ngAfterViewInit(): void {
    // Load detour polyline from assets and assign to the first project for demo
    this.http.get<any>('assets/sample-detour.json').subscribe(detourJson => {
      if (this.projects && this.projects.length > 0 && detourJson?.detours?.start_routes?.[0]?.polyline) {
        // Assign the detour polyline to the first project for demonstration
        this.projects[0].routePath = detourJson.detours.start_routes[0].polyline;
      }
      this.initMap();
    }, err => {
      // Fallback: just init map if detour JSON fails to load
      this.initMap();
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if ((changes['projects'] || changes['focusedProject']) && this.dataSource) {
      this.updateData();
    }
  }

  trackByProject(project: RoadworkProject): string {
    return project.id ? String(project.id) : `${project.projectName || ''}-${project.roadSegment || ''}`;
  }
  
  private initMap(): void {
    this.map = new atlas.Map(this.mapContainer.nativeElement, {
      authOptions: {
        authType: atlas.AuthenticationType.subscriptionKey,
        subscriptionKey: this.AZURE_MAPS_KEY
      },
      center: [-82.9988, 39.9612], // Default to Central Ohio area
      zoom: 7,
      view: 'Auto'
    });

    this.map.events.add('ready', async () => {
      // Turn on live Azure Maps traffic overlays automatically.
      this.map.setTraffic({
        flow: this.LIVE_TRAFFIC_FLOW,
        incidents: true
      });

      this.map.controls.add([
        new atlas.control.TrafficControl({
          flow: this.LIVE_TRAFFIC_FLOW,
          incidents: true,
          isActive: true,
          style: atlas.ControlStyle.auto
        }),
        new atlas.control.TrafficLegendControl()
      ], {
        position: atlas.ControlPosition.TopRight
      });

      // Initialize DataSource
      this.dataSource = new atlas.source.DataSource();
      this.map.sources.add(this.dataSource);

      // DataSource for detour previews
      this.detourSource = new atlas.source.DataSource();
      this.map.sources.add(this.detourSource);

      const detourLayer = new atlas.layer.LineLayer(this.detourSource, 'detour-layer', {
        strokeColor: '#38bdf8',
        strokeWidth: 6,
        lineJoin: 'round',
        lineCap: 'round'
      });
      this.map.layers.add(detourLayer);

      await this.ensureConstructionIconLoaded();

      // Add a dedicated line layer that highlights roadwork corridors.
      const routeLayer = new atlas.layer.LineLayer(this.dataSource, 'project-routes', {
        filter: ['==', ['get', 'featureType'], 'route'],
        strokeColor: '#f97316',
        strokeWidth: 6,
        strokeDashArray: [1, 2],
        lineJoin: 'round',
        lineCap: 'round'
      });
      this.map.layers.add(routeLayer);

      // Add a BubbleLayer with data-driven styling for impact levels.
      const bubbleLayer = new atlas.layer.BubbleLayer(this.dataSource, 'project-bubbles', {
        filter: ['==', ['get', 'featureType'], 'point'],
        color: [
          'match',
          ['downcase', ['to-string', ['get', 'impactLevel']]],
          'high', '#dc2626',
          'medium', '#f97316',
          '#16a34a'
        ],
        strokeColor: 'white',
        strokeWidth: 2,
        radius: 7
      });
      this.map.layers.add(bubbleLayer);

      const pointIconLayer = new atlas.layer.SymbolLayer(this.dataSource, 'project-point-icons', {
        filter: ['==', ['get', 'featureType'], 'point'],
        iconOptions: {
          image: 'construction-icon',
          allowOverlap: true,
          ignorePlacement: true,
          size: 0.65,
          anchor: 'center'
        }
      });
      this.map.layers.add(pointIconLayer);

      // Keep hover lightweight so the interactive popup can be used without closing.
      this.map.events.add('mouseenter', pointIconLayer, (e: atlas.MapMouseEvent) => {
        this.map.getCanvasContainer().style.cursor = 'pointer';
      });

      // Click opens the interactive construction info card.
      this.map.events.add('click', pointIconLayer, (e: atlas.MapMouseEvent) => {
        if (!e.shapes || e.shapes.length === 0) {
          return;
        }

        const shape = e.shapes[0] as atlas.Shape;
        this.openProjectPopup(shape);
      });

      this.map.events.add('click', routeLayer, (e: atlas.MapMouseEvent) => {
        if (!e.shapes || e.shapes.length === 0) {
          return;
        }

        const shape = e.shapes[0] as atlas.Shape;
        const firstPoint = (shape.getCoordinates() as atlas.data.Position[])[0];
        this.openProjectPopup(shape, firstPoint);
      });

      this.map.events.add('mouseleave', pointIconLayer, () => {
        this.map.getCanvasContainer().style.cursor = 'grab';
      });

      this.map.events.add('click', (e: atlas.MapMouseEvent) => {
        if (!e.shapes || e.shapes.length === 0) {
          this.popup.close();
        }
      });

      this.updateData();
    });
  }

  private updateData(): void {
    if (!this.dataSource) {
      return;
    }

    this.clearDetour();

    this.dataSource.clear();
    const pointFeatures: atlas.data.Feature<any, any>[] = [];
    const routeFeatures: atlas.data.Feature<any, any>[] = [];

    const plottedProjects = this.projects
      .map(project => ({
        ...project,
        lat: Number(project.lat),
        lng: Number(project.lng)
      }))
      .filter(project =>
        Number.isFinite(project.lat) &&
        Number.isFinite(project.lng) &&
        project.lat >= -90 && project.lat <= 90 &&
        project.lng >= -180 && project.lng <= 180 &&
        !(project.lat === 0 && project.lng === 0)
      );

    const projectsToRender = this.focusedProject
      ? this.filterToFocusedProject(plottedProjects)
      : plottedProjects;

    this.displayedProjects = projectsToRender;
    this.displayedProjectsCount = projectsToRender.length;


    projectsToRender.forEach(project => {
      pointFeatures.push(new atlas.data.Feature(new atlas.data.Point([project.lng, project.lat]), {
        ...project,
        featureType: 'point'
      }));

      const routePath = this.getRoutePath(project);

      if (routePath.length > 1) {
        routeFeatures.push(new atlas.data.Feature(new atlas.data.LineString(routePath), {
          ...project,
          featureType: 'route'
        }));
        // Normalize routePath to [number, number][] for marker compatibility
        const normalizedRoutePath: [number, number][] = routePath.map((pt: any) => [Number(pt[0]), Number(pt[1])]);
        this.addWorkZoneMarkers(normalizedRoutePath);
      }
    });

    const combined = [...routeFeatures, ...pointFeatures];
    if (combined.length > 0) {
      this.dataSource.add(combined);

      if (pointFeatures.length === 1) {
        const onlyPoint = pointFeatures[0].geometry as atlas.data.Point;
        this.map.setCamera({
          center: onlyPoint.coordinates,
          zoom: 11
        });
      } else {
        this.map.setCamera({
          bounds: atlas.data.BoundingBox.fromData(combined),
          padding: 60
        });
      }
    }
  }

  private filterToFocusedProject(projects: RoadworkProject[]): RoadworkProject[] {
    const focused = this.focusedProject;
    if (!focused) {
      return projects;
    }

    if (focused.id) {
      const byId = projects.filter((project) => project.id === focused.id);
      if (byId.length > 0) {
        return byId;
      }
    }

    const focusedName = (focused.projectName || '').trim().toLowerCase();
    const focusedSegment = (focused.roadSegment || '').trim().toLowerCase();
    const focusedStart = focused.startDate || '';

    const bySignature = projects.filter((project) =>
      (project.projectName || '').trim().toLowerCase() === focusedName &&
      (project.roadSegment || '').trim().toLowerCase() === focusedSegment &&
      (project.startDate || '') === focusedStart
    );

    // When a project is selected, do not fall back to all projects.
    return bySignature;
  }

  private getRoutePath(project: RoadworkProject): atlas.data.Position[] {
    if (Array.isArray(project.routePath) && project.routePath.length > 1) {
      return project.routePath
        .map((point) => [Number(point[0]), Number(point[1])] as atlas.data.Position)
        .filter((point) =>
          Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
          point[0] >= -180 && point[0] <= 180 &&
          point[1] >= -90 && point[1] <= 90
        );
    }

    const routeFromCatalog = this.routeCatalog[project.roadSegment] ?? [];
    if (routeFromCatalog.length > 1) {
      return routeFromCatalog;
    }

    // Fallback route around the project location so affected area is visible even
    // when a segment is not yet mapped in the catalog.
    const lng = Number(project.lng);
    const lat = Number(project.lat);
    const dx = 0.08;
    const dy = 0.03;

    return [
      [lng - dx, lat - dy],
      [lng, lat],
      [lng + dx, lat + dy]
    ];
  }

  private async ensureConstructionIconLoaded(): Promise<void> {
    try {
      // Draw the warning triangle on a canvas so no external file or URL is needed.
      const size = 48;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d')!;

      // Orange filled triangle with a white border
      ctx.beginPath();
      ctx.moveTo(size / 2, 3);          // top centre
      ctx.lineTo(size - 3, size - 3);   // bottom-right
      ctx.lineTo(3, size - 3);          // bottom-left
      ctx.closePath();
      ctx.fillStyle = '#f97316';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // White exclamation-mark body
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(size / 2 - 3, 14, 6, 14, 2);
      ctx.fill();

      // White exclamation-mark dot
      ctx.beginPath();
      ctx.arc(size / 2, size - 9, 3.5, 0, Math.PI * 2);
      ctx.fill();

      await this.map.imageSprite.add('construction-icon', ctx.getImageData(0, 0, size, size));
    } catch {
      // If icon fails, bubble markers remain visible as fallback.
    }
  }

  private openProjectPopup(shape: atlas.Shape, position?: atlas.data.Position): void {
    const popupPosition = position ?? (shape.getCoordinates() as atlas.data.Position);
    this.popup.setOptions({
      content: this.buildPopupContent(shape, popupPosition, false),
      position: popupPosition,
      pixelOffset: [190, -28],
      closeButton: false
    });
    this.popup.open(this.map);
  }

  private buildPopupContent(
    shape: atlas.Shape,
    popupPosition: atlas.data.Position,
    expanded: boolean
  ): HTMLElement {
    const properties = shape.getProperties() as Partial<RoadworkProject>;
    const category = this.getPopupCategory(properties);
    const routeStatus = this.getPopupRouteStatus(properties);
    const location = properties.location || properties.roadSegment || 'Ohio';
    const description = properties.description || 'No additional construction details are available.';

    const container = document.createElement('div');
    container.style.width = '340px';
    container.style.maxWidth = '340px';
    container.style.borderRadius = '6px';
    container.style.overflow = 'hidden';
    container.style.boxShadow = '0 16px 30px rgba(0, 0, 0, 0.28)';
    container.style.fontFamily = 'Segoe UI, Arial, sans-serif';
    container.style.color = '#ffffff';
    container.style.background = 'linear-gradient(180deg, #5a5a5a 0%, #323232 100%)';
    container.style.whiteSpace = 'normal';
    container.style.overflowWrap = 'anywhere';

    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'space-between';
    header.style.padding = '14px 16px';
    header.style.background = '#ef3b2d';
    header.style.textTransform = 'uppercase';
    header.style.fontWeight = '800';
    header.style.letterSpacing = '0.04em';
    header.style.fontSize = '14px';

    const title = document.createElement('div');
    title.textContent = 'Construction';

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.textContent = '×';
    closeButton.style.border = '0';
    closeButton.style.background = 'transparent';
    closeButton.style.color = '#ffffff';
    closeButton.style.fontSize = '28px';
    closeButton.style.lineHeight = '1';
    closeButton.style.cursor = 'pointer';
    closeButton.style.padding = '0';
    closeButton.addEventListener('click', () => this.popup.close());

    header.append(title, closeButton);

    const body = document.createElement('div');
    body.style.padding = '16px';
    body.style.fontSize = '14px';
    body.style.lineHeight = '1.45';
    body.style.whiteSpace = 'normal';
    body.style.overflowWrap = 'anywhere';

    body.append(
      this.createPopupRow('Category', category),
      this.createPopupRow('Location', location),
      this.createPopupRow('Route Status', routeStatus),
      this.createPopupRow('Est End Date', properties.endDate || 'TBD')
    );

    if (expanded) {
      body.append(this.createPopupRow('Description', description));
    }

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = expanded ? 'Less' : 'More';
    toggle.style.display = 'block';
    toggle.style.marginTop = expanded ? '10px' : '12px';
    toggle.style.padding = '0';
    toggle.style.border = '0';
    toggle.style.background = 'transparent';
    toggle.style.color = '#ffffff';
    toggle.style.textDecoration = 'underline';
    toggle.style.fontWeight = '700';
    toggle.style.cursor = 'pointer';
    toggle.addEventListener('click', () => {
      this.popup.setOptions({
        content: this.buildPopupContent(shape, popupPosition, !expanded),
        position: popupPosition,
        pixelOffset: [190, -28],
        closeButton: false
      });
      this.popup.open(this.map);
    });
    body.append(toggle);

    const divider = document.createElement('div');
    divider.style.height = '1px';
    divider.style.margin = '16px 0';
    divider.style.background = 'rgba(255, 255, 255, 0.45)';
    body.append(divider);

    const detourButton = document.createElement('button');
    detourButton.type = 'button';
    detourButton.textContent = 'SHOW DETOUR OPTIONS';
    detourButton.style.width = '100%';
    detourButton.style.padding = '12px 16px';
    detourButton.style.border = '1px solid rgba(255, 255, 255, 0.8)';
    detourButton.style.background = 'transparent';
    detourButton.style.color = '#ffffff';
    detourButton.style.fontSize = '13px';
    detourButton.style.fontWeight = '700';
    detourButton.style.cursor = 'pointer';
    detourButton.style.letterSpacing = '0.02em';
    detourButton.addEventListener('click', () => {
      this.requestDetourForProject(properties);
      this.popup.setOptions({
        content: this.buildPopupContent(shape, popupPosition, expanded),
        position: popupPosition,
        pixelOffset: [190, -28],
        closeButton: false
      });
      this.popup.open(this.map);
    });
    body.append(detourButton);

    const workZoneButton = document.createElement('button');
    workZoneButton.type = 'button';
    workZoneButton.textContent = 'SHOW WORK ZONE';
    workZoneButton.style.width = '100%';
    workZoneButton.style.padding = '12px 16px';
    workZoneButton.style.border = '1px solid rgba(255, 255, 255, 0.8)';
    workZoneButton.style.background = 'transparent';
    workZoneButton.style.color = '#ffffff';
    workZoneButton.style.fontSize = '13px';
    workZoneButton.style.fontWeight = '700';
    workZoneButton.style.cursor = 'pointer';
    workZoneButton.style.letterSpacing = '0.02em';
    workZoneButton.addEventListener('click', () => {
      this.showWorkZone(properties);
      this.popup.setOptions({
        content: this.buildPopupContent(shape, popupPosition, expanded),
        position: popupPosition,
        pixelOffset: [190, -28],
        closeButton: false
      });
      this.popup.open(this.map);
    });
    body.append(workZoneButton);

    container.append(header, body);
    return container;
  }

  private createPopupRow(label: string, value: string): HTMLElement {
    const row = document.createElement('p');
    row.style.margin = '0 0 10px';
    row.style.whiteSpace = 'normal';
    row.style.overflowWrap = 'anywhere';
    row.style.wordBreak = 'break-word';

    const labelEl = document.createElement('strong');
    labelEl.textContent = `${label}: `;

    const valueEl = document.createElement('span');
    valueEl.textContent = value;
    valueEl.style.whiteSpace = 'normal';
    valueEl.style.overflowWrap = 'anywhere';
    valueEl.style.wordBreak = 'break-word';

    row.append(labelEl, valueEl);
    return row;
  }

  private getPopupCategory(properties: Partial<RoadworkProject>): string {
    const statusLabel = properties.status === 'Completed'
      ? 'Completed'
      : properties.status === 'Active'
        ? 'Active'
        : 'Planned';

    return `Road Work - ${statusLabel}`;
  }

  private getPopupRouteStatus(properties: Partial<RoadworkProject>): string {
    if (properties.status === 'Completed') {
      return 'Completed';
    }

    if ((properties.impactLevel || '').toLowerCase() === 'high') {
      return 'Closed';
    }

    return properties.status === 'Active' ? 'Active' : 'Planned';
  }

  focusProjectFromList(project: RoadworkProject): void {
    this.clearDetour();
    this.showWorkZone(project);
    this.mapStatusMessage = `Focused map on ${project.projectName}.`;
  }

  private showWorkZone(properties: Partial<RoadworkProject>): void {
    this.clearDetour();
    // Only show the selected project as the displayed project, so the orange dotted line appears
    if (properties) {
      this.displayedProjects = [properties as RoadworkProject];
      this.displayedProjectsCount = 1;
      this.updateData();
    }
    // Optionally, zoom to the route
    const routePath = this.getRoutePath(properties as RoadworkProject);
    if (routePath.length >= 2) {
      const routeBounds = atlas.data.BoundingBox.fromData([
        new atlas.data.Feature(new atlas.data.LineString(routePath))
      ]);
      this.map.setCamera({
        bounds: routeBounds,
        padding: 120
      });
    }
  }

  private requestDetourForProject(properties: Partial<RoadworkProject>): void {
    if (this.detourRequestInFlight) {
      this.mapStatusMessage = 'Detour request is already running. Please wait.';
      return;
    }

    const routePath = this.getRoutePath(properties as RoadworkProject);
    if (routePath.length < 2) {
      this.mapStatusMessage = 'A mapped route path is required to calculate a detour.';
      return;
    }

    const [startLng, startLat] = routePath[0];
    const [endLng, endLat] = routePath[routePath.length - 1];
    const points = routePath.map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
    const projectIdentifier = properties.id ?? properties.projectName ?? properties.roadSegment ?? 'project';
    const request: DetourRequest = {
      projectId: projectIdentifier,
      startLatitude: startLat,
      startLongitude: startLng,
      endLatitude: endLat,
      endLongitude: endLng,
      workZoneGeometry: points,
      maxAlternatives: 3
    };

    this.clearDetour();
    this.detourRequestInFlight = true;
    this.mapStatusMessage = 'Calculating detour options...';

    this.detourService.calculateDetour(request).pipe(
      finalize(() => (this.detourRequestInFlight = false))
    ).subscribe({
      next: (response) => this.handleDetourResponse(response, properties.projectName),
      error: (error) => {
        console.error('Detour calculation failed', error);
        this.mapStatusMessage = 'Unable to calculate detour options right now.';
      }
    });
  }

  private handleDetourResponse(response: DetourResponse, projectName?: string): void {
    if (!response.alternatives.length) {
      this.mapStatusMessage = 'Azure Maps did not return any detour alternatives.';
      return;
    }

    const bestRoute = this.getBestDetourRoute(response.alternatives);
    if (!bestRoute) {
      this.mapStatusMessage = 'Detour service returned no valid routes.';
      return;
    }

    this.renderDetourRoute(bestRoute);

    const travelMinutes = Math.max(1, Math.round(bestRoute.summary.travelTimeInSeconds / 60));
    const trafficMinutes = Math.round(bestRoute.summary.trafficDelayInSeconds / 60);
    const distanceKm = (bestRoute.summary.lengthInMeters / 1000).toFixed(1);
    const label = projectName ? ` for ${projectName}` : '';
    this.mapStatusMessage = `Best detour${label}: ${travelMinutes} min over ${distanceKm} km (traffic delay ${trafficMinutes} min).`;
  }

  private getBestDetourRoute(routes: DetourRoute[]): DetourRoute | null {
    return routes.reduce<DetourRoute | null>((best, current) =>
      !best || current.summary.travelTimeInSeconds < best.summary.travelTimeInSeconds ? current : best,
      null);
  }

  private renderDetourRoute(route: DetourRoute): void {
    if (!this.detourSource) {
      return;
    }

    const positions = route.points
      .map((point) => [point.longitude, point.latitude] as atlas.data.Position)
      .filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]));

    if (positions.length < 2) {
      return;
    }

    this.detourSource.clear();
    const detourFeature = new atlas.data.Feature(new atlas.data.LineString(positions), {
      featureType: 'detour'
    });
    this.detourSource.add(detourFeature);

    const bounds = atlas.data.BoundingBox.fromData([detourFeature]);
    if (bounds) {
      this.map.setCamera({
        bounds,
        padding: 120
      });
    }
  }

  private clearDetour(): void {
    if (this.detourSource) {
      this.detourSource.clear();
    }
  }

   private workZoneMarkers: atlas.HtmlMarker[] = [];
    /**
     * Adds Font Awesome road-barrier icon markers at the start and end of the work zone routePath.
     */
    private addWorkZoneMarkers(routePath: [number, number][]) {
      if (!routePath || routePath.length < 2 || !this.map) return;

      // Remove previous markers
      if (this.workZoneMarkers.length) {
        this.workZoneMarkers.forEach(marker => this.map.markers.remove(marker));
        this.workZoneMarkers = [];
      }

      // Start marker
      const startMarker = new atlas.HtmlMarker({
        position: routePath[0],
        htmlContent: '<i class="fa-solid fa-road-barrier" style="font-size:28px;color:#ef3b2d;"></i>',
        anchor: 'center'
      });
      this.map.markers.add(startMarker);
      this.workZoneMarkers.push(startMarker);

      // End marker
      const endMarker = new atlas.HtmlMarker({
        position: routePath[routePath.length - 1],
        htmlContent: '<i class="fa-solid fa-road-barrier" style="font-size:28px;color:#ef3b2d;"></i>',
        anchor: 'center'
      });
      this.map.markers.add(endMarker);
      this.workZoneMarkers.push(endMarker);
    }
  // Used for safer tracking in @for loops
}