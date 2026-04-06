import { Component, OnInit, Output, EventEmitter, ElementRef, ViewChild } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { RoadworkService, CsvValidationError, CsvDuplicateEntry } from '../../services/roadwork.service';
import { AiSummaryService } from '../../services/ai-summary.service';
import { AuthService } from '../../app/services/auth.service';
import { switchMap } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';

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
  gridSearchText = '';
  csvError: string | null = null;
  csvValidationErrors: CsvValidationError[] = [];
  csvDuplicates: CsvDuplicateEntry[] = [];
  showDeleteConfirm = false;
  projectToDelete: RoadworkProject | null = null;
  statusMessage = '';
  isLoading = false;
  isDeleting = false;

  importing = false;

  constructor(
    private roadworkService: RoadworkService,
    private aiService: AiSummaryService,
    private toastr: ToastrService,
    private authService: AuthService
  ) { }

  get isPlanner(): boolean {
    return this.authService.getRole() === 'ODOT Planners';
  }

  get isDistrictManager(): boolean {
    return this.authService.getRole() === 'District Manager';
  }

  get isCommunicationTeam(): boolean {
    return this.authService.getRole() === 'Communication Team';
  }

  get filteredProjects(): RoadworkProject[] {
    const term = (this.gridSearchText || '').toLowerCase().trim();
    if (!term) return this.projects;
    return this.projects.filter(p =>
      (p.projectName || '').toLowerCase().includes(term) ||
      (p.location || '').toLowerCase().includes(term) ||
      (p.roadSegment || '').toLowerCase().includes(term) ||
      (p.status || '').toLowerCase().includes(term)
    );
  }
  }

  downloadTemplate(): void {
    const link = document.createElement('a');
    link.href = 'assets/roadwork-template.csv';
    link.download = 'roadwork-template.csv';
    link.click();
  }

  ngOnInit(): void {
    this.loadProjects();
  }

  loadProjects(): void {
    this.isLoading = true;
    this.roadworkService.getAll().subscribe({
      next: (projects) => {
        this.projects = projects;
        this.isLoading = false;
        this.toastr.success('Projects loaded.');
      },
      error: () => {
        this.isLoading = false;
        this.csvError = 'Failed to load projects from backend API.';
      }
    });
  }

  openCsvPicker(): void {
    this.csvUploadInput?.nativeElement.click();
  }

  onCsvUpload(event: Event): void {
    this.csvError = null;
    this.csvValidationErrors = [];
    this.csvDuplicates = [];
    this.statusMessage = '';
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.name.endsWith('.csv')) {
      this.csvError = 'Please upload a valid .csv file.';
      this.toastr.error('Please upload a valid .csv file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      const result = this.roadworkService.parseCsvWithValidation(text, this.projects);

      this.csvValidationErrors = result.errors;
      this.csvDuplicates = result.duplicates;

      if (result.errors.length > 0) {
        this.toastr.error(`${result.errors.length} validation error(s) found in CSV.`);
      }
      if (result.duplicates.length > 0) {
        this.toastr.warning(`${result.duplicates.length} duplicate(s) detected.`);
      }

      if (!result.validProjects.length) {
        this.csvError = 'No valid rows found after validation. Please fix the errors below and re-upload.';
        this.toastr.error('No valid rows to import.');
        return;
      }

      this.roadworkService.saveMany(result.validProjects as RoadworkProject[]).subscribe({
        next: () => {
          this.loadProjects();
          this.statusMessage = `Uploaded ${result.validProjects.length} projects from CSV.`;
          this.toastr.success(`Uploaded ${result.validProjects.length} projects from CSV.`);
        },
        error: () => {
          this.csvError = 'Failed to persist uploaded CSV projects.';
          this.toastr.error('Failed to persist uploaded CSV projects.');
        }
      });
    };
    reader.readAsText(file);
    input.value = '';
  }

  generateBriefFor(project: RoadworkProject): void {
    const brief = this.aiService.generateBrief(project);
    // project.congestionWindows = brief.congestionWindows;
    // project.detourSuggestions = brief.detourSuggestions;
    // project.impactSummary = brief.impactSummary;
    // project.publicNotice = brief.publicNotice;

    this.roadworkService.save(project).subscribe({
      next: (savedProject) => {
        this.statusMessage = `Generated impact brief for ${savedProject.projectName}.`;
        this.toastr.success(`Impact brief generated for ${savedProject.projectName}`);
        this.viewBrief.emit(savedProject);
      },
      error: () => {
        this.csvError = 'Failed to save generated impact brief.';
        this.toastr.error('Failed to save generated impact brief.');
      }
    });
  }

  confirmDelete(project: RoadworkProject): void {
    this.projectToDelete = project;
    this.showDeleteConfirm = true;
  }

  deleteConfirmed(): void {
    if (this.projectToDelete?.id) {
      this.isDeleting = true;
      this.roadworkService.delete(this.projectToDelete.id).subscribe({
        next: () => {
          this.isDeleting = false;
          this.loadProjects();
          this.statusMessage = 'Project deleted.';
          this.toastr.success('Project deleted.');
        },
        error: () => {
          this.isDeleting = false;
          this.csvError = 'Failed to delete project.';
        }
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

  approveProject(project: RoadworkProject): void {
    // TODO: Implement approval logic, e.g., call a service or update status
    // Example: this.roadworkService.approveProject(project.id).subscribe(...)
    this.toastr.success(`Approved project: ${project.projectName}`);
    console.log('Approved project:', project);
  }

  rejectProject(project: RoadworkProject): void {
    // TODO: Implement rejection logic, e.g., call a service or update status
    // Example: this.roadworkService.rejectProject(project.id).subscribe(...)
    this.toastr.info(`Rejected project: ${project.projectName}`);
    console.log('Rejected project:', project);
  }

  addProjectClicked(): void {
    this.addProject.emit();
    this.toastr.success('New project form opened.');
  }
}
