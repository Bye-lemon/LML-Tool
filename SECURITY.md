# Security Policy

## Supported Versions

Security fixes land on the latest 3.0.x desktop release. Older builds are not patched.

| Version        | Supported          |
| -------------- | ------------------ |
| 3.0.x (latest) | :white_check_mark: |
| < 3.0          | :x:                |

## Reporting a Vulnerability

Please report vulnerabilities privately through GitHub Security Advisories:

1. Open <https://github.com/Bye-lemon/lml-tookits/security/advisories/new>.
2. Describe the affected version, impact, and reproduction steps.
3. Do not open a public issue for an unpatched vulnerability.

Acknowledgement target: 3 working days. Triage and a fix or mitigation target: 14 days for high severity, 30 days for other issues. You will be credited in the advisory unless you ask otherwise.

## Scope

In scope: the desktop application (Rust backend and web frontend), the release pipeline and installer, and dependency handling documented in `docs/dependency-audit.md`.

Out of scope: findings that require an attacker to already control the local Windows account, social engineering, and issues in third-party services the app merely links to.

## Dependency security

Dependabot and CI gate dependency advisories (`npm audit`, `cargo audit`, OSV scan). The remaining known-accepted advisory is the backported lru patch under `src-tauri/vendor/lru`; it is tracked with a review date in `docs/dependency-audit.md`.
