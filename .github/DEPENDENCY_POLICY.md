# Dependency update policy

## Grouping

- Dependabot opens weekly updates for npm, Cargo, and GitHub Actions.
- Compatible updates are grouped by ecosystem and purpose where possible.
- Security updates are never delayed to wait for a routine group.

## Review rules

- Review the changelog, release notes, and lockfile diff before merging.
- Run the affected backend, frontend, contract, and security checks.
- Lockfile-only changes still require maintainer review.
- Do not merge a dependency that introduces a known high or critical advisory.

## Security handling

- Pin direct dependencies to the declared semver range and commit lockfiles.
- Prefer the smallest non-breaking upgrade that resolves an advisory.
- Record temporary advisory exceptions with an owner, reason, and expiry date.
- Remove an exception as soon as the dependency can be upgraded safely.
