
import { Component, Input, Output, EventEmitter, OnChanges, OnDestroy, SimpleChanges } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RoadworkProject } from '../../models/roadwork-project.model';
import { ProjectAiMode, ProjectAiResponse } from '../../models/project-ai-response.model';
import { ProjectAiService } from '../../services/project-ai.service';
import { BrowserVoiceService } from '../../services/browser-voice.service';

interface CopilotMessage {
  role: 'assistant' | 'user';
  text: string;
  bullets?: string[];
  suggestions?: string[];
  isError?: boolean;
}

@Component({
  selector: 'app-impact-brief',
  templateUrl: './impact-brief.component.html',
  styleUrls: ['./impact-brief.component.scss'],
  standalone: false,
})
export class ImpactBriefComponent implements OnChanges, OnDestroy {
  @Input() project: RoadworkProject | null = null;
  @Input() overlayMode = false;
  @Output() back = new EventEmitter<void>();

  @Input() generating = false;

  activeTab: 'impact' | 'comms' | 'options' = 'impact';
  copilotQuestion = '';
  selectedScenario = 'Compare the current closure plan with an overnight closure option from 10 PM to 5 AM.';
  copilotOpen = false;
  copilotMessages: CopilotMessage[] = [];

  explanation: ProjectAiResponse | null = null;
  comms: ProjectAiResponse | null = null;
  copilot: ProjectAiResponse | null = null;
  comparison: ProjectAiResponse | null = null;

  explanationLoading = false;
  commsLoading = false;
  copilotLoading = false;
  comparisonLoading = false;

  explanationError = '';
  commsError = '';
  copilotError = '';
  comparisonError = '';
  voiceError = '';
  copilotListening = false;
  voiceSpeaking = false;
  voiceSpeakingContext: 'impact' | 'copilot' | null = null;

  readonly compareOptions = [
    'Compare the current closure plan with an overnight closure option from 10 PM to 5 AM.',
    'Compare the current closure plan with a weekend-only execution window.',
    'Compare the current full closure plan with a partial lane-closure alternative.'
  ];

  readonly copilotPrompts = [
    'Why is this project low impact?',
    'Why is the primary detour recommended?',
    'What should planners monitor during this closure?',
    'Draft a resident-facing explanation for this project.'
  ];

  constructor(
    private projectAiService: ProjectAiService,
    private voiceService: BrowserVoiceService
  ) {}

  get brief(): RoadworkProject | null {
    return this.project;
  }

  get displayDetourLabels(): string[] {
    const startRoutes = this.brief?.detours?.startRoutes ?? [];
    const labels = startRoutes
      .map(route => route?.label?.trim())
      .filter((label): label is string => !!label);

    return labels.length ? labels : (this.brief?.detourSuggestions ?? []);
  }

  get canSpeak(): boolean {
    return this.voiceService.canSpeak;
  }

