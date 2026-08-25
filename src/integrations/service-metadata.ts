export type ServiceGroup =
  | "social"
  | "gaming"
  | "streaming"
  | "messaging"
  | "shopping"
  | "other";

export interface ServicePresentation {
  name: string;
  group: ServiceGroup;
  iconKey: string;
  aliases?: string[];
}

export const SERVICE_PRESENTATION: Record<string, ServicePresentation> = {
  "9gag": { name: "9GAG", group: "social", iconKey: "9gag" },
  amazon: { name: "Amazon", group: "shopping", iconKey: "amazon" },
  bereal: { name: "BeReal", group: "social", iconKey: "bereal" },
  blizzard: { name: "Blizzard", group: "gaming", iconKey: "blizzard" },
  chatgpt: {
    name: "ChatGPT",
    group: "other",
    iconKey: "openai",
    aliases: ["openai"],
  },
  dailymotion: { name: "Dailymotion", group: "streaming", iconKey: "dailymotion" },
  discord: { name: "Discord", group: "messaging", iconKey: "discord" },
  disneyplus: { name: "Disney+", group: "streaming", iconKey: "disneyplus" },
  ebay: { name: "eBay", group: "shopping", iconKey: "ebay" },
  facebook: { name: "Facebook", group: "social", iconKey: "facebook" },
  fortnite: { name: "Fortnite", group: "gaming", iconKey: "fortnite" },
  "google-chat": { name: "Google Chat", group: "messaging", iconKey: "googlechat" },
  hbomax: {
    name: "HBO Max",
    group: "streaming",
    iconKey: "max",
    aliases: ["hbomax"],
  },
  hulu: { name: "Hulu", group: "streaming", iconKey: "hulu" },
  imgur: { name: "Imgur", group: "social", iconKey: "imgur" },
  instagram: { name: "Instagram", group: "social", iconKey: "instagram" },
  leagueoflegends: {
    name: "League of Legends",
    group: "gaming",
    iconKey: "leagueoflegends",
  },
  mastodon: { name: "Mastodon", group: "social", iconKey: "mastodon" },
  messenger: { name: "Messenger", group: "messaging", iconKey: "messenger" },
  minecraft: { name: "Minecraft", group: "gaming", iconKey: "minecraft" },
  netflix: { name: "Netflix", group: "streaming", iconKey: "netflix" },
  pinterest: { name: "Pinterest", group: "social", iconKey: "pinterest" },
  "playstation-network": {
    name: "PlayStation Network",
    group: "gaming",
    iconKey: "playstation",
  },
  primevideo: { name: "Prime Video", group: "streaming", iconKey: "primevideo" },
  reddit: { name: "Reddit", group: "social", iconKey: "reddit" },
  roblox: { name: "Roblox", group: "gaming", iconKey: "roblox" },
  signal: { name: "Signal", group: "messaging", iconKey: "signal" },
  skype: { name: "Skype", group: "messaging", iconKey: "skype" },
  snapchat: { name: "Snapchat", group: "social", iconKey: "snapchat" },
  spotify: { name: "Spotify", group: "streaming", iconKey: "spotify" },
  steam: { name: "Steam", group: "gaming", iconKey: "steam" },
  telegram: { name: "Telegram", group: "messaging", iconKey: "telegram" },
  tiktok: { name: "TikTok", group: "social", iconKey: "tiktok" },
  tinder: { name: "Tinder", group: "social", iconKey: "tinder" },
  tumblr: { name: "Tumblr", group: "social", iconKey: "tumblr" },
  twitch: { name: "Twitch", group: "streaming", iconKey: "twitch" },
  twitter: {
    name: "X (Twitter)",
    group: "social",
    iconKey: "x",
    aliases: ["twitter"],
  },
  vimeo: { name: "Vimeo", group: "streaming", iconKey: "vimeo" },
  vk: { name: "VK", group: "social", iconKey: "vk" },
  whatsapp: { name: "WhatsApp", group: "messaging", iconKey: "whatsapp" },
  xboxlive: { name: "Xbox Live", group: "gaming", iconKey: "xbox" },
  youtube: { name: "YouTube", group: "streaming", iconKey: "youtube" },
  zoom: { name: "Zoom", group: "messaging", iconKey: "zoom" },
};

export function humanizeServiceId(id: string): string {
  return id
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function presentationForService(id: string): ServicePresentation {
  return (
    SERVICE_PRESENTATION[id] ?? {
      name: humanizeServiceId(id),
      group: "other",
      iconKey: id,
    }
  );
}
