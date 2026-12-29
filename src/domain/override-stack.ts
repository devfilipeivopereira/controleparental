export type OverrideMode = "allow" | "block";

export interface OverrideEntry {
  mode: OverrideMode;
  expiresAt: Date;
}

export interface OverrideStack extends OverrideEntry {
  /** Ações anteriores que voltam a valer quando a atual termina, da mais curta à mais longa. */
  resume?: OverrideEntry[];
}

/**
 * Validade usada por ações "até eu mudar". É uma data real (e não nula) para que uma versão
 * anterior da aplicação continue entendendo o registro em caso de rollback.
 */
export const INDEFINITE_EXPIRY = new Date("2100-01-01T00:00:00.000Z");
const INDEFINITE_THRESHOLD = Date.UTC(2090, 0, 1);
const MAX_RESUME_ENTRIES = 5;

export function isIndefinite(expiresAt: Date): boolean {
  return expiresAt.getTime() >= INDEFINITE_THRESHOLD;
}

/** Ação manual em vigor: a atual ou, se ela já terminou, a primeira anterior ainda válida. */
export function resolveActiveOverride(
  override: OverrideStack | null | undefined,
  now: Date,
): OverrideEntry | null {
  if (!override) return null;
  return (
    [override, ...(override.resume ?? [])].find(
      (entry) => entry.expiresAt.getTime() > now.getTime(),
    ) ?? null
  );
}

/**
 * Coloca uma ação nova sobre as existentes. Bloquear por 30 minutos algo liberado até amanhã
 * precisa voltar a liberado depois dos 30 minutos, e não cair na regra-base.
 *
 * Ações do mesmo tipo são substituídas: "liberar por 30 min" algo liberado sem prazo significa
 * que a liberação passa a terminar em 30 minutos.
 */
export function stackOverride(
  current: OverrideStack | null | undefined,
  next: OverrideEntry,
  now: Date,
): OverrideEntry[] {
  if (!current) return [];
  return [{ mode: current.mode, expiresAt: current.expiresAt }, ...(current.resume ?? [])]
    .filter(
      (entry) =>
        entry.mode !== next.mode &&
        entry.expiresAt.getTime() > now.getTime() &&
        entry.expiresAt.getTime() > next.expiresAt.getTime(),
    )
    .slice(0, MAX_RESUME_ENTRIES);
}
