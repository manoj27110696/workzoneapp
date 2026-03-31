import { Component, OnInit, Input, Output, EventEmitter } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { RoadworkService } from '../../services/roadwork.service';

@Component({
  selector: 'app-project-input-form',
  templateUrl: './project-input-form.component.html',
  styleUrls: ['./project-input-form.component.scss'],
  standalone: false,
})
export class ProjectInputFormComponent implements OnInit {
  @Input() project: RoadworkProject | null = null;
  @Output() saved = new EventEmitter<RoadworkProject>();
  @Output() cancelled = new EventEmitter<void>();

  form!: FormGroup;

  //impactLevels = ['Low', 'Medium', 'High'];
  statuses = ['Draft', 'Active', 'Completed'];

  constructor(
    private fb: FormBuilder,
    private roadworkService: RoadworkService,
    private sanitizer: DomSanitizer,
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
  }

  onSave(): void {
    if (this.form.invalid) return;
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
      startDate: toDateStr(raw.startDate),
      endDate: toDateStr(raw.endDate),
    }).subscribe({
      next: (saved) => {
        this.toastr.success('Project saved successfully.');
        this.saved.emit(saved);
      },
      error: (error) => {
        this.toastr.error('Failed to save project.');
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

    return [headLat, headLng, tailLat, tailLng].every(Number.isFinite)
      && headLat >= -90 && headLat <= 90
      && headLng >= -180 && headLng <= 180
      && tailLat >= -90 && tailLat <= 90
      && tailLng >= -180 && tailLng <= 180
      && !!this.form?.get('tailLng')?.touched;
  }

  get mapPreviewUrl(): SafeResourceUrl | null {
    if (!this.hasValidCoordinates) {
      return null;
    }

    // Show a route from head to tail if both are valid
    const headLat = Number(this.form.get('headLat')?.value);
    const headLng = Number(this.form.get('headLng')?.value);
    const tailLat = Number(this.form.get('tailLat')?.value);
    const tailLng = Number(this.form.get('tailLng')?.value);

    // Use a bounding box that covers both points
    const minLat = Math.min(headLat, tailLat) - 0.01;
    const maxLat = Math.max(headLat, tailLat) + 0.01;
    const minLng = Math.min(headLng, tailLng) - 0.01;
    const maxLng = Math.max(headLng, tailLng) + 0.01;

    // Show both markers (head and tail) using OpenStreetMap static embed (no route line, but both markers)
    // For a simple embed, only one marker is supported, so show head marker, but in the future a custom map can be used
    // For now, show the head marker as before
    const previewUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${minLng}%2C${minLat}%2C${maxLng}%2C${maxLat}&layer=mapnik&marker=${headLat}%2C${headLng}`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(previewUrl);
  }

  get mapExternalUrl(): string | null {
    if (!this.hasValidCoordinates) {
      return null;
    }

    const lat = Number(this.form.get('headLat')?.value);
    const lng = Number(this.form.get('headLng')?.value);
    return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=14/${lat}/${lng}`;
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
