import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import * as simpleIcons from "simple-icons";

interface SimpleIcon {
  title: string;
  hex: string;
  path: string;
}

const iconExports: Record<string, string> = {
  "9gag": "si9gag",
  aliexpress: "siAliexpress",
  amazon: "siAmazon",
  bereal: "siBereal",
  bluesky: "siBluesky",
  blizzard: "siBattledotnet",
  openai: "siOpenai",
  crunchyroll: "siCrunchyroll",
  dailymotion: "siDailymotion",
  discord: "siDiscord",
  ebay: "siEbay",
  facebook: "siFacebook",
  fortnite: "siEpicgames",
  googlechat: "siGooglechat",
  max: "siMax",
  imgur: "siImgur",
  instagram: "siInstagram",
  // Kwai é o nome internacional do Kuaishou e usa a mesma marca.
  kwai: "siKuaishou",
  leagueoflegends: "siLeagueoflegends",
  mastodon: "siMastodon",
  messenger: "siMessenger",
  minecraft: "siMinecraft",
  netflix: "siNetflix",
  nintendo: "siNintendo",
  pinterest: "siPinterest",
  playstation: "siPlaystation",
  primevideo: "siPrimevideo",
  reddit: "siReddit",
  roblox: "siRoblox",
  shopee: "siShopee",
  signal: "siSignal",
  skype: "siSkype",
  snapchat: "siSnapchat",
  spotify: "siSpotify",
  steam: "siSteam",
  telegram: "siTelegram",
  threads: "siThreads",
  tiktok: "siTiktok",
  tinder: "siTinder",
  tumblr: "siTumblr",
  twitch: "siTwitch",
  x: "siX",
  vimeo: "siVimeo",
  vk: "siVk",
  whatsapp: "siWhatsapp",
  xbox: "siXbox",
  youtube: "siYoutube",
  youtubekids: "siYoutubekids",
  youtubemusic: "siYoutubemusic",
  zoom: "siZoom",
};

const legacyIcons: Record<string, SimpleIcon> = {
  hulu: {
    title: "Hulu",
    hex: "1CE783",
    path: "M14.707 15.957h1.912V8.043h-1.912zm-3.357-2.256a.517.517 0 01-.512.511H9.727a.517.517 0 01-.512-.511v-3.19H7.303v3.345c0 1.368.879 2.09 2.168 2.09h1.868c1.189 0 1.912-.856 1.912-2.09V10.51h-1.912c.01 0 .01 3.09.01 3.19zm10.75-3.19v3.19a.517.517 0 01-.512.511h-1.112a.517.517 0 01-.511-.511v-3.19h-1.912v3.345c0 1.368.878 2.09 2.167 2.09h1.868c1.19 0 1.912-.856 1.912-2.09V10.51zm-18.32 0H2.557c-.434 0-.645.11-.645.11V8.044H0v7.903h1.9v-3.179c0-.278.234-.511.512-.511h1.112c.278 0 .511.233.511.511v3.19h1.912v-3.446c0-1.445-.967-2-2.167-2Z",
  },
};

const namespace = simpleIcons as unknown as Record<string, SimpleIcon | undefined>;
const generated: Record<string, SimpleIcon> = { ...legacyIcons };
const missing: string[] = [];
for (const [key, exportName] of Object.entries(iconExports)) {
  const icon = namespace[exportName];
  if (!icon) {
    missing.push(key);
    continue;
  }
  generated[key] = { title: icon.title, hex: icon.hex, path: icon.path };
}

const contents = `export interface GeneratedServiceIcon {\n  title: string;\n  hex: string;\n  path: string;\n}\n\nexport const SERVICE_ICONS: Record<string, GeneratedServiceIcon> = ${JSON.stringify(generated, null, 2)};\n`;
const outputPath = resolve("web/assets/service-icons.generated.ts");
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, contents, "utf8");
process.stdout.write(
  `Ícones gerados: ${Object.keys(generated).length}; fallback: ${missing.join(", ") || "nenhum"}\n`,
);
