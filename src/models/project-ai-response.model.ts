export type ProjectAiMode = 'explain' | 'comms' | 'copilot' | 'compare' | 'map';

export interface ProjectAiResponse {
  mode: ProjectAiMode;
  title: string;
  summary?: string;
  answer?: string;
  items?: string[];
  bulletPoints?: string[];
  followUpSuggestions?: string[];
  residentNotice?: string;
  smsAlert?: string;
  webBanner?: string;
  socialPost?: string;
  recommendation?: string;
  pros?: string[];
  cons?: string[];
  generatedAt: string;
}

export interface ProjectAiRequest {
  projectId: string;
  mode: ProjectAiMode;
  question?: string;
  scenario?: string;
}
