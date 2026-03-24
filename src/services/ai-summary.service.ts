import { Injectable } from '@angular/core';
import { RoadworkProject, ImpactBrief } from '../models/roadwork-project.model';

@Injectable({ providedIn: 'root' })
export class AiSummaryService {

  /**
   * Generates an impact brief for a project using heuristics + AI-style summarization.
   * In production, replace the body with an HTTP call to an AI API (OpenAI, Azure OpenAI, etc.)
   */
  generateBrief(project: RoadworkProject): ImpactBrief {
    const congestionWindows = this.estimateCongestionWindows(project);
    const detourSuggestions = this.suggestDetours(project);
    const impactSummary = this.buildImpactSummary(project, congestionWindows);
    const publicNotice = this.buildPublicNotice(project, congestionWindows, detourSuggestions);

    return {
      projectId: project.id!,
      projectName: project.projectName,
      generatedAt: new Date().toISOString(),
      congestionWindows,
      detourSuggestions,
      impactSummary,
      publicNotice,
    };
  }

  private estimateCongestionWindows(project: RoadworkProject): string[] {
    const windows: string[] = [];
    const level = project.impactLevel;
    const traffic = project.estimatedDailyTraffic ?? 0;

    if (level === 'High' || traffic > 10000) {
      windows.push('Weekdays 7:00 AM – 9:00 AM (Morning Peak)');
      windows.push('Weekdays 4:00 PM – 6:30 PM (Evening Peak)');
    } else if (level === 'Medium' || traffic > 5000) {
      windows.push('Weekdays 7:30 AM – 8:30 AM (Morning Peak)');
      windows.push('Weekdays 4:30 PM – 6:00 PM (Evening Peak)');
    } else {
      windows.push('Weekdays 8:00 AM – 9:00 AM (Light congestion expected)');
    }

    windows.push(`Project duration: ${project.startDate} through ${project.endDate}`);
    return windows;
  }

  private suggestDetours(project: RoadworkProject): string[] {
    const segment = project.roadSegment || project.location;
    return [
      `Use parallel route via nearest arterial road to ${segment}`,
      `Follow temporary signage installed at the project limits on ${segment}`,
      `Visit ${project.location} area via alternate north/south connector roads`,
      'Check 511 or local traffic authority website for real-time detour updates',
    ];
  }

  private buildImpactSummary(project: RoadworkProject, windows: string[]): string {
    const traffic = project.estimatedDailyTraffic ?? 0;
    const trafficSentence = traffic > 0
      ? ` with approximately ${traffic.toLocaleString()} vehicles affected per day`
      : '';

    return (
      `The ${project.projectName} project on ${project.roadSegment || project.location} is scheduled ` +
      `from ${project.startDate} to ${project.endDate}. ` +
      `This project has an estimated impact level of ${project.impactLevel}${trafficSentence}. ` +
      `Peak congestion is expected during: ${windows.slice(0, 2).join(', ')}. ` +
      `Travelers are advised to allow additional travel time or use available detour routes. ` +
      `${project.description}`
    );
  }

  private buildPublicNotice(
    project: RoadworkProject,
    windows: string[],
    detours: string[]
  ): string {
    return (
      `PUBLIC NOTICE — ROADWORK ADVISORY\n\n` +
      `Project: ${project.projectName}\n` +
      `Location: ${project.location} — ${project.roadSegment}\n` +
      `Work Period: ${project.startDate} to ${project.endDate}\n\n` +
      `The Department of Transportation (DOT) will be conducting maintenance work on ` +
      `${project.roadSegment || project.location}. Motorists should expect delays during the ` +
      `following periods:\n` +
      windows.map(w => `  • ${w}`).join('\n') +
      `\n\nSuggested Detours:\n` +
      detours.map(d => `  • ${d}`).join('\n') +
      `\n\nFor more information, contact your local DOT district office or visit the project page. ` +
      `We apologize for any inconvenience and thank you for your patience.`
    );
  }
}
