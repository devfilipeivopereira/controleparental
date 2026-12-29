export interface Target { recordId?: string; kind: "service" | "category" | "domain"; id: string }
export interface DayPolicy { weekday: number; quotaMinutes: number | null; windows: Array<{ start: string; end: string }> }
export interface Rule {
  id: string; name: string; enabled: boolean; scheduleEnabled: boolean; quotaEnabled: boolean;
  targets: Target[]; days: DayPolicy[]; override?: { mode: "allow" | "block"; expiresAt: string; resume?: Array<{ mode: "allow" | "block"; expiresAt: string }> } | null;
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
  origin?: "nextdns" | "panel";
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
export type ControlKind = "service" | "category" | "domain";
export type ControlMode = "allow" | "block" | "auto";
export interface ControlRef { kind: ControlKind; id: string }
export interface ControlItem extends ControlRef {
  name: string;
  group: ServiceGroup | null;
  iconKey: string | null;
  aliases: string[];
  state: "blocked" | "allowed";
  applied: "ok" | "pending" | "error";
  reason: string;
  manual: { mode: "allow" | "block"; until: string | null } | null;
  nextChangeAt: string | null;
  rule: {
    id: string; name: string; targetCount: number; enabled: boolean;
    scheduleEnabled: boolean; quotaEnabled: boolean;
    usedMinutes: number; limitMinutes: number | null;
  } | null;
  blockedBy: Array<ControlRef & { name: string }>;
  exception: boolean;
  allowlistConflicts: string[];
  totalBlock: boolean;
  partial: boolean;
  domainCount: number;
}
export interface ControlsPayload {
  items: ControlItem[];
  sync: { state: string; lastSuccessAt: string | null };
  remoteAvailable: boolean;
}
/** Estado anterior devolvido pelo servidor; o painel só o devolve de volta ao desfazer. */
export type ControlSnapshot = ControlRef & Record<string, unknown>;
