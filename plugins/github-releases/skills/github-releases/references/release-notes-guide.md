# Release Notes Guide

## Structure

### Highlights (required)

The changes a user of the project should know first, one line each. A small release can have one. For example:

```markdown
## Highlights

- Fixed login timeout on slow connections
- 2x faster query performance
- Complete API documentation
- Config errors name the key that is wrong
- Breaking: dropped Node 16 support
```

### What's Changed (required)

```markdown
## What's Changed

### Added
- New `/api/users` endpoint (#123)

### Changed
- Improved caching strategy for 2x throughput

### Fixed
- Login timeout for slow connections (#456)

### Removed
- Deprecated `/api/v1/legacy` endpoint
```

### Breaking Changes (if applicable)

```markdown
## Breaking Changes

- Config key `oldName` renamed to `newName`
- Minimum Node version is now 18

## Migration

1. Rename `oldName` to `newName` in config
2. Update Node to 18 or later
```

## Tips

- Be specific: "Fixed login timeout after 30s" not "Fixed bug"
- Link issues: "Fixed crash (#123)"
- Show impact: "2x faster" not "performance improvement"
- Group related changes under one bullet
