import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Os testes com banco em memória passam de 5 s quando a máquina está ocupada.
    testTimeout: 30_000,
    coverage: {
      reporter: ["text", "html"],
    },
  },
});
