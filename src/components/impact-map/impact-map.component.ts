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
  @ViewChild('mapContainer') mapContainer!: ElementRef;

  private map!: atlas.Map;
  private dataSource!: atlas.source.DataSource;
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
    if (changes['projects'] && this.dataSource) {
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

    this.map.events.add('ready', () => {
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

      // Add a dedicated line layer that highlights roadwork corridors.
      this.map.layers.add(new atlas.layer.LineLayer(this.dataSource, 'project-routes', {
        filter: ['==', ['get', 'featureType'], 'route'],
        strokeColor: '#f97316',
        strokeWidth: 5,
        strokeDashArray: [16, 8],
        lineJoin: 'round',
        lineCap: 'round'
      }));

      // Add a BubbleLayer with data-driven styling for impact levels.
      this.map.layers.add(new atlas.layer.BubbleLayer(this.dataSource, 'project-bubbles', {
        filter: ['==', ['get', 'featureType'], 'point'],
        color: [
          'match',
          ['get', 'impactLevel'],
          'High', '#dc2626',
          'Medium', '#f97316',
          '#16a34a'
        ],
        strokeColor: 'white',
        strokeWidth: 2,
        radius: 9
      }));

      // Add a SymbolLayer to label each road segment name above the bubble.
      this.map.layers.add(new atlas.layer.SymbolLayer(this.dataSource, 'project-labels', {
        filter: ['==', ['get', 'featureType'], 'point'],
        iconOptions: { image: 'none' },
        textOptions: {
          textField: ['get', 'roadSegment'],
          offset: [0, -1.6],
          size: 11,
          color: '#1a3a6b',
          haloColor: 'white',
          haloWidth: 2
        }
      }));

      // Add a popup instance
      const popup = new atlas.Popup();

      // Add click event to show project details.
      this.map.events.add('click', (e) => {
        if (e.shapes && e.shapes.length > 0) {
          const properties = (e.shapes[0] as atlas.Shape).getProperties();
          const trafficState = this.map.getTraffic();
          const trafficSummary = trafficState.incidents
            ? 'Live traffic + incidents enabled'
            : 'Live traffic enabled';

          popup.setOptions({
            content: `<div style="padding:10px">
                        <strong>${properties['projectName']}</strong><br/>
                        ${properties['location']}<br/>
                        Impact: <b>${properties['impactLevel']}</b><br/>
                        ${properties['startDate']} – ${properties['endDate']}<br/>
                        <small>${trafficSummary}</small>
                      </div>`,
            position: (e.shapes[0] as atlas.Shape).getCoordinates() as atlas.data.Position
          });
          popup.open(this.map);
        }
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

    this.projects
      .filter(p => p.lat !== undefined && p.lng !== undefined)
      .forEach(project => {
        pointFeatures.push(new atlas.data.Feature(new atlas.data.Point([project.lng, project.lat]), {
          ...project,
          featureType: 'point'
        }));

        const corridorPaths = this.getCorridorPaths(project);
        corridorPaths.forEach(path => {
          routeFeatures.push(new atlas.data.Feature(new atlas.data.LineString(path), {
            ...project,
            featureType: 'route'
          }));
        });
      });

    const combined = [...routeFeatures, ...pointFeatures];
    if (combined.length > 0) {
      this.dataSource.add(combined);
      this.map.setCamera({
        bounds: atlas.data.BoundingBox.fromData(combined),
        padding: 60
      });
    }
  }

  private getCorridorPaths(project: RoadworkProject): atlas.data.Position[][] {
    const workZonePaths = (project.workZoneLines ?? [])
      .map(line => (line.Polyline ?? []).map(coord => [coord[0], coord[1]] as atlas.data.Position))
      .filter(path => path.length > 1);

    const catalogPath = this.routeCatalog[project.roadSegment];
    if (catalogPath) {
      workZonePaths.push(catalogPath);
    }

    return workZonePaths;
  }
}