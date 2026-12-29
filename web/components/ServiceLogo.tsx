import React from "react";

import { isWideMark, resolveServiceBrand } from "../service-brands";
import { initialsForService, resolveServiceIcon } from "../service-icons";

interface Props {
  service: { id: string; name: string; iconKey?: string | null };
  size?: number;
}

export function ServiceLogo({ service, size = 40 }: Props) {
  const icon = resolveServiceIcon(service.id, service.iconKey ?? undefined);
  const brand = resolveServiceBrand(service.iconKey ?? service.id, icon?.hex);
  const text = brand.initials ?? (icon ? null : initialsForService(service.name));
  return (
    <span
      className={`service-logo${brand.border ? " bordered" : ""}${isWideMark(service.iconKey ?? service.id) ? " wide" : ""}`}
      style={{
        width: size,
        height: size,
        background: brand.background,
        color: brand.foreground,
        ...(text ? { fontSize: Math.round(size * (text.length > 2 ? 0.27 : 0.4)) } : {}),
      }}
      aria-hidden="true"
    >
      {text || !icon ? (
        text
      ) : (
        <svg viewBox="0 0 24 24" focusable="false">
          {service.id === "tiktok" && (
            <>
              <path fill="#25F4EE" d={icon.path} transform="translate(-.9 -.7)" />
              <path fill="#FE2C55" d={icon.path} transform="translate(.9 .7)" />
            </>
          )}
          <path fill="currentColor" d={icon.path} />
        </svg>
      )}
    </span>
  );
}

const CATEGORY_MARKS: Record<string, { symbol: string; background: string }> = {
  porn: { symbol: "🔞", background: "#FBE3E1" },
  gambling: { symbol: "🎲", background: "#E9E3FA" },
  dating: { symbol: "💘", background: "#FDE3EC" },
  piracy: { symbol: "🏴‍☠️", background: "#E6E8EB" },
  "social-networks": { symbol: "💬", background: "#DFEEFB" },
  gaming: { symbol: "🎮", background: "#E2F3E4" },
  "video-streaming": { symbol: "🎬", background: "#FDEBD6" },
};

/** Marca de categorias e de sites avulsos, que não têm logotipo próprio. */
export function ControlMark({ kind, id, size = 44 }: { kind: "category" | "domain"; id: string; size?: number }) {
  const mark =
    kind === "domain"
      ? { symbol: "🌐", background: "#E3EDF0" }
      : (CATEGORY_MARKS[id] ?? { symbol: "🗂️", background: "#ECEBE3" });
  return (
    <span
      className="control-mark"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5), background: mark.background }}
      aria-hidden="true"
    >
      {mark.symbol}
    </span>
  );
}
