import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function tryResolveTs(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") {
    return { shortCircuit: true, url: "data:text/javascript," };
  }

  if (specifier === "next/server") {
    const nextServer = path.resolve(ROOT, "node_modules", "next", "server.js");
    if (existsSync(nextServer)) {
      return { shortCircuit: true, url: pathToFileURL(nextServer).href };
    }
  }

  if (specifier.startsWith("@/")) {
    const target = path.resolve(ROOT, "src", specifier.slice(2));
    const resolved = tryResolveTs(target);
    if (resolved) return { shortCircuit: true, url: resolved };
  }

  if ((specifier.startsWith("./") || specifier.startsWith("../")) && !path.extname(specifier) && context.parentURL?.startsWith("file:")) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    if (parentDir.startsWith(ROOT)) {
      const target = path.resolve(parentDir, specifier);
      const resolved = tryResolveTs(target);
      if (resolved) return { shortCircuit: true, url: resolved };
    }
  }

  return nextResolve(specifier, context);
}
