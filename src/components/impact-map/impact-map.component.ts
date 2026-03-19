import { Component, Input, OnChanges, AfterViewInit, ElementRef, ViewChild, SimpleChanges } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';

declare const L: any;

@Component({
  selector: 'app-impact-map',
  templateUrl: './impact-map.component.html',
  styleUrls: ['./impact-map.component.scss'],
  standalone: false,
})
export class ImpactMapComponent implements AfterViewInit, OnChanges {
  @Input() projects: RoadworkProject[] = [];
  @ViewChild('mapContainer') mapContainer!: ElementRef;

  private map: any;
  private markers: any[] = [];
  private leafletLoaded = false;

  ngAfterViewInit(): void {
    this.loadLeaflet().then(() => {
      this.initMap();
      this.renderMarkers();
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['projects'] && this.leafletLoaded && this.map) {
      this.renderMarkers();
    }
  }

  private loadLeaflet(): Promise<void> {
    return new Promise((resolve) => {
      if (typeof L !== 'undefined') {
        this.leafletLoaded = true;
        resolve();
        return;
      }
      // Inject Leaflet CSS
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
      // Inject Leaflet JS
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => {
        this.leafletLoaded = true;
        resolve();
      };
      document.body.appendChild(script);
    });
  }

  private initMap(): void {
    const defaultLat = this.projects[0]?.lat || 39.5;
    const defaultLng = this.projects[0]?.lng || -98.35;
    this.map = L.map(this.mapContainer.nativeElement).setView([defaultLat, defaultLng], 7);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(this.map);
  }

  private renderMarkers(): void {
    // Clear existing markers
    this.markers.forEach(m => m.remove());
    this.markers = [];

    this.projects.forEach(project => {
      if (!project.lat || !project.lng) return;
      const color = project.impactLevel === 'High' ? 'red' : project.impactLevel === 'Medium' ? 'orange' : 'green';
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:14px;height:14px;border-radius:50%;background:${color};border:2px solid white;box-shadow:0 1px 3px rgba(0,0,0,0.4)"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });
      const marker = L.marker([project.lat, project.lng], { icon })
        .addTo(this.map)
        .bindPopup(
          `<strong>${project.projectName}</strong><br/>` +
          `${project.location}<br/>` +
          `Segment: ${project.roadSegment}<br/>` +
          `Impact: <b>${project.impactLevel}</b><br/>` +
          `${project.startDate} – ${project.endDate}`
        );
      this.markers.push(marker);
    });

    if (this.markers.length > 0) {
      const group = L.featureGroup(this.markers);
      this.map.fitBounds(group.getBounds().pad(0.2));
    }
  }
}
