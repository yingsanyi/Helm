# Repository Guidelines

## Project Structure & Module Organization

- `src/` contains the plugin’s JavaScript modules. Keep feature logic in the existing module that owns it, such as `local-crypto.js`, `privacy-boundary.js`, or `secure-workspace.js`.
- `vendor/` contains the bundled Helm notes and board cores. `build/` contains esbuild, validation, installation, release-scan scripts, and CSS fragments.
- `tests/` contains Node’s built-in test files. `dist/` is generated output. The root `main.js`, `styles.css`, `manifest.json`, and `versions.json` mirror release assets from `dist/`.
- `images/` holds documentation or UI assets. `实际Vault路径/` is a local Obsidian fixture and should not receive secrets.

## Build, Test, and Development Commands

Use Node.js 18 or newer.

```bash
npm install                 # install dependencies
npm test                    # run all node:test suites
npm run build               # bundle src, assemble CSS, update dist and root assets
npm run check               # validate versions, generated files, fingerprints, and release safety
npm run verify              # load vendor modules and dist/main.js with an Obsidian stub
OBSIDIAN_PLUGIN_DIR=... npm run install:obsidian  # copy assets into a local vault
```

Run `npm run build` after source, vendor, or CSS changes. Run `npm run check` before proposing a release.

## Coding Style & Naming Conventions

Use the existing JavaScript style: two-space indentation, semicolons, double-quoted strings, and small CommonJS modules. Name source files in lowercase kebab case, and name tests after the feature with `<feature>.test.js`. Preserve existing CSS section ordering and variable names. No repository formatter or linter is configured, so match nearby code and avoid unrelated reformatting.

## Testing Guidelines

Tests use `node:test` and `node:assert/strict`; there is no configured coverage threshold. Add focused regression tests for encryption, privacy filtering, file guards, previews, and view behavior. Keep tests deterministic and run `npm test` before submitting changes. Changes to generated assets should also pass `npm run verify` and `npm run check`.

## Commit and Pull Request Guidelines

This checkout has no Git history, so commit conventions cannot be verified. Use a short imperative subject, optionally scoped, such as `fix: reject invalid workspace envelopes`. Pull requests should explain user-visible behavior, list validation commands, link an issue when applicable, and include screenshots for UI changes. Call out regenerated release assets and any privacy or security impact.

## Security and Configuration

Never commit API keys, vault contents, personal paths, or real encrypted fixtures. Keep AI-boundary and encryption changes fail-closed, and test that private content is excluded. Treat `main.js` and `styles.css` as build products rather than hand-editing them.
