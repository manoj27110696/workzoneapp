import { Component, OnInit } from '@angular/core';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { RoadworkService } from '../../services/roadwork.service';

@Component({
  selector: 'app-admin-metadata',
  templateUrl: './admin-metadata.component.html',
  styleUrls: ['./admin-metadata.component.scss'],
  standalone: false,
})
export class AdminMetadataComponent implements OnInit {
  projects: RoadworkProject[] = [];
  editingProject: RoadworkProject | null = null;
  form: FormGroup | null = null;
  saved = false;

  impactLevels = ['Low', 'Medium', 'High'];
  statuses = ['Draft', 'Active', 'Completed'];

  constructor(private roadworkService: RoadworkService, private fb: FormBuilder) { }

  ngOnInit(): void {
    this.loadProjects();
  }

  loadProjects(): void {
    this.roadworkService.getAll().subscribe({
      next: (projects) => this.projects = projects,
      error: (error) => console.error('Failed to load projects', error)
    });
  }

  selectProject(project: RoadworkProject): void {
    this.saved = false;
    this.editingProject = project;
    this.form = this.fb.group({
      projectName: [project.projectName, [Validators.required, Validators.maxLength(100)]],
      description: [project.description, Validators.required],
      location: [project.location, Validators.required],
      roadSegment: [project.roadSegment, Validators.required],
      impactLevel: [project.impactLevel, Validators.required],
      status: [project.status, Validators.required],
      estimatedDailyTraffic: [project.estimatedDailyTraffic, [Validators.required, Validators.min(0)]],
    });
  }

  onSave(): void {
    if (!this.form || this.form.invalid || !this.editingProject) return;
    this.roadworkService.save({ ...this.editingProject, ...this.form.value }).subscribe({
      next: (updated) => {
        this.editingProject = updated;
        this.loadProjects();
        this.saved = true;
      },
      error: (error) => console.error('Failed to save project', error)
    });
  }

  cancelEdit(): void {
    this.editingProject = null;
    this.form = null;
  }
}
