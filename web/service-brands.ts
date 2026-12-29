export interface ServiceBrand {
  /** Fundo do quadro, na cor oficial da marca. */
  background: string;
  /** Cor do símbolo sobre o fundo. */
  foreground: string;
  /** Texto usado quando não há símbolo oficial disponível. */
  initials?: string;
  border?: boolean;
}

const onWhite = (color: string): ServiceBrand => ({
  background: "#FFFFFF",
  foreground: color,
  border: true,
});

/**
 * Marcas cujo quadro não é simplesmente "símbolo branco sobre a cor oficial". Símbolos que já
 * são um círculo preenchido (Telegram, Facebook, Reddit…) ficam na cor da marca sobre branco.
 */
const BRANDS: Record<string, ServiceBrand> = {
  "9gag": { background: "#000000", foreground: "#FFFFFF" },
  amazon: { background: "#232F3E", foreground: "#FF9900" },
  bereal: { background: "#000000", foreground: "#FFFFFF" },
  characterai: { background: "#111827", foreground: "#FFFFFF", initials: "c.ai" },
  dailymotion: { background: "#0A0A0A", foreground: "#FFFFFF" },
  disneyplus: {
    background: "linear-gradient(160deg,#0B1E63 0%,#113CCF 60%,#1FA2D6 100%)",
    foreground: "#FFFFFF",
    initials: "D+",
  },
  ebay: onWhite("#E53238"),
  facebook: onWhite("#0866FF"),
  fortnite: {
    background: "linear-gradient(160deg,#7A2FF2 0%,#2FA4F2 100%)",
    foreground: "#FFFFFF",
    initials: "F",
  },
  freefire: {
    background: "linear-gradient(160deg,#F7B21B 0%,#E5521A 100%)",
    foreground: "#FFFFFF",
    initials: "FF",
  },
  googlechat: onWhite("#00AC47"),
  hulu: { background: "#0B0C0F", foreground: "#1CE783" },
  instagram: {
    background:
      "radial-gradient(circle at 28% 107%,#FDF497 0%,#FDF497 6%,#FD5949 45%,#D6249F 62%,#285AEB 92%)",
    foreground: "#FFFFFF",
  },
  kwai: { background: "#FF4906", foreground: "#FFFFFF" },
  leagueoflegends: { background: "#0A1428", foreground: "#C89B3C" },
  max: { background: "linear-gradient(160deg,#002BE7 0%,#7A1FF0 100%)", foreground: "#FFFFFF" },
  mercadolivre: { background: "#FFE600", foreground: "#2D3277", initials: "ML" },
  messenger: {
    background: "linear-gradient(35deg,#0099FF 0%,#A033FF 60%,#FF5C87 100%)",
    foreground: "#FFFFFF",
  },
  minecraft: { background: "#3C8527", foreground: "#FFFFFF" },
  netflix: { background: "#000000", foreground: "#E50914" },
  openai: { background: "#10A37F", foreground: "#FFFFFF" },
  pinterest: onWhite("#E60023"),
  playstation: { background: "#0070D1", foreground: "#FFFFFF" },
  primevideo: { background: "#00A8E1", foreground: "#FFFFFF" },
  reddit: onWhite("#FF4500"),
  roblox: { background: "#111111", foreground: "#FFFFFF" },
  shein: { background: "#000000", foreground: "#FFFFFF", initials: "S" },
  signal: onWhite("#3A76F0"),
  skype: onWhite("#00AFF0"),
  snapchat: { background: "#FFFC00", foreground: "#111111" },
  spotify: { background: "#121212", foreground: "#1ED760" },
  steam: { background: "linear-gradient(160deg,#111D2E 0%,#1387B8 100%)", foreground: "#FFFFFF" },
  supercell: { background: "#000000", foreground: "#FFFFFF", initials: "SC" },
  telegram: onWhite("#26A5E4"),
  threads: { background: "#000000", foreground: "#FFFFFF" },
  tiktok: { background: "#010101", foreground: "#FFFFFF" },
  tinder: { background: "linear-gradient(35deg,#FD267A 0%,#FF6036 100%)", foreground: "#FFFFFF" },
  tumblr: { background: "#001935", foreground: "#FFFFFF" },
  twitch: { background: "#9146FF", foreground: "#FFFFFF" },
  x: { background: "#000000", foreground: "#FFFFFF" },
  xbox: { background: "#107C10", foreground: "#FFFFFF" },
  youtube: onWhite("#FF0000"),
  youtubekids: onWhite("#FF0000"),
  youtubemusic: onWhite("#FF0000"),
};

const FALLBACK_COLORS = ["#0D6E6E", "#7A4FBF", "#B4543A", "#2F6FB0", "#5B7F2B", "#A83E6B"];

/** Símbolos que são o nome por extenso ocupam quase toda a largura para continuar legíveis. */
const WIDE_MARKS = new Set([
  "aliexpress",
  "bereal",
  "ebay",
  "hulu",
  "minecraft",
  "nintendo",
  "primevideo",
  "zoom",
]);

export function isWideMark(iconKey: string): boolean {
  return WIDE_MARKS.has(iconKey);
}

/** Marcas sem entrada própria usam a cor oficial; sem cor oficial, uma cor estável pelo nome. */
export function resolveServiceBrand(iconKey: string, hex?: string): ServiceBrand {
  const known = BRANDS[iconKey];
  if (known) return known;
  if (hex) return { background: `#${hex}`, foreground: isLight(hex) ? "#111111" : "#FFFFFF" };
  const hash = [...iconKey].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7);
  return { background: FALLBACK_COLORS[hash % FALLBACK_COLORS.length]!, foreground: "#FFFFFF" };
}

function isLight(hex: string): boolean {
  const [red, green, blue] = [0, 2, 4].map((offset) =>
    Number.parseInt(hex.slice(offset, offset + 2), 16),
  ) as [number, number, number];
  return red * 0.299 + green * 0.587 + blue * 0.114 > 186;
}
