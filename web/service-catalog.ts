import type { CatalogService, ServiceGroup } from "./types";

export type ServiceGroupFilter = "all" | ServiceGroup;

function searchable(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9]/g, "");
}

export function filterCatalogServices(
  services: CatalogService[],
  query: string,
  group: ServiceGroupFilter,
): CatalogService[] {
  const needle = searchable(query);
  return services
    .filter((service) => group === "all" || service.group === group)
    .filter((service) => {
      if (!needle) return true;
      return [service.name, service.id, ...(service.aliases ?? []), ...service.domains].some(
        (value) => searchable(value).includes(needle),
      );
    })
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}
