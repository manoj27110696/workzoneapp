import { Component, Input, OnChanges, AfterViewInit, ElementRef, ViewChild, SimpleChanges } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';
import * as atlas from 'azure-maps-control';
import { environment } from 'src/enviroments/enviroment';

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

  ngAfterViewInit(): void {
    this.initMap();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if ((changes['projects'] || changes['focusedProject']) && this.dataSource) {
      this.updateData();
    }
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

      // Show project details on hover over point markers.
      this.map.events.add('mouseenter', pointIconLayer, (e: atlas.MapMouseEvent) => {
        if (!e.shapes || e.shapes.length === 0) {
          return;
        }

        const shape = e.shapes[0] as atlas.Shape;
        this.openProjectPopup(shape);
        this.map.getCanvasContainer().style.cursor = 'pointer';
      });

      // Also support click-to-open for accessibility and easier interaction.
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
        this.popup.close();
        this.map.getCanvasContainer().style.cursor = 'grab';
      });

      this.updateData();
    });
  }

  private updateData(): void {
    if (!this.dataSource) {
      return;
    }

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
    const properties = shape.getProperties();
    const popupPosition = position ?? (shape.getCoordinates() as atlas.data.Position);
    const trafficState = this.map.getTraffic();
    const trafficSummary = trafficState.incidents
      ? 'Live traffic + incidents enabled'
      : 'Live traffic enabled';

    this.popup.setOptions({
      content: `<div style="padding:10px;min-width:230px;line-height:1.4;">
                  <strong>${properties['projectName'] ?? 'Roadwork Project'}</strong><br/>
                  ${properties['location'] ?? 'Ohio'}<br/>
                  Segment: ${properties['roadSegment'] ?? 'N/A'}<br/>
                  Impact: <b>${properties['impactLevel'] ?? 'Unknown'}</b><br/>
                  ${properties['startDate'] ?? ''} – ${properties['endDate'] ?? ''}<br/>
                  <small>${trafficSummary}</small>
                </div>`,
      position: popupPosition,
      pixelOffset: [140, -18]
    });
    this.popup.open(this.map);
  }
}