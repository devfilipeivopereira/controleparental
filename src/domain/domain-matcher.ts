import { domainToASCII } from "node:url";

const DOMAIN_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

export function normalizeDomain(input: string): string {
  const trimmed = input.trim();
  let hostname: string;

  try {
    const url = new URL(trimmed.includes("://") ? trimmed : `http://${trimmed}`);
    hostname = url.hostname;
  } catch {
    throw new Error("Domínio inválido");
  }

  const normalized = domainToASCII(hostname).toLowerCase().replace(/\.$/, "");
  const labels = normalized.split(".");
  if (
    normalized.length > 253 ||
    labels.length < 2 ||
    labels.some((label) => !DOMAIN_LABEL.test(label))
  ) {
    throw new Error("Domínio inválido");
  }

  return normalized;
}

export function domainMatches(candidate: string, controlledDomain: string): boolean {
  const normalizedCandidate = normalizeDomain(candidate);
  const normalizedControlled = normalizeDomain(controlledDomain);
  return (
    normalizedCandidate === normalizedControlled ||
    normalizedCandidate.endsWith(`.${normalizedControlled}`)
  );
}
