export interface WorkZoneLine {
  Polyline: [number, number][];
}

export interface RoadworkProject {
  id?: string;
  projectName: string;
  description: string;
  location: string;
  lat: number;
  lng: number;
  roadSegment: string;
  startDate: string;
  endDate: string;
  impactLevel: 'Low' | 'Medium' | 'High';
  estimatedDailyTraffic: number;
  status: 'Draft' | 'Active' | 'Completed';
  createdAt?: string;
  routePath?: [number, number][];
  // AI-generated fields
  congestionWindows?: string[];
  detourSuggestions?: string[];
  impactSummary?: string;
  publicNotice?: string;
  workZoneLines?: WorkZoneLine[];
}

export interface ImpactBrief {
  projectId: string;
  projectName: string;
  generatedAt: string;
  congestionWindows: string[];
  detourSuggestions: string[];
  impactSummary: string;
  publicNotice: string;
}

export interface CsvRow {
  [key: string]: string;
}
