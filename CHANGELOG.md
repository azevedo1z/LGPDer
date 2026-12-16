# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html), as described in the [Project status](README.md#project-status) section of the README.

## [Unreleased]

## [0.1.4] - 2026-12-16

Internal refactoring and updates of the CI actions. No change to the API or to the behavior.

### Changed

- **Internal.** The helpers each layer repeated (reading options only as own properties, guarded calls of application code, quoting values in error messages) now live in one internal module shared by the layers, and `connectScripts` is split into smaller modules. No change to the API or to the behavior.

## [0.1.3] - 2026-11-15

Security and bug fixes of the scripts layer, and a correction of the guides. No change to the API.

### Fixed

- **Scripts (`lgpder/scripts`).** A blocked iframe removed from the document while its placeholder was shown, then inserted again and scanned, stayed with the `hidden` attribute after being loaded. The placeholder of a removed iframe is now removed as on a grant, giving the iframe back the `hidden` written by its author.
- **Documentation.** The guides said that `init` cannot save the record in a `__Host-` cookie. It can: `init({ storage: cookieAdapter({ key: '__Host-lgpder', maxAge }) })`. The recipe and its caveats are in [init.md](docs/init.md#the-cookie-of-the-record).

### Security

- **Scripts (`lgpder/scripts`).** An `<iframe data-consent>` whose `data-src` is a `javascript:` address is no longer loaded, on a grant or by `load()` of its placeholder: the browser would run that address as code of the page. It stays blocked, without a placeholder, with a `debug` warning, and loads once the address is corrected and scanned. Only this scheme and only iframes are refused; every other address, and every address of an image, loads as before. See [scripts.md](docs/scripts.md#blocked-elements).
- **CI.** The actions of the workflows are pinned by commit instead of by tag, and Dependabot proposes their updates every week.

## [0.1.2] - 2026-11-06

New default look of the components. Sites with a strict Content Security Policy must update the hash of the style sheet.

### Changed

- **Components (`lgpder/ui`).** Simpler default look: every button is neutral, so the three of the banner and the two of the placeholder keep the same emphasis, and only "Salvar" is filled, through the new part `primary`; the purposes of the banner are one line of text, still announced as a list (`role="list"`, which Safari drops from a list without markers); the badge of `individualGrant` is text in the primary color; the placeholder is flat, without shadow; softer shadow and wider spacing. The banner is at most 720 px wide, 16 px from the edges. Shorter built-in descriptions of the banner and the preferences center. The CSP hash of the style sheet is now `'sha256-mvpoZq4WdXgcqMPCdPI6MD+hbhM2LBUpVtszzwf1nNU='` (see [ui.md](docs/ui.md#content-security-policy)).

## [0.1.1] - 2026-11-05

Documentation only: no change to the code or to the API.

### Changed

- **Documentation.** New logo in the READMEs.

### Fixed

- **Documentation.** Corrected statements that went beyond the code: the accessibility checks (the contrast and the target sizes are checked on the style sheet, not by axe-core), the reload on revocation (also for `onGranted` code without a cleanup), the time stored in the record (rounded to the day only by default), the cleanup of `Partitioned` cookies (a limit of the library, not of the page), the cookie pattern syntax and the scope of the `debug` warning about Google tags. Added a note that LGPDer is not affiliated with Google, and stated in `docs/lgpd.md` that it is not legal advice.

## [0.1.0] - 2026-11-05

Initial release: a consent manager for the Brazilian LGPD, published as one ESM package with optional subpaths. See the [README](README.md) for the quick start and the guides in `docs/` for the full reference.

### Added

- **Core (`lgpder`).** `createConsentManager` with consent per purpose (`'pending'`, `'granted'`, `'denied'`), atomic `decide`, `grantAll` and `denyAll`, `individualGrant`, optional version per purpose with `outdated`, expiry after `maxAge` (default: 365 days), a clock rounded to the start of the UTC day by default, a serializable record read as untrusted data, synchronous notifications and a server snapshot compatible with `useSyncExternalStore`. See [api.md](docs/api.md).
- **Storage (`lgpder/storage`).** `connectStorage` with `localStorage` (default), a first-party cookie or a custom adapter; each write is confirmed by reading it back, a stale page never rewrites a grant revoked in another tab, and tabs sync through the `storage` event or a `BroadcastChannel`. See [storage.md](docs/storage.md).
- **Scripts (`lgpder/scripts`).** `connectScripts` blocks `<script type="text/plain" data-consent>`, `<iframe data-consent>` and `<img data-consent>` until every listed purpose is granted, with `scan()` for elements inserted later and `onGranted` for application code. A revocation blocks iframes and images again, runs the cleanups, deletes the cookies of the purpose on the host and every parent domain (built-in lists for `google-analytics` and `google-ads`, plus own patterns) and reloads the page when code was left running and the revocation is saved, or calls `onRevoke` in `'manual'` mode. See [scripts.md](docs/scripts.md).
- **Google Consent Mode v2 (`lgpder/google`).** `connectGoogle` maps purposes to Consent Mode types, directly or through the built-in integrations; a type is granted only when every purpose that controls it is granted. `consentDefaultSnippet` exports the default for the `<head>`. See [google.md](docs/google.md).
- **Evidence (`lgpder/evidence`).** `connectEvidence` calls `onDecision` on each decision of the data subject and, with `endpoint`, sends the record to the backend of the application with `sendBeacon` or `fetch`, without any identifier. See [evidence.md](docs/evidence.md).
- **Components (`lgpder/ui`).** `mountUi` mounts a banner, a preferences center and a floating button as Web Components with Shadow DOM, themed through CSS custom properties and `::part`, with texts in Brazilian Portuguese that can all be replaced; `createPlaceholder` renders the placeholder of blocked iframes. WCAG 2.2 AA, checked with axe-core in the tests. See [ui.md](docs/ui.md).
- **Single entry point (`lgpder/init`).** `init` configures and connects every layer from one options object, in an order that saves each decision before the other layers react to it, and undoes everything if a layer refuses its options. See [init.md](docs/init.md).
- **Documentation.** README in English and Brazilian Portuguese, one guide per subpath, recipes for SSR, Next.js and React, and the guide [O LGPDer e a LGPD](docs/lgpd.md), in Portuguese.

### Security

- Strict Content Security Policies are supported. The CSP hash of `consentDefaultSnippet` is `'sha256-bwiEGrWus2Rs6F3b0yuALxS0J1DFbgWl4lLMtYRMl7E='`, and the hash of the style sheet of the components is `'sha256-4ydU48/z3O6bG7Uy7CrY8iBC4yxZjQd3PBxuXb7XpV4='`. Both change only in a release that says so in this file.

[Unreleased]: https://github.com/azevedo1z/LGPDer/compare/v0.1.4...HEAD
[0.1.4]: https://github.com/azevedo1z/LGPDer/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/azevedo1z/LGPDer/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/azevedo1z/LGPDer/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/azevedo1z/LGPDer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/azevedo1z/LGPDer/releases/tag/v0.1.0
