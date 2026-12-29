import {
  managedTargetKey,
  type ManagedTarget,
  type ManagedTargetStateRequest,
  type ManagedTargetStateResult,
  type NextDnsLogEvent,
  type ProtectionSettings,
  type RemoteState,
} from "../src/integrations/nextdns-client.js";

/** Perfil NextDNS em memória: exercita o fluxo real sem tocar em nenhuma conta. */
export class FakeNextDns {
  onWrite?: () => void;
  readonly services = new Map<string, boolean>();
  readonly categories = new Map<string, boolean>([
    ["gambling", true],
    ["social-networks", false],
  ]);
  readonly denylist = new Map<string, boolean>();
  readonly allowlist = new Map<string, boolean>([
    ["escola.example", true],
    ["ps5.np.playstation.net", true],
  ]);
  protections = { safeSearch: true, youtubeRestrictedMode: false, blockBypass: true };

  private listFor(kind: "service" | "category" | "domain") {
    return kind === "service" ? this.services : kind === "category" ? this.categories : this.denylist;
  }
  async getProfile() {
    const items = (list: Map<string, boolean>) => [...list].map(([id, active]) => ({ id, active }));
    return { id: "preview", denylist: items(this.denylist), allowlist: items(this.allowlist) };
  }
  async getRemoteState(): Promise<RemoteState> {
    return {
      services: new Map(this.services),
      categories: new Map(this.categories),
      denylist: new Map(this.denylist),
      allowlist: new Map(this.allowlist),
      protections: { ...this.protections },
      fetchedAt: new Date(),
    };
  }
  async setTargetState(target: ManagedTarget, active: boolean) {
    return (await this.syncTargetStates([{ ...target, active }])).get(managedTargetKey(target))!.changed;
  }
  async syncTargetStates(requests: ManagedTargetStateRequest[]) {
    const results = new Map<string, ManagedTargetStateResult>();
    for (const request of requests) {
      const list = this.listFor(request.kind);
      const existed = list.has(request.id);
      const changed = request.remove ? existed : (list.get(request.id) ?? false) !== request.active;
      if (request.remove) list.delete(request.id);
      else if (existed || request.active) list.set(request.id, request.active);
      results.set(managedTargetKey(request), {
        changed,
        created: changed && !existed,
        removed: Boolean(request.remove && existed),
      });
      if (changed) this.onWrite?.();
    }
    return results;
  }
  async removeCreatedDomain(domain: string) {
    this.denylist.delete(domain);
    this.onWrite?.();
  }
  async updateProtections(patch: Partial<ProtectionSettings>) {
    this.protections = { ...this.protections, ...patch };
    this.onWrite?.();
  }
  async listAllowlist() {
    return new Map(this.allowlist);
  }
  async addAllowDomain(domain: string) {
    this.allowlist.set(domain, true);
    this.onWrite?.();
  }
  async setAllowDomainActive(domain: string, active: boolean) {
    this.allowlist.set(domain, active);
    this.onWrite?.();
  }
  async removeAllowDomain(domain: string) {
    this.allowlist.delete(domain);
    this.onWrite?.();
  }
  async searchLogs(input: { search?: string }): Promise<NextDnsLogEvent[]> {
    const events: NextDnsLogEvent[] = [
      {
        timestamp: new Date().toISOString(),
        domain: "anuncios.example",
        status: "blocked",
        reasons: [{ id: "blocklist:oisd", name: "OISD" }],
      },
    ];
    return events.filter((event) => !input.search || event.domain.includes(input.search));
  }
}
