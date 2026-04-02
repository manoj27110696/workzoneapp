import { Component, Input, Output, EventEmitter } from '@angular/core';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { AiSummaryService } from '../../services/ai-summary.service';
import { ImpactBrief } from '../../models/roadwork-project.model';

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

  brief: ImpactBrief | null = null;
  generating = false;

  constructor(private aiService: AiSummaryService) {}

  ngOnInit(): void {
    if (this.project) {
      this.regenerate();
    }
  }

  regenerate(): void {
    this.generating = true;
    setTimeout(() => {
      this.aiService.generateBrief(this.project!).subscribe((brief) => {
        this.brief = brief;
        this.generating = false;
      });
    }, 600);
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
