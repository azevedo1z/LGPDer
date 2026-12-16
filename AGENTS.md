# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, Codex, Copilot and others) when working with code in this repository.

## What this is

LGPDer is a browser consent manager for the Brazilian LGPD, published to npm as `lgpder`: ESM only, zero runtime dependencies, TypeScript 6. The package has a headless core (`lgpder`) and six subpaths (`lgpder/storage`, `/scripts`, `/google`, `/evidence`, `/ui`, `/init`).

## Commands

Node `24.14` (`.nvmrc`; `devEngines` rejects anything below 24.12). There is no test runner dependency: tests run with `node --test` directly on the TypeScript sources through type stripping.

```sh
npm ci
npm run check          # everything CI runs: format:check, lint, typecheck, test, test:package, size
npm test               # all suites with coverage; fails under 90% lines, branches or functions
npm run lint           # ESLint strictTypeChecked plus the layer boundary rules
npm run typecheck      # tsconfig.json (src + test), then tsconfig.core.json (core without DOM or Node types)
npm run format         # prettier --write .
npm run build          # tsc -p tsconfig.build.json into dist/
npm run test:package   # build, publint --strict, attw, type checks of dist as a consumer, test/consumer
npm run size           # build + size-limit: core <= 3 kB, all subpaths together <= 15 kB, gzip
```

One file, or one test by name:

```sh
node --test --test-timeout=30000 test/init/acceptance.test.ts
node --test --test-timeout=30000 --test-name-pattern="<regex>" test/ui/banner.test.ts
```

`npm test` only globs `test/{core,tooling,storage,scripts,google,evidence,ui,init}/*.test.ts`. `test/consumer/` runs against the built `dist/` and belongs to `test:package`.

## Architecture

### Core and layers

- `src/*.ts` is the core: `createConsentManager` keeps one decision per purpose, reports the status of each purpose and notifies subscribers. It touches no DOM, storage, network or Node API, and `tsconfig.core.json` (`lib: ["es2022"]`, `types: []`) fails the typecheck if it does. `src/index.ts` holds the public types and JSDoc of the core.
- `src/<layer>/index.ts` is the public entry (barrel) of one subpath, and each maps 1:1 to an entry of `exports` in `package.json` (`src/internal/index.ts` is the exception: see the dependency direction below). Each layer exposes a `connect*` or `mount*` function that takes the manager and wires one concern to it: persistence and cross-tab sync (`storage`), blocking and activation of `data-consent` elements, cookie cleanup and revocation (`scripts`), Consent Mode v2 (`google`), posting each decision to an endpoint of the application (`evidence`), banner and preferences center as web components (`ui`).
- `src/init/index.ts` is the composition root: the only module that may import every barrel. It splits each purpose config among the layers, and if one layer rejects its options it undoes the layers already connected, so a failed `init` leaves nothing on the page.

### Dependency direction (enforced by lint)

`eslint.boundaries.js` encodes the rules, and `test/tooling/boundaries.test.ts` has a fixture that must fail for each restriction. When changing a rule, update both.

- The core imports only its own files, never a layer.
- `storage`, `scripts`, `google` and `evidence` import only the core, through `../index.ts`, and the internal helpers, through `../internal/index.ts`.
- `src/internal/` holds the helpers shared by the layers (reading options as own properties, guarded calls of application code, quoting values in messages). It is not a subpath of the package, imports nothing outside its folder, has no effect on import, and the core never imports it.
- `ui` imports the core, the internal helpers and only types from `../scripts/index.ts`; the scripts functions are injected.
- Outside its own folder, a layer imports only `../index.ts` and `../<layer>/index.ts`, never an internal file.
- Never import `lgpder` or `lgpder/*` by name from `src/` (it would load a second copy of the core). The `paths` aliases in `tsconfig.json` exist for the tests and type checks.
- Dynamic `import()` and `import('...')` types are forbidden, since the rules only see static imports. Relative paths must be normalized (`../` only at the start).
- In `eslint.boundaries.js`, each block repeats the whole pattern list because a later block replaces the options of the rule instead of adding to them.

