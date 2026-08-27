import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { ConfirmDialog } from "../../web/components/ConfirmDialog.js";

describe("ConfirmDialog", () => {
  test("labels a destructive confirmation and focuses the safe action first", () => {
    const markup = renderToStaticMarkup(
      createElement(ConfirmDialog, {
        open: true,
        title: "Excluir regra Jogos?",
        description: "O bloqueio será removido.",
        confirmLabel: "Excluir regra",
        busyLabel: "Excluindo…",
        busy: false,
        onCancel: () => undefined,
        onConfirm: () => undefined,
      }),
    );

    expect(markup).toContain("<dialog");
    expect(markup).toContain('aria-labelledby="confirm-dialog-title"');
    expect(markup).toContain('aria-describedby="confirm-dialog-description"');
    expect(markup).toContain("autofocus");
    expect(markup).toContain("Excluir regra");
  });

  test("renders the busy label and disables both actions", () => {
    const markup = renderToStaticMarkup(
      createElement(ConfirmDialog, {
        open: true,
        title: "Excluir regra Jogos?",
        description: "O bloqueio será removido.",
        confirmLabel: "Excluir regra",
        busyLabel: "Excluindo…",
        busy: true,
        onCancel: () => undefined,
        onConfirm: () => undefined,
      }),
    );

    expect(markup).toContain("Excluindo…");
    expect(markup.match(/disabled=""/g)).toHaveLength(2);
  });
});
