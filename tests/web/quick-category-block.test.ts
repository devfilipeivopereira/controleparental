import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { QuickCategoryBlock } from "../../web/components/QuickCategoryBlock.js";

describe("QuickCategoryBlock", () => {
  test("renders block and manage states for categories", () => {
    const markup = renderToStaticMarkup(
      createElement(QuickCategoryBlock, {
        categories: [
          { id: "gaming", name: "Jogos" },
          { id: "social-networks", name: "Redes sociais" },
        ],
        rules: [
          {
            id: "rule-1",
            name: "Jogos",
            enabled: true,
            scheduleEnabled: false,
            quotaEnabled: false,
            targets: [{ kind: "category", id: "gaming" }],
            days: [],
          },
        ],
        onRefresh: async () => undefined,
        onManage: () => undefined,
      }),
    );

    expect(markup).toContain("Bloqueio rápido de categorias");
    expect(markup).toContain('aria-label="Gerenciar categoria Jogos"');
    expect(markup).toContain('aria-label="Bloquear categoria Redes sociais"');
  });
});
