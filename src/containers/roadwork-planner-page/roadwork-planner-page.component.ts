import { Component, OnInit } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { RoadworkService } from '../../services/roadwork.service';
import { AuthService } from '../../app/services/auth.service';

type ActiveView = 'dashboard' | 'form' | 'map' | 'brief' | 'admin';

@Component({
  selector: 'app-roadwork-planner-page',
  templateUrl: './roadwork-planner-page.component.html',
  styleUrls: ['./roadwork-planner-page.component.scss'],
  standalone: false,
})
export class RoadworkPlannerPageComponent implements OnInit {
  private readonly themeStorageKey = 'roadwork-planner-theme';

  activeView: ActiveView = 'dashboard';
  selectedProject: RoadworkProject | null = null;
  briefOverlayProject: RoadworkProject | null = null;
  allProjects: RoadworkProject[] = [];
  apiStatus: 'checking' | 'connected' | 'unavailable' = 'checking';
  theme: 'dark' | 'light' = 'dark';
  userMenuOpen = false;

  username = '';

  constructor(private roadworkService: RoadworkService, private auth: AuthService) { }

  

  ngOnInit(): void {
    this.username = this.auth.getUsername();
    this.theme = this.loadTheme();
    this.refreshProjects();
  }

  toggleTheme(): void {
    this.theme = this.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(this.themeStorageKey, this.theme);
  }

  private loadTheme(): 'dark' | 'light' {
    const savedTheme = localStorage.getItem(this.themeStorageKey);
    return savedTheme === 'light' ? 'light' : 'dark';
  }

  refreshProjects(): void {
    this.apiStatus = 'checking';
    this.roadworkService.getAll().subscribe({
      next: (projects) => {
        this.allProjects = projects;
        if (this.selectedProject?.id) {
          this.selectedProject = projects.find(project => project.id === this.selectedProject?.id) ?? this.selectedProject;
        } else if (this.activeView === 'map') {
          this.selectedProject = projects[0] ?? null;
        }
        this.apiStatus = 'connected';
      },
      error: (error) => {
        this.apiStatus = 'unavailable';
        console.error('Failed to load projects', error);
      }
    });
  }

  public logout(): void {
    console.log('Logout clicked');
    this.userMenuOpen = false;
    this.auth.logout();
    // Defensive: force navigation in case AuthService.logout() fails to navigate
    setTimeout(() => {
      if (!window.location.pathname.endsWith('/login')) {
        window.location.href = '/login';
      }
    }, 200);
  }
  
  showAddForm(): void {
    this.selectedProject = null;
    this.activeView = 'form';
  }

  showEditForm(project: RoadworkProject): void {
    this.selectedProject = project;
    this.activeView = 'form';
  }

  showBrief(project: RoadworkProject): void {
    this.selectedProject = project;
    this.briefOverlayProject = project;
    this.refreshProjects();
    this.activeView = 'map';
  }

  closeBriefOverlay(): void {
    this.briefOverlayProject = null;
  }

  onFormSaved(project: RoadworkProject): void {
    this.refreshProjects();
    this.activeView = 'dashboard';
  }

  goToDashboard(): void {
    this.refreshProjects();
    this.activeView = 'dashboard';
  }

  setView(view: ActiveView): void {
    if (view === 'map') {
      // Ensure map gets latest imported/saved projects from local storage.
      this.refreshProjects();
      if (!this.selectedProject && this.allProjects.length > 0) {
        this.selectedProject = this.allProjects[0];
      }
    }
    this.activeView = view;
  }
}
