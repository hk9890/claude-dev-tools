# AGENTS.md — widget-service routing

## Repository purpose

REST API for widget inventory management. Go service backed by PostgreSQL.

## Use-case routing

Every route below is **mandatory, not advisory**. Load the document BEFORE the first action of that kind — loading it afterwards does not count, and no route becomes skippable because the task looks small.

### Coding and file changes

**MUST read [docs/CODING.md](docs/CODING.md) before creating or editing ANY file under `internal/`, `cmd/`, `migrations/`, or `monitoring/`.** It owns the build commands, the package boundaries, the steps that add an endpoint or a migration, and the dashboard upload.

### Writing project docs

**MUST read [docs/DOCUMENTING.md](docs/DOCUMENTING.md) before creating or editing ANY Markdown file under `docs/`, or `AGENTS.md`, `README.md`, or `CONTRIBUTING.md`.** It owns the doc gates, the citation convention, what this service has decided not to document, and the audit findings it declined.

### Changing a decided design

**MUST read the records in [docs/decisions/](docs/decisions/) that bear on the change before editing `internal/store/`, `internal/api/`, `migrations/`, or `api/openapi.yaml`, and call the Skill tool with `instruction-writing:writing-project-docs` before creating or replacing a record.** Each holds a decision in force, and a change against one is the user's call — name the record and ask.

### Research, planning, analysis

**MUST read [docs/OVERVIEW.md](docs/OVERVIEW.md) before your first search for a file or text in this repository.** It is the map — package layout, where each layer lives, and the expressions that locate things fast. Go there first instead of searching blind.

### Testing and verification

**MUST read [docs/TESTING.md](docs/TESTING.md) before writing a test or pushing a change.** It owns the test layers, the integration-test setup, and the gates that must pass before you push.

### Run the service to reproduce a bug or verify a change

**MUST read [docs/RUNNING.md](docs/RUNNING.md) before starting the service locally** or driving it by hand. It owns the launch commands and the steps that reproduce a bug or verify a fix.

### Commit, branch, PR workflow

**MUST read [docs/CHANGE-WORKFLOW.md](docs/CHANGE-WORKFLOW.md) before ANY git operation** — commit, branch, push, or opening a PR. It owns the commit convention, the branch prefixes, the PR steps, and worktree setup.

### Reviewing changes

**MUST read [docs/REVIEWING.md](docs/REVIEWING.md) before reviewing a PR or a diff.** It carries the quality rules a finished change is held to — error wrapping, comments, naming — and the review priorities and out-of-scope conventions the generic review skills cannot know.

### Release

**MUST read [docs/RELEASING.md](docs/RELEASING.md) before cutting a release** or changing what this service ships. It owns the pre-release checklist, the tag that triggers `release.yml`, and the ops-repo deploy step.

### Analyze metrics and logs

**MUST read [docs/MONITORING.md](docs/MONITORING.md) before interpreting metrics or logs** — where each lands and the DQL that reads it.
