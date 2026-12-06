# The ts-dev standard

The tooling rules for a Bun + TypeScript project. `ts-standard` holds an edit to them, `ts-audit` checks a project against them, `ts-setup` brings a project to them, and `ts-arch-rules` writes the import rules of the `ts-arch` row.

## How to read the table

- **Severity** — `must`: the gate is not sound without it. `should`: the default; a project departs from it only with a reason written in its own docs. `may`: an option that catches more at a cost; the project takes it where the cost fits.
- **Check** — `script`: `libexec/ts-audit.py` checks it. `judgment`: an agent checks it by reading the project. A `script` row with a judgment part names that part in its rule text.
- **Area** — the `ts-setup` area that writes the fix. `—`: no template; the project adds it by hand.
- A project with no `bun.lock` or `bun.lockb` is not a Bun project: the rules that name Bun do not apply to it, and the script reports them `n-a`.

## Rules

| id | severity | check | area | rule | reason |
|---|---|---|---|---|---|
| `ts-bun-pin` | must | script | tools | `.mise.toml` `[tools]` pins `bun` to an exact version (`1.4.5`, not `latest`, not `1.4`). The mise config is `.mise.toml`, `mise.toml`, `.config/mise.toml`, `.config/mise/config.toml`, `mise/config.toml` or `.mise/config.toml`. | One pin gives the same Bun on every machine and in CI. |
| `ts-bun-engines` | should | script | tools | `package.json` sets `engines.bun`. | It states the oldest Bun the package supports. It is a floor, not the pin. |
| `ts-package` | should | script | tools | `package.json` has `"type": "module"`. The lockfile is the text `bun.lock`. | ESM is the one module system. A text lockfile shows its changes in a diff. |
| `ts-scripts` | must | script | tools | `package.json` scripts: `check:types` runs `tsc --noEmit`; `lint`; `check:boundaries` runs depcruise where `.dependency-cruiser.cjs` exists; `check` runs `check:types`, `lint` and `check:boundaries` (where it exists); `ci` runs `check`, `build` (where a `build` script exists) and `bun test`. A script runs another with `bun run <name>` (flags such as `--silent` before the name allowed) or `bun <name>`. | `bun run ci` is the one gate. A local run and CI run the same command and cannot drift. |
| `ts-tsconfig` | must | script | lint | `tsconfig.json` `compilerOptions` sets to `true`: `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`, `isolatedModules`, `noEmit`; `moduleResolution` is `bundler`; `include` covers `test/`. An option or `include` may come from an `extends` base: `include` is the file's own, else that of the last base that sets it. | Bun runs the source and bundles it. `tsc` only checks types, the tests included. |
| `ts-tsconfig-extra` | may | script | lint | `exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature` are `true`. | They catch more, but they cost edits in code that uses many optional fields. |
| `ts-eslint` | must | script | lint | `eslint.config.{js,mjs,ts}` uses `typescript-eslint` with `projectService` (`true` or an options object), and sets to `error`: `@typescript-eslint/no-explicit-any`, `no-unsafe-assignment`, `no-unsafe-call`, `no-unsafe-member-access`, `no-unsafe-return`, `no-unsafe-argument`, `no-misused-promises`. The config is an explicit rule list, not a preset. | `any` that enters from an untyped dependency is visible only to typed lint. An explicit list changes only when the project changes it. |
| `ts-eslint-floating-promises` | should | script | lint | `@typescript-eslint/no-floating-promises` is `error`. | A promise that nobody awaits loses its error. |
| `ts-arch` | must where `src/` has 2 or more subdirectories with source, else n-a | script | lint | `.dependency-cruiser.cjs` has the rules `no-circular` and `no-unresolvable` and `tsPreCompilationDeps: true`; a `check:boundaries` script runs depcruise. Judgment part: each layer rule has a `comment` that cites the section of `docs/CODING.md` (or the architecture doc) that states it, and that doc names dependency-cruiser and each rule. | The layer rules in the docs hold only where a gate checks them. |
| `ts-barrels` | should | judgment | lint | Each layer directory under `src/` has an `index.ts`, and a through-barrel rule in `.dependency-cruiser.cjs` makes an import from another layer go through it. | A layer has one public surface. Its internal files can change without a change in other layers. |
| `ts-test-runner` | must | script | tests | `bunfig.toml` `[test]` sets `root` and `preload`, and each preload file exists. | `root` keeps `bun test` out of `node_modules` and fixtures. The preload makes the test environment the same on every machine. |
| `ts-test-layers` | should | judgment | tests | `test/` has the layers of `src/`, plus `fakes/`, `helpers/`, `fixtures/` and `integration/`. Each layer has tests. No test reads a file of `src/` as text to check the shape of the code: that is a lint rule. | A reader finds the tests of a module at the same path. |
| `ts-fakes-only` | may | judgment | tests | Test doubles are only in `test/fakes/`, and they replace only what the project does not own (network, clock, process edge). | A fake for each layer hides the seams between layers from the suite. |
| `ts-knip` | may | script | — | `knip.json` exists and the `ci` script runs knip. | It finds exports, files and dependencies that nothing uses. |
| `ts-build` | should | script | tools | The `build` script uses `bun build` (or `Bun.build` in a script it runs); `tsconfig.json` has `noEmit`. n-a without a `build` script. | Bun bundles, `tsc` checks. Two emitters make two outputs. |
| `ts-ci` | should | script | ci | A workflow on `pull_request` uses `jdx/mise-action`, runs `bun install --frozen-lockfile` and `bun run ci`. | CI runs the gate with the pinned tools, and fails on a lockfile that does not agree with `package.json`. |
| `ts-audit-deps` | must | script | ci | A separate workflow runs `bun audit` on `schedule` (and on `workflow_dispatch`, and on pull requests that change `package.json` or `bun.lock`). That workflow does not run `bun run ci`, and its `pull_request` trigger has a `paths` filter that names only the dependency files and workflows. The `ci` script does not run `bun audit`. | A new advisory must not make an unrelated pull request fail, and a weekly run finds advisories while nothing merges. |
| `ts-release-workflow` | should | script | release | The release workflow triggers on `workflow_dispatch`, refuses a ref that is not a tag (compares `GITHUB_REF_TYPE` or `github.ref_type` with `tag`), and runs `bun run ci` in a gate job with read-only permissions, and the publish job has `needs:` on that gate job. n-a without a release workflow. | A tag can point to a commit that no pull request checked. The gate runs code from the repository, so it gets no write token. |
| `ts-dependabot` | should | script | ci | `.github/dependabot.yml` has a `bun` `package-ecosystem` entry. | The dependencies stay current. Note: the `bun` ecosystem gives version updates only, no security updates; `ts-audit-deps` covers that. |
| `ts-gitignore` | should | script | tools | `.gitignore` covers `node_modules/` and `dist/`. | Installed and built files stay out of the repository. |

