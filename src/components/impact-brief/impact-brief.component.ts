
import { Component, Input, Output, EventEmitter } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';

@Component({
  selector: 'app-impact-brief',
  templateUrl: './impact-brief.component.html',
  styleUrls: ['./impact-brief.component.scss'],
  standalone: false,
})
export class ImpactBriefComponent {
  @Input() project: RoadworkProject | null = null;
  @Input() overlayMode = false;
  @Output() back = new EventEmitter<void>();

  @Input() generating = false;


  get brief(): RoadworkProject | null {
    return this.project;
  }


  printBrief(): void {
    window.print();
  }

  copyPublicNotice(): void {
    if (this.brief?.publicNotice) {
      navigator.clipboard.writeText(this.brief.publicNotice);
    }
  }
}
