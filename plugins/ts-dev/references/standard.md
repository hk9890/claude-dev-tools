# The ts-dev standard

The tools and techniques that every Bun + TypeScript project uses.

A project departs from a rule only with the reason written in its own docs. An audit reports such a rule `n-a`, with the doc line as evidence.

A layer is a directory under `src/` that the project's coding or architecture doc names as a layer. `src/` has layers where that doc names two or more. The test directory is `test/` or `tests/`.

The mise config is `.mise.toml`, `mise.toml` or `.config/mise.toml`. The ESLint config is the `eslint.config.*` flat config of the project.

| id | rule | why | how to check |
|---|---|---|---|
| `ts-mise` | The mise config `[tools]` pins an exact `bun` version. | The developer and CI use the same Bun. | The mise config: `bun` has a full version, not `latest` or a prefix. |
| `ts-gate` | `package.json` scripts: `check:types` runs `tsc --noEmit`; `lint`; `check:boundaries` where the project has layers; `check` runs those; `ci` runs `check`, the build where there is one, and `bun test`. `bun run ci` is the one gate. | Agents, developers and CI run one command, so the checks cannot drift. | `package.json` `scripts`: each name is present and `ci` runs the others. Where `src/` has layers, `check:boundaries` runs depcruise with `.dependency-cruiser.cjs`, and that file exists. |
| `ts-tsconfig` | Strict TypeScript: `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`, `isolatedModules` and `noEmit` are `true`; `moduleResolution` is `bundler`; `include` covers the tests. | The type checker finds the errors before a run does, in the tests too. | `tsconfig.json` `compilerOptions` and `include`, with each `extends` base. |
| `ts-eslint` | ESLint flat config with typed linting (typescript-eslint `projectService`) and an explicit rule list, no preset. `no-explicit-any`, `no-unsafe-argument`, `no-unsafe-assignment`, `no-unsafe-call`, `no-unsafe-member-access`, `no-unsafe-return`, `no-floating-promises` and `no-misused-promises` are `error`. | Only typed lint sees `any` that comes in from an untyped dependency, and a promise that nobody awaits. An explicit list changes only when the project changes it. | The ESLint config: `projectService`, no `configs.*` preset, each rule at `error`. |
| `ts-arch` | The import rules between layers are dependency-cruiser rules in `.dependency-cruiser.cjs`, with `no-circular`, `no-unresolvable` and `tsPreCompilationDeps: true`. Each layer rule has a `comment` that cites the doc section that states it. | A layer rule in the docs holds only where a gate checks it. | `.dependency-cruiser.cjs` rules and options; the doc section each `comment` cites. n-a where `src/` has no layers. |
| `ts-tests` | `bun test` runs the tests. The tests are in the test directory and follow the layers of `src/` (layer tests). A rule about the shape of the code is a lint or dependency-cruiser rule, never a test that reads `src/` as text. | A reader finds the tests of a module at the same path. A text test breaks on a format change and misses what a parser sees. | The test directory tree against `src/`; test files that read `src/` files. |
| `ts-build` | `bun build` builds; `tsc` only checks types. | Two emitters make two different outputs. | The `build` script, and `noEmit` in `tsconfig.json`. n-a without a build. |
| `ts-ci` | CI installs Bun with `jdx/mise-action`, then runs `bun install --frozen-lockfile` and `bun run ci`. | CI runs the gate with the pinned tools, and fails on a lockfile that does not agree with `package.json`. | The workflow that runs `bun run ci` on `pull_request`: it uses `jdx/mise-action` and `bun install --frozen-lockfile`. |
| `ts-audit-deps` | `bun audit` runs in its own workflow, on a schedule and on lockfile changes, apart from the gate. | A new advisory does not block an unrelated merge, and the scheduled run finds advisories while nothing merges. | A workflow with `schedule` that runs `bun audit` and not `bun run ci`; the `ci` script has no `bun audit`. |

## Pitfalls of dependency-cruiser

- A `forbidden` rule sees direct imports only. To ban a module that a layer reaches through other modules, use a `reachable` rule.
- Without `tsPreCompilationDeps: true`, depcruise does not see an `import type` edge, so a type import passes every rule.
- Where depcruise reports `0 modules` cruised, the rules checked nothing, and it still exits 0.
- List `bun` and the `bun:*` modules under `options.builtInModules.add`, or `no-unresolvable` fails on `import ... from "bun"`.
- Without `exportsFields: ["exports"]` in `options.enhancedResolveOptions`, a package that exports only through an `exports` map does not resolve, and `no-unresolvable` fails on it.
- To ban one exported name, not the whole module, use ESLint `no-restricted-imports` with `importNames`. To ban a behaviour (a call, a global, a literal), use ESLint `no-restricted-syntax` or a custom ESLint rule.
