import {
  SERVICE_ICONS,
  type GeneratedServiceIcon,
} from "./assets/service-icons.generated";

const SERVICE_ICON_ALIASES: Record<string, string> = {
  blizzard: "blizzard",
  chatgpt: "openai",
  fortnite: "fortnite",
  "google-chat": "googlechat",
  hbomax: "max",
  "playstation-network": "playstation",
  twitter: "x",
  xboxlive: "xbox",
};

export function resolveServiceIcon(
  serviceId: string,
  iconKey?: string,
): GeneratedServiceIcon | undefined {
  const key = iconKey ?? SERVICE_ICON_ALIASES[serviceId] ?? serviceId;
  return SERVICE_ICONS[key];
}

export function initialsForService(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  }
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}
