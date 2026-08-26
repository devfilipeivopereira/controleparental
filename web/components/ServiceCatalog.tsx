import React, { useMemo, useState } from "react";
import {
  filterCatalogServices,
  type ServiceGroupFilter,
} from "../service-catalog";
import type { CatalogService } from "../types";
import { ServiceLogo } from "./ServiceLogo";

const groups: Array<{ id: ServiceGroupFilter; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "social", label: "Redes" },
  { id: "gaming", label: "Jogos" },
  { id: "streaming", label: "Streaming" },
  { id: "messaging", label: "Mensagens" },
  { id: "shopping", label: "Compras" },
  { id: "other", label: "Outros" },
];

interface Props {
  services: CatalogService[];
  selectedIds: Set<string>;
  onToggle(serviceId: string): void;
  onEditExisting(ruleId: string): void;
  onContinue?(): void;
}

export function ServiceCatalog({
  services,
  selectedIds,
  onToggle,
  onEditExisting,
  onContinue,
}: Props) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<ServiceGroupFilter>("all");
  const visible = useMemo(
    () => filterCatalogServices(services, query, group),
    [services, query, group],
  );

  return (
    <div className="service-catalog">
      <div className="catalog-tools">
        <label className="search-field">
          <span>Buscar serviço</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar serviço"
            autoComplete="off"
          />
        </label>
        <div className="catalog-filters" aria-label="Filtrar serviços">
          {groups.map((item) => (
            <button
              type="button"
              key={item.id}
              className={group === item.id ? "active" : ""}
              aria-pressed={group === item.id}
              onClick={() => setGroup(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="service-catalog-grid" aria-live="polite">
        {visible.map((service) => {
          const selected = selectedIds.has(service.id);
          const configured = Boolean(service.configuredRuleId);
          return (
            <button
              type="button"
              key={service.id}
              className={`service-card${selected ? " selected" : ""}${configured ? " configured" : ""}`}
              aria-pressed={configured ? undefined : selected}
              aria-label={
                configured
                  ? `Editar regra de ${service.name}`
                  : `${selected ? "Remover" : "Selecionar"} ${service.name}`
              }
              onClick={() =>
                configured
                  ? onEditExisting(service.configuredRuleId!)
                  : onToggle(service.id)
              }
            >
              <ServiceLogo service={service} />
              <span className="service-card-copy">
                <strong>{service.name}</strong>
                <small>{configured ? "Já configurado" : selected ? "Selecionado" : "Disponível"}</small>
                <small
                  className="service-protection"
                  aria-label={`Proteção ampla, ${service.blockingDomainCount} domínios`}
                >
                  Proteção ampla · {service.blockingDomainCount} domínios
                </small>
              </span>
              <span className="service-card-action" aria-hidden="true">
                {configured ? "Editar" : selected ? "✓" : "+"}
              </span>
            </button>
          );
        })}
      </div>
      {visible.length === 0 && (
        <div className="catalog-empty">Nenhum serviço encontrado com esses filtros.</div>
      )}
      {selectedIds.size > 0 && onContinue && (
        <div className="catalog-selection-bar">
          <span>{selectedIds.size} {selectedIds.size === 1 ? "serviço selecionado" : "serviços selecionados"}</span>
          <button type="button" className="primary" onClick={onContinue}>
            Configurar {selectedIds.size} {selectedIds.size === 1 ? "serviço" : "serviços"}
          </button>
        </div>
      )}
    </div>
  );
}
