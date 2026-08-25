import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { SERVICE_PRESENTATION } from "../src/integrations/service-metadata.js";

interface GithubTree {
  sha?: string;
  tree?: Array<{ path?: string; type?: string }>;
}

const treeResponse = await fetch(
  "https://api.github.com/repos/nextdns/services/git/trees/main?recursive=1",
  {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "nextdns-parental-control",
    },
  },
);
if (!treeResponse.ok) throw new Error(`GitHub HTTP ${treeResponse.status}`);

const tree = (await treeResponse.json()) as GithubTree;
const paths = (tree.tree ?? [])
  .filter((item) => item.type === "blob" && /^services\/[^/]+$/.test(item.path ?? ""))
  .map((item) => item.path as string)
  .sort();
if (!tree.sha || paths.length === 0) throw new Error("Árvore oficial vazia ou sem commit");

const services = await Promise.all(
  paths.map(async (path) => {
    const response = await fetch(
      `https://raw.githubusercontent.com/nextdns/services/main/${path}`,
    );
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    const domains = [
      ...new Set(
        (await response.text())
          .split(/\r?\n/)
          .map((line) => line.trim().toLowerCase())
          .filter((line) => line.length > 0 && !line.startsWith("#")),
      ),
    ].sort();
    if (domains.length === 0) throw new Error(`${path}: sem domínios`);
    return { id: path.slice("services/".length), domains };
  }),
);

const missing = Object.keys(SERVICE_PRESENTATION).filter(
  (id) => !services.some((service) => service.id === id),
);
if (missing.length > 0) throw new Error(`Serviços ausentes: ${missing.join(", ")}`);

await writeFile(
  resolve("src/integrations/nextdns-services.snapshot.json"),
  `${JSON.stringify({ sourceCommit: tree.sha, services }, null, 2)}\n`,
  "utf8",
);
process.stdout.write(`Snapshot ${tree.sha}: ${services.length} serviços\n`);
