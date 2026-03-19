import { Component, OnInit, Output, EventEmitter } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { RoadworkService } from '../../services/roadwork.service';
import { AiSummaryService } from '../../services/ai-summary.service';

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

  projects: RoadworkProject[] = [];
  csvError: string | null = null;
  showDeleteConfirm = false;
  projectToDelete: RoadworkProject | null = null;

  importing = false;

  constructor(
    private roadworkService: RoadworkService,
    private aiService: AiSummaryService
  ) {}

  ngOnInit(): void {
    this.loadProjects();
  }

  loadProjects(): void {
    this.projects = this.roadworkService.getAll();
  }

  importOdotEvents(): void {
    this.importing = true;
    this.roadworkService.importFromEventsJson().subscribe({
      next: (projects) => {
        projects.forEach(p => this.roadworkService.save(p));
        this.loadProjects();
        this.importing = false;
      },
      error: () => {
        this.csvError = 'Failed to load ODOT events JSON.';
        this.importing = false;
      },
    });
  }

  onCsvUpload(event: Event): void {
    this.csvError = null;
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
      parsed.forEach(p => this.roadworkService.save(p as RoadworkProject));
      this.loadProjects();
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
    this.roadworkService.save(project);
    this.viewBrief.emit(project);
  }

  confirmDelete(project: RoadworkProject): void {
    this.projectToDelete = project;
    this.showDeleteConfirm = true;
  }

  deleteConfirmed(): void {
    if (this.projectToDelete?.id) {
      this.roadworkService.delete(this.projectToDelete.id);
      this.loadProjects();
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
}
