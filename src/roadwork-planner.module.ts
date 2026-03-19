import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormsModule } from '@angular/forms';
import { GridModule } from '@progress/kendo-angular-grid';
import { ButtonsModule } from '@progress/kendo-angular-buttons';
import { InputsModule } from '@progress/kendo-angular-inputs';
import { DropDownsModule } from '@progress/kendo-angular-dropdowns';
import { DialogsModule } from '@progress/kendo-angular-dialog';
import { DatePickerModule } from '@progress/kendo-angular-dateinputs';
import { TooltipsModule } from '@progress/kendo-angular-tooltip';
import { IndicatorsModule } from '@progress/kendo-angular-indicators';

import { RoadworkPlannerRouting } from './roadwork-planner.routing';
import { RoadworkPlannerPageComponent } from './containers/roadwork-planner-page/roadwork-planner-page.component';
import { ProjectDashboardComponent } from './components/project-dashboard/project-dashboard.component';
import { ProjectInputFormComponent } from './components/project-input-form/project-input-form.component';
import { ImpactMapComponent } from './components/impact-map/impact-map.component';
import { ImpactBriefComponent } from './components/impact-brief/impact-brief.component';
import { AdminMetadataComponent } from './components/admin-metadata/admin-metadata.component';

@NgModule({
  imports: [
    CommonModule,
    ReactiveFormsModule,
    FormsModule,
    RoadworkPlannerRouting,
    GridModule,
    ButtonsModule,
    InputsModule,
    DropDownsModule,
    DialogsModule,
    DatePickerModule,
    TooltipsModule,
    IndicatorsModule,
  ],
  declarations: [
    RoadworkPlannerPageComponent,
    ProjectDashboardComponent,
    ProjectInputFormComponent,
    ImpactMapComponent,
    ImpactBriefComponent,
    AdminMetadataComponent,
  ],
})
export class RoadworkPlannerModule {}