  get canListen(): boolean {
    return this.voiceService.canListen;
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['project']) {
      this.resetAiState();
    }
  }

  ngOnDestroy(): void {
    this.voiceService.stopSpeaking();
  }

  printBrief(): void {
    window.print();
  }

  copyPublicNotice(): void {
    if (this.brief?.publicNotice) {
      navigator.clipboard.writeText(this.brief.publicNotice);
    }
  }

  speakImpactBrief(): void {
    const text = this.buildImpactSpeech();
    if (!text) {
      this.voiceError = 'There is no impact briefing text to read yet.';
      return;
    }

    this.startVoicePlayback(text, 'impact');
  }

  speakCopilotResponse(): void {
    const text = this.buildCopilotSpeech();
    if (!text) {
      this.voiceError = 'Ask the copilot a question first so there is something to read aloud.';
      return;
    }

    this.startVoicePlayback(text, 'copilot');
  }

  async startCopilotVoiceInput(): Promise<void> {
    if (!this.canListen || this.copilotListening) {
      return;
    }

    this.voiceError = '';
    this.copilotListening = true;

    try {
      const transcript = await this.voiceService.listenOnce();
      if (transcript) {
        this.copilotQuestion = transcript;
        this.askCopilot(transcript);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Voice input is unavailable right now.';
      this.voiceError = message;
    } finally {
      this.copilotListening = false;
    }
  }

  setTab(tab: 'impact' | 'comms' | 'options'): void {
    this.activeTab = tab;
    if (tab === 'impact' && !this.explanation && !this.explanationLoading) {
      this.generateExplanation();
    }
  }

  generateExplanation(): void {
    this.runAiMode('explain');
  }

  generateComms(): void {
    this.runAiMode('comms');
  }

  runScenarioComparison(scenario?: string): void {
    if (scenario) {
      this.selectedScenario = scenario;
    }
    this.runAiMode('compare', { scenario: this.selectedScenario });
  }

  askCopilot(question?: string): void {
    const prompt = (question ?? this.copilotQuestion).trim();
    if (!prompt) {
      return;
    }

    this.copilotOpen = true;
    this.copilotQuestion = prompt;
    this.voiceError = '';
    this.copilotMessages = [
      ...this.copilotMessages,
      { role: 'user', text: prompt }
    ];
    this.runAiMode('copilot', { question: prompt });
  }

  toggleCopilot(open?: boolean): void {
    this.copilotOpen = open ?? !this.copilotOpen;
  }

  private runAiMode(mode: ProjectAiMode, extras?: { question?: string; scenario?: string }): void {
    if (!this.project?.id) {
      return;
    }

    this.setLoading(mode, true);
    this.setError(mode, '');

    this.projectAiService.generate(this.project.id, mode, extras).subscribe({
      next: (response) => {
        this.setResponse(mode, response);
        this.setLoading(mode, false);
        if (mode === 'copilot') {
          this.copilotQuestion = '';
          this.copilotMessages = [
            ...this.copilotMessages,
            {
              role: 'assistant',
              text: response.answer ?? response.summary ?? 'I could not generate a response for that question.',
              bullets: response.bulletPoints,
              suggestions: response.followUpSuggestions
            }
          ];
        }
      },
      error: (error: HttpErrorResponse) => {
        const message = this.buildAiErrorMessage(error);
        this.setError(mode, message);
        this.setLoading(mode, false);
        if (mode === 'copilot') {
          this.copilotMessages = [
            ...this.copilotMessages,
            {
              role: 'assistant',
              text: message,
              isError: true
            }
          ];
        }
      }
    });
  }

  private resetAiState(): void {
    this.activeTab = 'impact';
    this.copilotQuestion = '';
    this.copilotOpen = false;
    this.copilotMessages = this.buildInitialCopilotMessages();
    this.selectedScenario = this.compareOptions[0];
    this.explanation = null;
    this.comms = null;
    this.copilot = null;
    this.comparison = null;
    this.explanationError = '';
    this.commsError = '';
    this.copilotError = '';
    this.comparisonError = '';
    this.voiceError = '';
    this.explanationLoading = false;
    this.commsLoading = false;
    this.copilotLoading = false;
    this.comparisonLoading = false;
    this.copilotListening = false;
    this.voiceSpeaking = false;
    this.voiceSpeakingContext = null;
  }

  private buildInitialCopilotMessages(): CopilotMessage[] {
    return [];
  }

  private startVoicePlayback(text: string, context: 'impact' | 'copilot'): void {
    this.voiceError = '';
    this.voiceSpeaking = false;
    this.voiceSpeakingContext = null;
    this.voiceService.speak(text, {
      onStart: () => {
        this.voiceSpeaking = true;
        this.voiceSpeakingContext = context;
      },
      onEnd: () => {
        this.voiceSpeaking = false;
        this.voiceSpeakingContext = null;
      },
      onError: () => {
        this.voiceSpeaking = false;
        this.voiceSpeakingContext = null;
        this.voiceError = 'Audio playback is unavailable right now.';
      }
    });
  }

  private setLoading(mode: ProjectAiMode, value: boolean): void {
    if (mode === 'explain') this.explanationLoading = value;
    if (mode === 'comms') this.commsLoading = value;
    if (mode === 'copilot') this.copilotLoading = value;
    if (mode === 'compare') this.comparisonLoading = value;
  }

  private setError(mode: ProjectAiMode, value: string): void {
    if (mode === 'explain') this.explanationError = value;
    if (mode === 'comms') this.commsError = value;
    if (mode === 'copilot') this.copilotError = value;
    if (mode === 'compare') this.comparisonError = value;
  }

  private setResponse(mode: ProjectAiMode, response: ProjectAiResponse): void {
    if (mode === 'explain') this.explanation = response;
    if (mode === 'comms') this.comms = response;
    if (mode === 'copilot') this.copilot = response;
    if (mode === 'compare') this.comparison = response;
  }

  private buildAiErrorMessage(error: HttpErrorResponse): string {
    if (error.status === 0) {
      return 'The backend is unreachable. Start the API and resolve any database startup errors first.';
    }

    if (error.status === 503) {
      const detail = typeof error.error === 'object' ? error.error?.detail : '';
      return detail || 'Azure OpenAI is not configured on the backend yet.';
    }

    if (error.status === 404) {
      return 'This project could not be loaded for AI generation.';
    }

    if (error.status === 400) {
      return 'The AI request was rejected because required project data is missing.';
    }

    return 'AI output is unavailable right now. Please try again.';
  }

  private buildImpactSpeech(): string {
    if (!this.brief) {
      return '';
    }

    const sections: string[] = [
      `${this.brief.projectName}.`,
      this.brief.impactSummary ?? '',
    ];

    if (this.explanation?.summary || this.explanation?.answer) {
      sections.push(this.explanation.summary ?? this.explanation.answer ?? '');
    }

    if (this.explanation?.items?.length) {
      sections.push(`Key notes: ${this.explanation.items.join('. ')}.`);
    }

    if (this.brief.congestionWindows?.length) {
      sections.push(`Peak congestion windows: ${this.brief.congestionWindows.join('. ')}.`);
    }

    return sections.filter(Boolean).join(' ');
  }

  private buildCopilotSpeech(): string {
    if (!this.copilot) {
      return '';
    }

    const sections: string[] = [
      this.copilot.answer ?? this.copilot.summary ?? '',
    ];

    if (this.copilot.bulletPoints?.length) {
      sections.push(`Supporting points: ${this.copilot.bulletPoints.join('. ')}.`);
    }

    return sections.filter(Boolean).join(' ');
  }
}
