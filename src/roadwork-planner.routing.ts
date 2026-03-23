import { Routes, RouterModule } from '@angular/router';
import { NgModule } from '@angular/core';
import { RoadworkPlannerPageComponent } from './containers/roadwork-planner-page/roadwork-planner-page.component';

const routes: Routes = [
  {
    path: '',
    component: RoadworkPlannerPageComponent,
    pathMatch: 'full',
  },
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
})
export class RoadworkPlannerRouting {}
