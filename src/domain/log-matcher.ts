import { domainMatches, normalizeDomain } from "./domain-matcher.js";

export interface MatchableRule {
  id: string;
  enabled: boolean;
  activityWindowMinutes: number;
  targets: Array<{
    recordId: string;
    kind: "service" | "category" | "domain";
    id: string;
  }>;
}

export interface ControlledTargetMatch {
  ruleId: string;
  targetId: string;
  activityWindowMinutes: number;
}

export function matchControlledTargets(
  candidateDomain: string,
  rules: MatchableRule[],
  serviceDomains: Map<string, string[]>,
  reasons: Array<{ id: string; name: string }> = [],
): ControlledTargetMatch[] {
  const candidate = normalizeDomain(candidateDomain);
  const matches: ControlledTargetMatch[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    for (const target of rule.targets) {
      if (
        target.kind === "category" &&
        reasons.some((reason) => reason.id === target.id || reason.id === `category:${target.id}`)
      ) {
        matches.push({
          ruleId: rule.id,
          targetId: target.recordId,
          activityWindowMinutes: rule.activityWindowMinutes,
        });
        continue;
      }
      const domains =
        target.kind === "domain"
          ? [target.id]
          : target.kind === "service"
            ? (serviceDomains.get(target.id) ?? [])
            : [];
      if (domains.some((domain) => domainMatches(candidate, domain))) {
        matches.push({
          ruleId: rule.id,
          targetId: target.recordId,
          activityWindowMinutes: rule.activityWindowMinutes,
        });
      }
    }
  }
  return matches;
}
