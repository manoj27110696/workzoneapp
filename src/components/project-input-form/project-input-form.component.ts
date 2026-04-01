import { Component, OnInit, Input, Output, EventEmitter, ViewChild, ElementRef, AfterViewInit, OnDestroy, HostListener } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { RoadworkService } from '../../services/roadwork.service';
import * as atlas from 'azure-maps-control';
import { environment } from 'src/environments/environment';

@Component({
  selector: 'app-project-input-form',
  templateUrl: './project-input-form.component.html',
  styleUrls: ['./project-input-form.component.scss'],
  standalone: false,
})
export class ProjectInputFormComponent implements OnInit, AfterViewInit, OnDestroy {
  @Input() project: RoadworkProject | null = null;
  @Output() saved = new EventEmitter<RoadworkProject>();
  @Output() cancelled = new EventEmitter<void>();
  @ViewChild('miniMapContainer') miniMapContainer!: ElementRef;

  form!: FormGroup;
  isSaving = false;
  isMapFullscreen = false;

  private miniMap!: atlas.Map;
  private miniMapDataSource!: atlas.source.DataSource;
  private miniMapReady = false;
  private formChangesSub: any;
  private headMarker!: atlas.HtmlMarker;
  private tailMarker!: atlas.HtmlMarker;
  private roadworkMarker!: atlas.HtmlMarker;

  //impactLevels = ['Low', 'Medium', 'High'];
  statuses = ['Draft', 'Active', 'Completed'];

  constructor(
    private fb: FormBuilder,
    private roadworkService: RoadworkService,
    private toastr: ToastrService
  ) { }

  ngOnInit(): void {
    const toDate = (val: string | undefined) => val ? new Date(val) : null;

    const headLat = this.project?.headLat ?? this.project?.lat ?? 0;
    const headLng = this.project?.headLng ?? this.project?.lng ?? 0;
    const tailLat = this.project?.tailLat ?? this.project?.lat ?? 0;
    const tailLng = this.project?.tailLng ?? this.project?.lng ?? 0;

    this.form = this.fb.group({
      projectName: [this.project?.projectName ?? '', [Validators.required, Validators.maxLength(100)]],
      description: [this.project?.description ?? '', Validators.required],
      location: [this.project?.location ?? '', Validators.required],
      roadSegment: [this.project?.roadSegment ?? '', Validators.required],
      headLat: [headLat, [Validators.required, Validators.min(-90), Validators.max(90)]],
      headLng: [headLng, [Validators.required, Validators.min(-180), Validators.max(180)]],
      tailLat: [tailLat, [Validators.required, Validators.min(-90), Validators.max(90)]],
      tailLng: [tailLng, [Validators.required, Validators.min(-180), Validators.max(180)]],
      startDate: [toDate(this.project?.startDate), Validators.required],
      endDate: [toDate(this.project?.endDate), Validators.required],
      //impactLevel: [this.project?.impactLevel ?? 'Medium', Validators.required],
      status: [this.project?.status ?? 'Draft', Validators.required],
    });

    // Watch coordinate fields to update the mini map
    this.formChangesSub = this.form.valueChanges.subscribe(() => {
      this.updateMiniMap();
    });
  }

  ngAfterViewInit(): void {
    this.initMiniMap();
  }

  @HostListener('document:keydown.escape')
  onEscKey(): void {
    if (this.isMapFullscreen) this.closeFullscreen();
  }

  toggleFullscreen(): void {
    this.isMapFullscreen = !this.isMapFullscreen;
    // Resize map after DOM updates
    setTimeout(() => this.miniMap?.resize(), 50);
  }

  closeFullscreen(): void {
    this.isMapFullscreen = false;
    setTimeout(() => this.miniMap?.resize(), 50);
  }

  ngOnDestroy(): void {
    this.formChangesSub?.unsubscribe();
    this.miniMap?.dispose();
  }

