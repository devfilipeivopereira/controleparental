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
  test("probes health with busybox wget instead of starting another Node process", () => {
    expect(dockerfile).toMatch(/HEALTHCHECK[\s\S]*?CMD wget -q -O \/dev\/null -T 5 http:\/\/127\.0\.0\.1:3000\/health/);
    expect(dockerfile).not.toMatch(/HEALTHCHECK[\s\S]*?CMD node/);
    expect(stack).toMatch(/healthcheck:\s*\n\s*test: \["CMD", "wget"/);
  });

  test("tolerates slow starts and transient probe failures before killing the task", () => {
    expect(dockerfile).toMatch(/--start-period=90s/);
    expect(dockerfile).toMatch(/--retries=5/);
    expect(stack).toMatch(/healthcheck:[\s\S]*?retries: 5/);
    expect(stack).toMatch(/healthcheck:[\s\S]*?start_period: 90s/);
  });

  test("recreates the task indefinitely after unhealthy results or crashes", () => {
    expect(stack).toMatch(/restart_policy:[\s\S]*?condition: any/);
    expect(stack).not.toMatch(/^\s*max_attempts:/m);
  });

  test("gives the process enough CPU to avoid constant throttling", () => {
    const limit = /limits:\s*\n\s*cpus: "([\d.]+)"/.exec(stack);
    expect(Number(limit?.[1])).toBeGreaterThanOrEqual(0.5);
  });

  test("allows a graceful shutdown before Swarm kills the container", () => {
    expect(stack).toMatch(/stop_grace_period: 20s/);
  });
});
