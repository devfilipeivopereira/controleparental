import type { ControlItem, ControlRef, ServiceGroup } from "./types";

export type StateFilter = "all" | "blocked" | "allowed" | "temporary";

export const GROUP_LABELS: Record<ServiceGroup, string> = {
  social: "Redes sociais",
  gaming: "Jogos",
  streaming: "Vídeo e música",
  messaging: "Mensagens",
  shopping: "Compras",
  other: "Outros",
};
export const GROUP_ORDER: ServiceGroup[] = [
  "gaming",
  "social",
  "streaming",
  "messaging",
  "shopping",
  "other",
];
/** Categoria do NextDNS que cobre o grupo inteiro de uma vez. */
export const GROUP_CATEGORY: Partial<Record<ServiceGroup, string>> = {
  social: "social-networks",
  gaming: "gaming",
  streaming: "video-streaming",
};

export const DURATIONS = [
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hora" },
  { minutes: 120, label: "2 horas" },
  { minutes: 240, label: "4 horas" },
] as const;

export const controlKey = (ref: ControlRef): string => `${ref.kind}:${ref.id}`;

function searchable(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9]/g, "");
}

export function filterControls(
  items: ControlItem[],
  query: string,
  state: StateFilter,
  group: ServiceGroup | "all",
): ControlItem[] {
  const needle = searchable(query);
  return items.filter((item) => {
    if (state === "temporary" ? !item.manual?.until : state !== "all" && item.state !== state) {
      return false;
    }
    if (group !== "all" && item.group !== group) {
      const coversGroup = item.kind === "category" && GROUP_CATEGORY[group] === item.id;
      if (!coversGroup) return false;
    }
    return (
      !needle ||
      [item.name, item.id, ...item.aliases].some((value) => searchable(value).includes(needle))
    );
  });
}

export function formatMoment(value: string, now = new Date()): string {
  const date = new Date(value);
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return `às ${time}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) return `amanhã às ${time}`;
  return `em ${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} às ${time}`;
}

const REASONS: Record<string, string> = {
  always_blocked: "Até você liberar",
  outside_schedule: "Fora do horário permitido",
  quota_exhausted: "Tempo do dia esgotado",
  logs_degraded: "Sem leitura do tempo de uso",
  allowed: "Dentro do horário e da cota",
  disabled: "Regra desativada",
  nextdns: "Ligado direto no NextDNS",
};

/** Uma linha que diz por que o item está assim e quando muda. */
export function describeControl(item: ControlItem, now = new Date()): string {
  if (item.applied === "error") return "Não foi aplicado por completo; tentando de novo";
  if (item.partial) {
    return `Parcial, só por ${item.blockedBy.map((blocker) => blocker.name).join(" e ")}. Toque aqui para o bloqueio total`;
  }
  if (item.manual) {
    if (item.exception) {
      return item.manual.until
        ? `Só este, até ${formatMoment(item.manual.until, now).replace(/^às /, "")}`
        : "Só este; a categoria segue bloqueada";
    }
    if (item.manual.until && (item.manual.mode === "block") === (item.state === "blocked")) {
      const next = item.manual.mode === "block" ? "libera" : "bloqueia";
      const changes = item.nextChangeAt === item.manual.until;
      return changes
        ? `Temporário · ${next} ${formatMoment(item.manual.until, now)}`
        : `Temporário até ${formatMoment(item.manual.until, now).replace(/^às /, "")}`;
    }
    if (!item.manual.until && item.manual.mode === "block") return "Até você liberar";
  }
  if (item.blockedBy.length > 0 && (item.reason === "category" || item.reason === "service")) {
    return `Bloqueado junto com ${item.blockedBy.map((blocker) => blocker.name).join(" e ")}`;
  }
  if (item.reason === "override_allow") return "Até você bloquear";
  if (item.nextChangeAt && (item.rule?.scheduleEnabled || item.rule?.quotaEnabled)) {
    const verb = item.state === "blocked" ? "Libera" : "Bloqueia";
    return `${REASONS[item.reason] ?? "Automático"} · ${verb.toLowerCase()} ${formatMoment(item.nextChangeAt, now)}`;
  }
  if (item.reason === "unmanaged") return "Sem bloqueio";
  return REASONS[item.reason] ?? "Automático";
}

/**
 * Quem precisa mudar para o item abrir. Um serviço preso por outro serviço (YouTube Kids dentro
 * do YouTube) só abre quando o outro é liberado; preso por categoria, abre sozinho.
 */
export function releaseTargets(item: ControlItem): ControlRef[] {
  const services = item.blockedBy.filter((blocker) => blocker.kind === "service");
  if (services.length === 0) return [{ kind: item.kind, id: item.id }];
  const own = item.rule && item.reason !== "service" ? [{ kind: item.kind, id: item.id }] : [];
  return [...own, ...services.map(({ kind, id }) => ({ kind, id }))];
}

/** O que muda ao liberar ou bloquear um grupo inteiro. */
export function groupTargets(
  items: ControlItem[],
  group: ServiceGroup,
  mode: "allow" | "block",
): ControlRef[] {
  const category = GROUP_CATEGORY[group];
  const members = items.filter((item) =>
    item.kind === "category" ? item.id === category : item.group === group,
  );
  const wanted = members.filter((item) => {
    if (mode === "allow") return item.state === "blocked" && !["category", "service"].includes(item.reason);
    // Com a categoria bloqueada, só é preciso fechar o que foi liberado individualmente.
    return category
      ? item.state === "allowed" && (item.kind === "category" || Boolean(item.rule))
      : item.state === "allowed";
  });
  return wanted.map(({ kind, id }) => ({ kind, id }));
}
