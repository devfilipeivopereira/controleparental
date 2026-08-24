export interface Target { recordId?: string; kind: "service" | "category" | "domain"; id: string }
export interface DayPolicy { weekday: number; quotaMinutes: number | null; windows: Array<{ start: string; end: string }> }
export interface Rule {
  id: string; name: string; enabled: boolean; scheduleEnabled: boolean; quotaEnabled: boolean;
  targets: Target[]; days: DayPolicy[]; override?: { mode: "allow" | "block"; expiresAt: string } | null;
}
export interface RuleStatus {
  ruleId: string; name: string; decision: "allowed" | "blocked"; reason: string;
  usedMinutes: number; limitMinutes: number | null; nextTransitionAt: string | null;
  appliedState: string; syncHealth: string;
}
export interface Catalog {
  services: Array<{ id: string; name: string; domains: string[] }>;
  categories: Array<{ id: string; name: string }>;
}
