import React from "react";
import { initialsForService, resolveServiceIcon } from "../service-icons";
import type { CatalogService } from "../types";

interface Props {
  service: Pick<CatalogService, "id" | "name" | "iconKey">;
  size?: number;
}

export function ServiceLogo({ service, size = 40 }: Props) {
  const icon = resolveServiceIcon(service.id, service.iconKey);
  const style = { width: size, height: size };
  if (!icon) {
    return (
      <span className="service-logo fallback" style={style} aria-hidden="true">
        {initialsForService(service.name)}
      </span>
    );
  }
  return (
    <span
      className="service-logo"
      style={{ ...style, color: `#${icon.hex}` }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" focusable="false">
        <path fill="currentColor" d={icon.path} />
      </svg>
    </span>
  );
}
