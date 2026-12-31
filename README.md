# mapsapi.dev

A 100% client-side tool for finding your Google Maps API keys across Google Cloud projects.

Sign in with Google using the read-only `cloud-platform.read-only` scope, and the browser queries Google Cloud Resource Manager, Service Usage, and API Keys APIs directly — with no backend and zero runtime npm dependencies.

## Local Development

### Prerequisites

- Node.js `>= 22.12.0`
- An OAuth 2.0 Web Application Client ID from [Google Cloud Console](https://console.cloud.google.com/apis/credentials) with `http://localhost:5173` added to **Authorized JavaScript origins**.

### Setup

```sh
npm ci
cp .env.example .env.local
# Edit .env.local and set VITE_GOOGLE_CLIENT_ID
npm run dev
```

### Scripts

| Command                | Description                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run dev`          | Start the Vite dev server                                                                            |
| `npm run build`        | Build production assets into `dist/` (with CSP meta tag, SRI, sourcemaps, and `build-manifest.json`) |
| `npm run preview`      | Preview the production build locally                                                                 |
| `npm run typecheck`    | Run strict TypeScript typechecking (`tsc --noEmit`)                                                  |
| `npm run lint`         | Run ESLint (including rules forbidding `innerHTML`)                                                  |
| `npm run format:check` | Check Prettier formatting                                                                            |
| `npm run test`         | Run Vitest unit tests                                                                                |
| `npm run check`        | Run typecheck, lint, format check, tests, and production build                                       |

## Security Architecture

- **Zero runtime dependencies**: `package.json` has only `devDependencies` — nothing from npm ships unmodified into the app runtime.
- **No `innerHTML`**: All dynamic DOM updates go through [`src/dom.ts`](src/dom.ts) (`createElement`, `textContent`, validated `href` schemes, automatic `rel="noopener noreferrer"`). ESLint enforces this.
- **In-memory OAuth tokens**: Google Identity Services access tokens are kept strictly in memory (never `localStorage`, `sessionStorage`, or cookies) and revoked on sign-out.
- **Strict Content Security Policy**:
  - HTTP headers for Netlify / Cloudflare Pages in [`public/_headers`](public/_headers) (including `frame-ancestors 'none'`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Referrer-Policy`, `X-Content-Type-Options`, and `Permissions-Policy`).
  - Production-only `<meta http-equiv="Content-Security-Policy">` injected into `dist/index.html` and `dist/privacy.html` at build time.
- **Zero-JS privacy page**: `/privacy.html` ships with no JavaScript at all.

## Verifying the Deployed Site

Because web apps execute code delivered by the server at load time (trust-on-first-use), a browser cannot cryptographically guarantee on its own that a hosted page matches GitHub. However, `mapsapi.dev` layers multiple checks so you can audit and verify builds yourself:

1. **Subresource Integrity (SRI)**: Every built `<script>` and `<link rel="stylesheet">` tag in `dist/index.html` and `dist/privacy.html` includes a `sha384-...` `integrity` attribute generated at build time.
2. **Build manifest & commit link**: The footer links directly to the exact GitHub commit and `/build-manifest.json`, which lists the `sha256` digest of every file in `dist/`.
3. **GitHub Artifact Attestations (Sigstore / SLSA)**: Pushes to `main` build `dist/` in GitHub Actions and sign build provenance via `actions/attest-build-provenance`. You can verify downloaded artifacts with:
   ```sh
   gh attestation verify <file> --owner bamnet
   ```
4. **Reproduce the build locally**:
   ```sh
   git clone https://github.com/bamnet/mapsapi.dev.git
   cd mapsapi.dev
   npm ci && VITE_GOOGLE_CLIENT_ID=<client-id> npm run build
   ```
   Then compare the hashes in `dist/build-manifest.json` against `https://mapsapi.dev/build-manifest.json`.
5. **Run locally**: If you prefer not to trust any hosted deployment at all, clone the repo, configure your own OAuth Client ID in `.env.local`, and run `npm run dev`.

## Deployment

Pushes to `main` build `dist/`, sign Sigstore build provenance via `actions/attest-build-provenance`, and deploy that exact attested `dist/` bundle to **Cloudflare Workers Static Assets** (`mapsapi-dev`, configured in [`wrangler.jsonc`](wrangler.jsonc) with no Worker script).

### Required GitHub Actions Configuration

- **Secrets**:
  - `CLOUDFLARE_API_TOKEN` (Account API token with Workers Scripts Edit, Account Settings Read, Zone Workers Routes Edit, User Details/Memberships Read)
  - `CLOUDFLARE_ACCOUNT_ID`
- **Variables**:
  - `VITE_GOOGLE_CLIENT_ID`

### Custom Domain

After the first deploy completes, attach `mapsapi.dev` under **Cloudflare Dashboard → Workers & Pages → `mapsapi-dev` → Settings → Domains & Routes**.

The built `dist/` folder also remains portable static output compatible with Netlify or Cloudflare Pages (including `public/_headers`).
