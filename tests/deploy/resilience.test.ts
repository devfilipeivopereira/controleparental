import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, test } from "vitest";

let dockerfile = "";
let stack = "";

beforeAll(async () => {
  [dockerfile, stack] = await Promise.all([
    readFile("Dockerfile", "utf8"),
    readFile("deploy/stack.yml", "utf8"),
  ]);
});

describe("container resilience", () => {
  test("allows fifteen seconds for health checks under the CPU limit", () => {
    expect(dockerfile).toMatch(/HEALTHCHECK[^\n]*--timeout=15s/);
    expect(stack).toMatch(/healthcheck:[\s\S]*?timeout: 15s/);
  });

  test("exits immediately after a successful health response", () => {
    const explicitExit = "then(r=>process.exit(r.ok?0:1))";
    expect(dockerfile).toContain(explicitExit);
    expect(stack).toContain(explicitExit);
  });

  test("recreates a task that Swarm stops after an unhealthy result", () => {
    expect(stack).toMatch(/restart_policy:[\s\S]*?condition: any/);
  });
});
