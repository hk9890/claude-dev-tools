# Testing

## Test layers

| Layer | Location | Command |
|-------|----------|---------|
| Unit | `*_test.go` next to source | `make test` |
| Integration | `internal/store/integration_test.go` | `make test-integration` |

## Integration test setup

Integration tests require a running PostgreSQL instance:

```bash
make dev-db
make test-integration
```

Set `DATABASE_URL` to run them against another database.

## Required checks before each push

1. `make test` passes
2. `make lint` passes
3. If `internal/store/` changed: `make test-integration` passes
4. If `docs/` or a root `*.md` changed: `make docs-lint` passes; CI does not run it

## Checks required before a release

Everything above, plus the two a push does not need:

1. `make test-integration` against a clean database — `make dev-db` first, so the migrations run
   from empty exactly as they will on a fresh deploy.
2. `make test-e2e` against a server started as [RUNNING.md](RUNNING.md#launch-locally) says.

Run these from a clean checkout of the commit you are about to tag, not from your working tree.
