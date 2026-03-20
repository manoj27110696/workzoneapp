import { Component, OnInit, Input, Output, EventEmitter } from '@angular/core';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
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

  constructor(private fb: FormBuilder, private roadworkService: RoadworkService) { }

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
}
