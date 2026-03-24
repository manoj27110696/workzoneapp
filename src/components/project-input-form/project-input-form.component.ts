import { Component, OnInit, Input, Output, EventEmitter } from '@angular/core';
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

  impactLevels = ['Low', 'Medium', 'High'];
  statuses = ['Draft', 'Active', 'Completed'];

  constructor(
    private fb: FormBuilder,
    private roadworkService: RoadworkService,
    private sanitizer: DomSanitizer
  ) { }

  ngOnInit(): void {
    const toDate = (val: string | undefined) => val ? new Date(val) : null;
    this.form = this.fb.group({
      projectName: [this.project?.projectName ?? '', [Validators.required, Validators.maxLength(100)]],
      description: [this.project?.description ?? '', Validators.required],
      location: [this.project?.location ?? '', Validators.required],
      roadSegment: [this.project?.roadSegment ?? '', Validators.required],
      lat: [this.project?.lat ?? 0, [Validators.required, Validators.min(-90), Validators.max(90)]],
      lng: [this.project?.lng ?? 0, [Validators.required, Validators.min(-180), Validators.max(180)]],
      startDate: [toDate(this.project?.startDate), Validators.required],
      endDate: [toDate(this.project?.endDate), Validators.required],
      impactLevel: [this.project?.impactLevel ?? 'Medium', Validators.required],
      estimatedDailyTraffic: [this.project?.estimatedDailyTraffic ?? 0, [Validators.required, Validators.min(0)]],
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
      startDate: toDateStr(raw.startDate),
      endDate: toDateStr(raw.endDate),
    }).subscribe({
      next: (saved) => this.saved.emit(saved),
      error: (error) => console.error('Failed to save project', error)
    });
  }

  onCancel(): void {
    this.cancelled.emit();
  }

  get hasValidCoordinates(): boolean {
    const lat = Number(this.form?.get('lat')?.value);
    const lng = Number(this.form?.get('lng')?.value);

    return Number.isFinite(lat) && Number.isFinite(lng)
      && lat >= -90 && lat <= 90
      && lng >= -180 && lng <= 180;
  }

  get mapPreviewUrl(): SafeResourceUrl | null {
    if (!this.hasValidCoordinates) {
      return null;
    }

    const lat = Number(this.form.get('lat')?.value);
    const lng = Number(this.form.get('lng')?.value);
    const latDelta = 0.02;
    const lngDelta = 0.02;

    const minLat = lat - latDelta;
    const maxLat = lat + latDelta;
    const minLng = lng - lngDelta;
    const maxLng = lng + lngDelta;

    const previewUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${minLng}%2C${minLat}%2C${maxLng}%2C${maxLat}&layer=mapnik&marker=${lat}%2C${lng}`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(previewUrl);
  }

  get mapExternalUrl(): string | null {
    if (!this.hasValidCoordinates) {
      return null;
    }

    const lat = Number(this.form.get('lat')?.value);
    const lng = Number(this.form.get('lng')?.value);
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

  get snapshotImpactLevel(): string {
    const level = this.form?.get('impactLevel')?.value;
    return (typeof level === 'string' && level.trim()) ? level.trim() : 'Medium';
  }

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

  get snapshotTraffic(): string {
    const traffic = Number(this.form?.get('estimatedDailyTraffic')?.value);
    if (!Number.isFinite(traffic) || traffic <= 0) {
      return 'Not set';
    }

    return traffic.toLocaleString('en-US');
  }

  get snapshotImpactClass(): string {
    const impact = this.snapshotImpactLevel.toLowerCase();
    if (impact === 'high') {
      return 'snapshot-impact-high';
    }

    if (impact === 'low') {
      return 'snapshot-impact-low';
    }

    return 'snapshot-impact-medium';
  }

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