  private initMiniMap(): void {
    if (!this.miniMapContainer?.nativeElement) return;

    this.miniMap = new atlas.Map(this.miniMapContainer.nativeElement, {
      authOptions: {
        authType: atlas.AuthenticationType.subscriptionKey,
        subscriptionKey: environment.azureMapsKey
      },
      center: [-82.9988, 39.9612],
      zoom: 7,
      view: 'Auto',
      interactive: true
    });

    this.miniMap.events.add('ready', () => {
      this.miniMapDataSource = new atlas.source.DataSource();
      this.miniMap.sources.add(this.miniMapDataSource);

      // Line between head and tail
      this.miniMap.layers.add(new atlas.layer.LineLayer(this.miniMapDataSource, 'route-line', {
        strokeColor: '#dc2626',
        strokeWidth: 4,
        strokeDashArray: [4, 4]
      }));

      // Create identical pin markers with different colors
      const pinSvg = (color: string, letter: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="42" viewBox="0 0 30 42">` +
        `<path d="M15 0C6.7 0 0 6.7 0 15c0 11 15 27 15 27s15-16 15-27C30 6.7 23.3 0 15 0z" fill="${color}" stroke="#333" stroke-width="1"/>` +
        `<circle cx="15" cy="15" r="7" fill="#fff"/>` +
        `<text x="15" y="19" text-anchor="middle" font-size="11" font-weight="bold" fill="${color}">${letter}</text>` +
        `</svg>`;

      this.headMarker = new atlas.HtmlMarker({
        htmlContent: pinSvg('#22c55e', 'H'),
        position: [0, 0],
        anchor: 'bottom',
        visible: false,
        draggable: true
      });
      this.tailMarker = new atlas.HtmlMarker({
        htmlContent: pinSvg('#ef4444', 'T'),
        position: [0, 0],
        anchor: 'bottom',
        visible: false,
        draggable: true
      });
      // Roadwork construction symbol at midpoint
      const roadworkSvg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">` +
        `<polygon points="18,2 34,34 2,34" fill="#f59e0b" stroke="#b45309" stroke-width="2" stroke-linejoin="round"/>` +
        `<text x="18" y="28" text-anchor="middle" font-size="18" font-weight="bold" fill="#000">⚠</text>` +
        `</svg>`;

      this.roadworkMarker = new atlas.HtmlMarker({
        htmlContent: roadworkSvg,
        position: [0, 0],
        anchor: 'center',
        visible: false,
        draggable: false
      });

      this.miniMap.markers.add(this.headMarker);
      this.miniMap.markers.add(this.tailMarker);
      this.miniMap.markers.add(this.roadworkMarker);

      // Update form fields in real time when markers are dragged
      this.miniMap.events.add('drag', this.headMarker, () => {
        const pos = this.headMarker.getOptions().position;
        if (pos) {
          const [lng, lat] = pos as [number, number];
          this.form.patchValue(
            { headLat: Math.round(lat * 1e6) / 1e6, headLng: Math.round(lng * 1e6) / 1e6 },
            { emitEvent: false }
          );
          this.updateLine();
        }
      });

      this.miniMap.events.add('drag', this.tailMarker, () => {
        const pos = this.tailMarker.getOptions().position;
        if (pos) {
          const [lng, lat] = pos as [number, number];
          this.form.patchValue(
            { tailLat: Math.round(lat * 1e6) / 1e6, tailLng: Math.round(lng * 1e6) / 1e6 },
            { emitEvent: false }
          );
          this.updateLine();
        }
      });

      this.miniMapReady = true;
      this.updateMiniMap();
    });
  }

  private updateMiniMap(): void {
    if (!this.miniMapReady || !this.miniMapDataSource) return;

    this.miniMapDataSource.clear();

    if (!this.hasValidCoordinates) {
      this.headMarker.setOptions({ visible: false });
      this.tailMarker.setOptions({ visible: false });
      this.roadworkMarker.setOptions({ visible: false });
      return;
    }

    const headLat = Number(this.form.get('headLat')?.value);
    const headLng = Number(this.form.get('headLng')?.value);
    const tailLat = Number(this.form.get('tailLat')?.value);
    const tailLng = Number(this.form.get('tailLng')?.value);

    // Update head marker (green pin with "H")
    this.headMarker.setOptions({ position: [headLng, headLat], visible: true });

    // Update tail marker (red pin with "T")
    this.tailMarker.setOptions({ position: [tailLng, tailLat], visible: true });

    this.updateLine();

    // Fit map to show both points with padding
    const bounds = atlas.data.BoundingBox.fromPositions([
      [headLng, headLat],
      [tailLng, tailLat]
    ]);
    this.miniMap.setCamera({
      bounds: bounds,
      padding: 50
    });
  }

  /** Redraws the dashed line between head and tail markers without moving the camera */
  private updateLine(): void {
    if (!this.miniMapDataSource) return;
    this.miniMapDataSource.clear();

    const headPos = this.headMarker.getOptions().position as [number, number];
    const tailPos = this.tailMarker.getOptions().position as [number, number];

    if (headPos && tailPos) {
      this.miniMapDataSource.add(new atlas.data.Feature(
        new atlas.data.LineString([headPos, tailPos])
      ));

      // Position roadwork symbol at midpoint
      const midLng = (headPos[0] + tailPos[0]) / 2;
      const midLat = (headPos[1] + tailPos[1]) / 2;
      this.roadworkMarker.setOptions({ position: [midLng, midLat], visible: true });
    }
  }

  onSave(): void {
    if (this.form.invalid || this.isSaving) return;
    this.isSaving = true;
    const raw = this.form.value;
    const toDateStr = (val: Date | null) =>
      val instanceof Date
        ? val.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' })
        : '';

    this.roadworkService.save({
      ...this.project,
      ...raw,
      lat: Number(raw.headLat ?? 0),
      lng: Number(raw.headLng ?? 0),
      headLat: Number(raw.headLat ?? 0),
      headLng: Number(raw.headLng ?? 0),
      tailLat: Number(raw.tailLat ?? 0),
      tailLng: Number(raw.tailLng ?? 0),
      startDate: toDateStr(raw.startDate),
      endDate: toDateStr(raw.endDate),
      status: this.project?.status ?? 'Draft',
    }).subscribe({
      next: (saved) => {
        this.isSaving = false;
        this.toastr.success('Project saved successfully.');
        this.saved.emit(saved);
      },
      error: (error) => {
        this.isSaving = false;
        console.error('Failed to save project', error);
      }
    });
  }

  onCancel(): void {
    this.cancelled.emit();
  }

  get hasValidCoordinates(): boolean {
    // Only show map if all head and tail coordinates are valid and tailLng is entered
    const headLat = Number(this.form?.get('headLat')?.value);
    const headLng = Number(this.form?.get('headLng')?.value);
    const tailLat = Number(this.form?.get('tailLat')?.value);
    const tailLng = Number(this.form?.get('tailLng')?.value);

    const coordsValid = [headLat, headLng, tailLat, tailLng].every(Number.isFinite)
      && headLat >= -90 && headLat <= 90
      && headLng >= -180 && headLng <= 180
      && tailLat >= -90 && tailLat <= 90
      && tailLng >= -180 && tailLng <= 180;

    // When editing an existing project, skip the touched check since fields are pre-populated
    if (this.project?.id) {
      return coordsValid;
    }
    return coordsValid && !!this.form?.get('tailLng')?.touched;
  }

  get snapshotProjectName(): string {
    const value = this.form?.get('projectName')?.value;
    return (typeof value === 'string' && value.trim()) ? value.trim() : 'Untitled Project';
  }

  get snapshotLocation(): string {
    const location = this.form?.get('location')?.value;
    return (typeof location === 'string' && location.trim()) ? location.trim() : 'Not set';
  }

  get snapshotRoadSegment(): string {
    const segment = this.form?.get('roadSegment')?.value;
    return (typeof segment === 'string' && segment.trim()) ? segment.trim() : 'Not set';
  }

  // get snapshotImpactLevel(): string {
  //   const level = this.form?.get('impactLevel')?.value;
  //   return (typeof level === 'string' && level.trim()) ? level.trim() : 'Medium';
  // }

  get snapshotStatus(): string {
    const status = this.form?.get('status')?.value;
    return (typeof status === 'string' && status.trim()) ? status.trim() : 'Draft';
  }

  get snapshotDateRange(): string {
    const startDate = this.formatSnapshotDate(this.form?.get('startDate')?.value);
    const endDate = this.formatSnapshotDate(this.form?.get('endDate')?.value);

    if (startDate === 'Not set' && endDate === 'Not set') {
      return 'Not set';
    }

    return `${startDate} to ${endDate}`;
  }

  get snapshotHeadCoordinates(): string {
    const lat = Number(this.form?.get('headLat')?.value);
    const lng = Number(this.form?.get('headLng')?.value);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return 'Not set';
    }

    return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  }

  get snapshotTailCoordinates(): string {
    const lat = Number(this.form?.get('tailLat')?.value);
    const lng = Number(this.form?.get('tailLng')?.value);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return 'Not set';
    }

    return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  }

  // get snapshotImpactClass(): string {
  //   const impact = this.snapshotImpactLevel.toLowerCase();
  //   if (impact === 'high') {
  //     return 'snapshot-impact-high';
  //   }

  //   if (impact === 'low') {
  //     return 'snapshot-impact-low';
  //   }

  //   return 'snapshot-impact-medium';
  // }

  private formatSnapshotDate(value: unknown): string {
    if (!value) {
      return 'Not set';
    }

    const dateValue = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(dateValue.getTime())) {
      return 'Not set';
    }

    return dateValue.toLocaleDateString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric'
    });
  }
}
