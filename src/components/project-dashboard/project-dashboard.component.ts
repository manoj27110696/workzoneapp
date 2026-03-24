import { Component, OnInit, Output, EventEmitter, ElementRef, ViewChild } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { RoadworkService } from '../../services/roadwork.service';
import { AiSummaryService } from '../../services/ai-summary.service';
import { switchMap } from 'rxjs/operators';

@Component({
  selector: 'app-project-dashboard',
  templateUrl: './project-dashboard.component.html',
  styleUrls: ['./project-dashboard.component.scss'],
  standalone: false,
})
export class ProjectDashboardComponent implements OnInit {
  @Output() addProject = new EventEmitter<void>();
  @Output() editProject = new EventEmitter<RoadworkProject>();
  @Output() viewBrief = new EventEmitter<RoadworkProject>();
  @ViewChild('csvUploadInput') csvUploadInput?: ElementRef<HTMLInputElement>;

  projects: RoadworkProject[] = [];
  csvError: string | null = null;
  showDeleteConfirm = false;
  projectToDelete: RoadworkProject | null = null;
  statusMessage = '';

  importing = false;

  constructor(
    private roadworkService: RoadworkService,
    private aiService: AiSummaryService
  ) { }

  ngOnInit(): void {
    this.loadProjects();
  }

  loadProjects(): void {
    this.roadworkService.getAll().subscribe({
      next: (projects) => {
        this.projects = projects;
      },
      error: () => {
        this.csvError = 'Failed to load projects from backend API.';
      }
    });
  }

  openCsvPicker(): void {
    this.csvUploadInput?.nativeElement.click();
  }

  importOdotEvents(): void {
    this.importing = true;
    this.csvError = null;
    this.statusMessage = 'Importing ODOT events.';
    this.roadworkService.importFromEventsJson().subscribe({
      next: (projects) => {
        this.roadworkService.saveMany(projects).subscribe({
          next: () => {
            this.loadProjects();
            this.importing = false;
            this.statusMessage = `Imported ${projects.length} roadwork projects from ODOT events.`;
          },
          error: () => {
            this.csvError = 'Failed to persist imported projects.';
            this.importing = false;
          }
        });
      },
      error: () => {
        this.csvError = 'Failed to load ODOT events JSON.';
        this.importing = false;
      },
    });
  }

  onCsvUpload(event: Event): void {
    this.csvError = null;
    this.statusMessage = '';
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.name.endsWith('.csv')) {
      this.csvError = 'Please upload a valid .csv file.';
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      const parsed = this.roadworkService.parseCsv(text);
      if (!parsed.length) {
        this.csvError = 'No valid rows found. Ensure the CSV has a header row and project_name column.';
        return;
      }

      this.roadworkService.saveMany(parsed as RoadworkProject[]).subscribe({
        next: () => {
          this.loadProjects();
          this.statusMessage = `Uploaded ${parsed.length} projects from CSV.`;
        },
        error: () => this.csvError = 'Failed to persist uploaded CSV projects.'
      });
    };
    reader.readAsText(file);
    input.value = '';
  }

  generateBriefFor(project: RoadworkProject): void {
    const brief = this.aiService.generateBrief(project);
    project.congestionWindows = brief.congestionWindows;
    project.detourSuggestions = brief.detourSuggestions;
    project.impactSummary = brief.impactSummary;
    project.publicNotice = brief.publicNotice;

    this.roadworkService.save(project).subscribe({
      next: (savedProject) => {
        this.statusMessage = `Generated impact brief for ${savedProject.projectName}.`;
        this.viewBrief.emit(savedProject);
      },
      error: () => this.csvError = 'Failed to save generated impact brief.'
    });
  }

  confirmDelete(project: RoadworkProject): void {
    this.projectToDelete = project;
    this.showDeleteConfirm = true;
  }

  deleteConfirmed(): void {
    if (this.projectToDelete?.id) {
      this.roadworkService.delete(this.projectToDelete.id).subscribe({
        next: () => {
          this.loadProjects();
          this.statusMessage = 'Project deleted.';
        },
        error: () => this.csvError = 'Failed to delete project.'
      });
    }
    this.showDeleteConfirm = false;
    this.projectToDelete = null;
  }

  closeDeleteDialog(): void {
    this.showDeleteConfirm = false;
    this.projectToDelete = null;
  }

  getImpactClass(level: string): string {
    return level === 'High' ? 'badge-danger' : level === 'Medium' ? 'badge-warning' : 'badge-success';
  }

  get activeProjectsCount(): number {
    return this.projects.filter((project) => project.status === 'Active').length;
  }

  get highImpactProjectsCount(): number {
    return this.projects.filter((project) => project.impactLevel === 'High').length;
  }

  get draftProjectsCount(): number {
    return this.projects.filter((project) => project.status === 'Draft').length;
  }

  get completedProjectsCount(): number {
    return this.projects.filter((project) => project.status === 'Completed').length;
  }
}
