/**
 * Serviços que o NextDNS não oferece no controle parental nativo. O painel os aplica somente
 * pela Denylist, com listas próprias e versionadas.
 */
export const PANEL_SERVICES: ReadonlyArray<{ id: string; domains: readonly string[] }> = [
  { id: "aliexpress", domains: ["aliexpress.com", "aliexpress.us", "aliexpress.ru", "aliexpress-media.com"] },
  { id: "bluesky", domains: ["bsky.app", "bsky.social", "bsky.network"] },
  { id: "character-ai", domains: ["character.ai", "c.ai"] },
  { id: "crunchyroll", domains: ["crunchyroll.com", "crunchyrollcdn.com", "vrv.co"] },
  {
    id: "free-fire",
    domains: ["garena.com", "garenanow.com", "freefiremobile.com", "ggblueshark.com"],
  },
  { id: "kwai", domains: ["kwai.com", "kwai.net", "kwai-pro.com", "kwaipros.com", "kwaicdn.com"] },
  { id: "mercado-livre", domains: ["mercadolivre.com.br", "mercadolivre.com", "mercadolibre.com", "mlstatic.com"] },
  {
    id: "nintendo",
    domains: ["nintendo.com", "nintendo.net", "nintendo.com.br", "nintendowifi.net", "nintendo-europe.com"],
  },
  { id: "shein", domains: ["shein.com", "shein.com.br", "ltwebstatic.com"] },
  { id: "shopee", domains: ["shopee.com.br", "shopee.com", "shopeemobile.com", "susercontent.com"] },
  {
    id: "supercell",
    domains: [
      "supercell.com",
      "supercell.net",
      "brawlstars.com",
      "brawlstarsgame.com",
      "clashofclans.com",
      "clashroyale.com",
      "clashroyaleapp.com",
    ],
  },
  { id: "threads", domains: ["threads.net", "threads.com"] },
  { id: "youtube-kids", domains: ["youtubekids.com", "kids.youtube.com"] },
  { id: "youtube-music", domains: ["music.youtube.com"] },
];

const PANEL_SERVICE_IDS = new Set(PANEL_SERVICES.map((service) => service.id));

export function isPanelService(id: string): boolean {
  return PANEL_SERVICE_IDS.has(id);
}
