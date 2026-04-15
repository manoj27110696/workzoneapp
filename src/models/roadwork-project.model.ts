export interface WorkZoneLine {
  Polyline: [number, number][];
}

export interface DetourRoute {
  label: string;
  delay_min: number;
  total_min: number;
  polyline: [number, number][];
}

export interface ImpactDetours {
  routes?: DetourRoute[];
  startRoutes?: DetourRoute[];
  endRoutes?: DetourRoute[];
}

export interface RoadworkProject {
  id?: string;
  projectName: string;
  description: string;
  location: string;
  headLat?: number;
  headLng?: number;
  tailLat?: number;
  tailLng?: number;
  lat: number;
  lng: number;
  roadSegment: string;
  startDate: string;
  endDate: string;
  impactLevel?: 'Low' | 'Medium' | 'High';
  estimatedDailyTraffic?: number;
  status?: 'Draft' | 'Active' | 'Completed';
  createdAt?: string;
  routePath?: [number, number][];
  // AI-generated fields
  congestionWindows?: string[];
  detourSuggestions?: string[];
  impactSummary?: string;
  publicNotice?: string;
  workZoneLines?: WorkZoneLine[];
  detours?: ImpactDetours;
  closurePolygon?: [number, number][];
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
