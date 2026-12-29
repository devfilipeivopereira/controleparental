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
  aliexpress: { name: "AliExpress", group: "shopping", iconKey: "aliexpress" },
  amazon: { name: "Amazon", group: "shopping", iconKey: "amazon" },
  bereal: { name: "BeReal", group: "social", iconKey: "bereal" },
  blizzard: { name: "Blizzard", group: "gaming", iconKey: "blizzard" },
  bluesky: { name: "Bluesky", group: "social", iconKey: "bluesky", aliases: ["bsky"] },
  "character-ai": { name: "Character.AI", group: "other", iconKey: "characterai" },
  chatgpt: {
    name: "ChatGPT",
    group: "other",
    iconKey: "openai",
    aliases: ["openai"],
  },
  crunchyroll: {
    name: "Crunchyroll",
    group: "streaming",
    iconKey: "crunchyroll",
    aliases: ["anime"],
  },
  dailymotion: { name: "Dailymotion", group: "streaming", iconKey: "dailymotion" },
  discord: { name: "Discord", group: "messaging", iconKey: "discord" },
  disneyplus: { name: "Disney+", group: "streaming", iconKey: "disneyplus" },
  ebay: { name: "eBay", group: "shopping", iconKey: "ebay" },
  facebook: { name: "Facebook", group: "social", iconKey: "facebook" },
  fortnite: { name: "Fortnite", group: "gaming", iconKey: "fortnite" },
  "free-fire": { name: "Free Fire", group: "gaming", iconKey: "freefire", aliases: ["garena"] },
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
  kwai: { name: "Kwai", group: "social", iconKey: "kwai" },
  leagueoflegends: {
    name: "League of Legends",
    group: "gaming",
    iconKey: "leagueoflegends",
  },
  mastodon: { name: "Mastodon", group: "social", iconKey: "mastodon" },
  "mercado-livre": { name: "Mercado Livre", group: "shopping", iconKey: "mercadolivre" },
  messenger: { name: "Messenger", group: "messaging", iconKey: "messenger" },
  minecraft: { name: "Minecraft", group: "gaming", iconKey: "minecraft" },
  netflix: { name: "Netflix", group: "streaming", iconKey: "netflix" },
  nintendo: { name: "Nintendo", group: "gaming", iconKey: "nintendo", aliases: ["switch"] },
  pinterest: { name: "Pinterest", group: "social", iconKey: "pinterest" },
  "playstation-network": {
    name: "PlayStation Network",
    group: "gaming",
    iconKey: "playstation",
  },
  primevideo: { name: "Prime Video", group: "streaming", iconKey: "primevideo" },
  reddit: { name: "Reddit", group: "social", iconKey: "reddit" },
  roblox: { name: "Roblox", group: "gaming", iconKey: "roblox" },
  shein: { name: "Shein", group: "shopping", iconKey: "shein" },
  shopee: { name: "Shopee", group: "shopping", iconKey: "shopee" },
  signal: { name: "Signal", group: "messaging", iconKey: "signal" },
  skype: { name: "Skype", group: "messaging", iconKey: "skype" },
  snapchat: { name: "Snapchat", group: "social", iconKey: "snapchat" },
  spotify: { name: "Spotify", group: "streaming", iconKey: "spotify" },
  steam: { name: "Steam", group: "gaming", iconKey: "steam" },
  supercell: {
    name: "Supercell",
    group: "gaming",
    iconKey: "supercell",
    aliases: ["Brawl Stars", "Clash Royale", "Clash of Clans"],
  },
  telegram: { name: "Telegram", group: "messaging", iconKey: "telegram" },
  threads: { name: "Threads", group: "social", iconKey: "threads" },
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
  "youtube-kids": { name: "YouTube Kids", group: "streaming", iconKey: "youtubekids" },
  "youtube-music": { name: "YouTube Music", group: "streaming", iconKey: "youtubemusic" },
  zoom: { name: "Zoom", group: "messaging", iconKey: "zoom" },
};

const GROUP_CATEGORY: Partial<Record<ServiceGroup, string>> = {
  social: "social-networks",
  gaming: "gaming",
  streaming: "video-streaming",
};
/** Serviços de música ficam no grupo de streaming, mas não na categoria de vídeo do NextDNS. */
const WITHOUT_CATEGORY = new Set(["spotify", "youtube-music"]);
const CATEGORY_BY_SERVICE: Record<string, string> = { tinder: "dating" };

/** Categoria do NextDNS que, quando bloqueada, também derruba o serviço. */
export function categoryForService(id: string): string | null {
  if (WITHOUT_CATEGORY.has(id)) return null;
  return CATEGORY_BY_SERVICE[id] ?? GROUP_CATEGORY[presentationForService(id).group] ?? null;
}

/**
 * Categorias que podem alcançar o serviço. É mais ampla que `categoryForService` porque o
 * NextDNS não publica a lista de cada categoria; serve para decidir quando uma liberação
 * explícita precisa também da Allowlist.
 */
export function relatedCategoriesForService(id: string): string[] {
  const main = categoryForService(id);
  const group = presentationForService(id).group;
  return [
    ...new Set([
      ...(main ? [main] : []),
      ...(group === "messaging" || group === "social" ? ["social-networks"] : []),
      ...(group === "streaming" ? ["video-streaming", "social-networks"] : []),
      ...(id === "discord" || id === "twitch" ? ["gaming", "social-networks"] : []),
    ]),
  ];
}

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