### Principles that constrain every change

From the README, and they win over convenience:

1. Fail closed: no error, invalid data, storage failure or undetermined state grants consent.
2. Consent is per purpose; there is no category, global or wildcard consent.
3. Only an explicit action of the data subject is a decision. Restoring, cross-tab sync and hydration never count as one.
4. Privacy by default: options off, the clock rounded to the UTC day, no identifier generated.
5. No telemetry and no third-party request.
6. No runtime dependencies.
7. Layers use only the public API of the core. The only other code they share is `src/internal/`, which depends on nothing.
8. A revocation stops the processing on the page (iframes removed, cleanups run, cookies deleted, reload when code cannot be stopped), not only a state.

Related implementation rules: saved data is untrusted and its validation never throws (invalid becomes "no decision"); options are read only as own properties, so a polluted prototype cannot grant consent; no `eval` or `new Function`; texts go into the DOM as text, never as HTML.

### Documentation is tested

`test/tooling/docs.test.ts` ties the docs to the code, so a change in one usually needs the other:

- The quick start in `README.md`, `README.pt-BR.md` and `docs/init.md` must equal the `init({...})` options in `test/init/acceptance.test.ts`.
- The Consent Mode default snippet in the docs must be the text of `consentDefaultSnippet` (`src/google/index.ts`).
- The CSP hashes in the guides and the CHANGELOG must match the snippet and the style sheet of the components. Changing either means updating the hashes.
- Every message the code throws or warns must be documented, and no documented message may be missing from the code. Messages use the format `[lgpder] Message.`.
- Relative links and anchors must resolve, and the set of documents is fixed (the two READMEs, the CHANGELOG, one guide per subject in `docs/`).

A public API or behavior change also updates the guide in `docs/` and the `Unreleased` section of `CHANGELOG.md`.

### Tests

- `test/<layer>/*.test.ts` per subpath; `test/support/` has the shared builders (`setup.ts` for the manager, the fixture purposes and the deterministic clock; `ui.ts`, `page.ts`, `tabs.ts` and others for the layers).
- Importing `test/support/dom.ts` installs a jsdom window as globals for that test file. Files that do not import it run as on the server, which is how the `ssr.test.ts` files work. Event classes stay the Node ones: build DOM events with `testDom.window.StorageEvent` and similar, and call `testDom.reset()` in `afterEach`.
- `*.check.ts` files (`test/types.check.ts`, `test/<layer>/types.check.ts`) are type tests of the public API. They are never run; `npm run typecheck` compiles them, with `Expect<Equal<...>>` and `@ts-expect-error`.
- Calls from untyped JavaScript are simulated through the helpers in `test/support/setup.ts` (`callUntyped`, `createUntyped`, `decideUntyped`), not with `as never` casts spread across tests.
- Accessibility is covered with axe-core plus contrast and target-size checks on the style sheet, all in jsdom; there are no real-browser tests.

### TypeScript constraints

The sources must run under Node type stripping and build with `isolatedDeclarations`, so: relative imports carry the `.ts` extension (`rewriteRelativeImportExtensions` rewrites them on build), type imports use `import type` or inline `type` (`verbatimModuleSyntax`), no enums, namespaces or parameter properties (`erasableSyntaxOnly`), and every exported declaration has an explicit type annotation.

## Conventions

- This repository is written in English: identifiers, comments, JSDoc, error messages, commit messages, CHANGELOG and docs. The exceptions are `README.pt-BR.md` and `docs/lgpd.md`, which are in Portuguese.
- Commits follow Conventional Commits, with the subpath as scope when the change belongs to one (`fix(storage): ...`).
- Prettier: single quotes, `printWidth` 100.
- Releases (maintainers): move `[Unreleased]` to a `## [X.Y.Z] - YYYY-MM-DD` section in `CHANGELOG.md` and commit it, then `npm version <patch|minor|major>` and `git push --follow-tags`. The tag triggers `.github/workflows/release.yml`, which publishes to npm through trusted publishing and creates the GitHub Release from the CHANGELOG section.
