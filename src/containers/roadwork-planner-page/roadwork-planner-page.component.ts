import { Component, OnInit } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { RoadworkService } from '../../services/roadwork.service';

type ActiveView = 'dashboard' | 'form' | 'map' | 'brief' | 'admin';

@Component({
  selector: 'app-roadwork-planner-page',
  templateUrl: './roadwork-planner-page.component.html',
  styleUrls: ['./roadwork-planner-page.component.scss'],
  standalone: false,
})
export class RoadworkPlannerPageComponent implements OnInit {
  activeView: ActiveView = 'dashboard';
  selectedProject: RoadworkProject | null = null;
  allProjects: RoadworkProject[] = [];

  constructor(private roadworkService: RoadworkService) {}

  ngOnInit(): void {
    this.allProjects = this.roadworkService.getAll();
  }

  refreshProjects(): void {
    this.allProjects = this.roadworkService.getAll();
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
    this.activeView = 'brief';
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
    this.activeView = view;
  }
}