## Pitfalls

### Import rules (dependency-cruiser)

- A `forbidden` rule sees direct imports only. To forbid a module that a layer reaches through other modules, use a `reachable` rule.
- To forbid one exported name, not the whole module, use ESLint `no-restricted-imports` with `importNames`. To forbid a behaviour (a call, a global, a literal), use ESLint `no-restricted-syntax` or a custom ESLint rule.
- Without `tsPreCompilationDeps: true`, depcruise does not see an `import type` edge, so a layer can break a rule through a type import.
- `no-unresolvable` is the safety net: an import that depcruise cannot resolve passes every other rule.
- Where depcruise reports `0 modules` cruised, the rules check nothing, and it still exits 0. See the TypeScript pitfall below.
- A `$1` in `to.pathNot` is the first group that `from.path` captured. Use it for "same layer is allowed" (`pathNot: "^src/$1/"`).

### ESLint

- `no-restricted-syntax` and `no-restricted-imports` do not merge across flat-config blocks: the last block that matches a file wins. A block that changes the rule for some files repeats every selector it keeps.

### TypeScript

- typescript-eslint and dependency-cruiser use the compiler API of TypeScript 6. TypeScript 7 (the native port) does not publish it: ESLint stops with "typescript-eslint does not support TS 7.0", and depcruise cruises 0 modules and exits 0. Keep `typescript` at 6, and make Dependabot ignore its major updates, until typescript-eslint supports 7.

### Bun

- `bun audit` reads `bun.lock` only. It needs no `bun install`.
- The Dependabot `bun` updater fails on a `bun.lock` whose `lockfileVersion` it does not know, and only its own run in the Actions tab shows it.
- `bun test` shares one process across test files. A test that replaces a global (`fetch`, `WebSocket`) and does not restore it changes every later file.
