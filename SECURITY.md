# Security Policy

## Reporting a Vulnerability Privately

Sign in to GitHub and use the [private vulnerability reporting form](https://github.com/jeddygong/family-finance/security/advisories/new), or navigate to **Security → Advisories → Report a vulnerability** in this repository. Please keep vulnerability details out of public issues, pull requests, and discussions.

If the reporting form is unavailable, check the [security advisories page](https://github.com/jeddygong/family-finance/security/advisories) to confirm access. If it still cannot be reached, you may open a public issue stating only that the private reporting channel is unavailable and wait for the maintainer to follow up privately.

## What to Include

Please reproduce the issue using synthetic data on an isolated instance you own and include:

- Affected version, container image tag, or commit SHA, along with your deployment method and runtime environment.
- Trigger conditions, minimal reproduction steps, expected behavior, and observed behavior.
- Potential impact, affected data, user roles, and permission boundaries. Redacted error logs or suggested fixes are welcome.

## Safety Guidelines

- Never attach real financial records, databases, backups, cookies, tokens, passwords, invitation links, or password reset links.
- If any credentials have been exposed, revoke or rotate them immediately.
- Do not test against instances owned by other people.

## Supported Versions & Coordination

Whenever possible, verify the issue against the [latest stable release](https://github.com/jeddygong/family-finance/releases/latest). If the issue affects an older version, please specify which version you tested. The maintainer will coordinate reproduction, fixes, and disclosure timelines with you through the private advisory before public disclosure.
