export interface Target { recordId?: string; kind: "service" | "category" | "domain"; id: string }
export interface DayPolicy { weekday: number; quotaMinutes: number | null; windows: Array<{ start: string; end: string }> }
export interface Rule {
  id: string; name: string; enabled: boolean; scheduleEnabled: boolean; quotaEnabled: boolean;
  targets: Target[]; days: DayPolicy[]; override?: { mode: "allow" | "block"; expiresAt: string } | null;
}
export interface RuleStatus {
  ruleId: string; name: string; decision: "allowed" | "blocked"; reason: string;
  usedMinutes: number; limitMinutes: number | null; nextTransitionAt: string | null;
  appliedState: "allowed" | "blocked" | "pending" | "error"; syncHealth: string;
}
export type ServiceGroup = "social" | "gaming" | "streaming" | "messaging" | "shopping" | "other";
export interface CatalogService {
  id: string;
  name: string;
  domains: string[];
  blockingDomains: string[];
  blockingEntries: Array<{ domain: string; source: "official" | "supplemental" }>;
  blockingDomainCount: number;
  protectionMode: "broad";
  group: ServiceGroup;
  iconKey: string;
  aliases?: string[];
  configuredRuleId?: string;
}
export interface Catalog {
  services: CatalogService[];
  categories: Array<{ id: string; name: string }>;
  sourceCommit?: string | null;
  refreshedAt?: string;
  source?: "github" | "database" | "bundled";
}
