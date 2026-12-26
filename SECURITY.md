# Security Policy

## Security Principles

Reynr is a local-only desktop application:

- **No AI API calls**: Reynr never asks for API keys and never proxies AI traffic. Your official CLIs run directly on your machine using your existing subscriptions.
- **No credential access**: Reynr does not read, copy, or transmit CLI auth, login, or token files.
- **Minimal network surface**: The only optional outbound request is `GET https://api.github.com/repos/reynrhq/reynr/releases/latest` to check for new releases (can be disabled in Settings). When you press **Update now**, the new version is downloaded from GitHub Releases and installed only if its signature matches the key built into the app.
- **Strict WebView CSP**: Remote scripts and arbitrary network connections are blocked by Tauri's Content Security Policy.

## Reporting a Vulnerability

If you discover a security issue in Reynr, please report it privately through GitHub Security Advisories on [`reynrhq/reynr`](https://github.com/reynrhq/reynr/security/advisories) rather than opening a public issue.

Please include:

1. Steps to reproduce the issue
2. Affected OS (macOS / Windows) and Reynr version
3. Potential impact
