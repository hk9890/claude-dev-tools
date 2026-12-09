/**
 * The import rules of src/ (dependency-cruiser). Run: bun run check:boundaries
 *
 * Each rule states, in its `comment`, what it bans and why. This file is the one
 * home of the import rules: the coding doc points here. A forbidden rule sees
 * direct imports only: a ban through other modules needs a `reachable` rule.
 *
 * @type {import('dependency-cruiser').IConfiguration}
 */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular dependency: the load order then decides which module sees the other half-built. Break the cycle (often a barrel that imports a file that imports the barrel). A cycle of `import type` edges only is allowed: the build erases it, so it has no load order.",
      from: { path: "^src/" },
      to: { circular: true, viaOnly: { dependencyTypesNot: ["type-only"] } },
    },

    // Example layer rule. Copy it once per layer rule.
    // {
    //   name: "core-no-ui",
    //   severity: "error",
    //   comment: "src/core does not import src/ui: the core runs without a UI.",
    //   from: { path: "^src/core/" },
    //   to: { path: "^src/ui/" },
    // },

    // Through-barrel rule: from another layer, import a layer only through its
    // src/<layer>/index.ts. $1 is the layer of the importer, so an import inside
    // one layer stays free. Turn it on where each layer has an index.ts.
    // {
    //   name: "cross-layer-through-barrel",
    //   severity: "error",
    //   comment: "Import another layer through its barrel src/<layer>/index.ts, so that a layer can change its inside.",
    //   from: { path: "^src/([^/]+)" },
    //   to: {
    //     path: "^src/[^/]+/.+",
    //     pathNot: ["^src/$1/", "^src/[^/]+/index\\.ts$"],
    //   },
    // },

    {
      name: "no-unresolvable",
      severity: "error",
      comment: "An import of src/ that does not resolve passes every other rule: fix the import or the resolve options.",
      from: { path: "^src/" },
      to: { couldNotResolve: true },
    },
  ],
  options: {
    tsConfig: { fileName: "./tsconfig.json" },
    // See `import type` edges too: verbatimModuleSyntax erases them at build.
    tsPreCompilationDeps: true,
    doNotFollow: { path: "node_modules" },
    // Bun's own modules resolve in the runtime only, not on disk.
    builtInModules: { add: ["bun", "bun:ffi", "bun:jsc", "bun:sqlite", "bun:test", "bun:wrap"] },
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
      mainFields: ["module", "main"],
      conditionNames: ["import", "require", "node", "default"],
      exportsFields: ["exports"],
    },
  },
};
