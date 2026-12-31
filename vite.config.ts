import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const rootDir = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(rootDir, 'dist');

const INDEX_META_CSP = [
  "default-src 'none'",
  "script-src 'self' https://accounts.google.com/gsi/client",
  "style-src 'self' https://accounts.google.com/gsi/style",
  "img-src 'self' data:",
  "connect-src 'self' https://accounts.google.com/gsi/ https://oauth2.googleapis.com https://cloudresourcemanager.googleapis.com https://serviceusage.googleapis.com https://apikeys.googleapis.com",
  'frame-src https://accounts.google.com/gsi/',
  "font-src 'self'",
  "base-uri 'self'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

const PRIVACY_META_CSP = [
  "default-src 'none'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "base-uri 'self'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

function resolveCommitSha(): string {
  if (process.env.GITHUB_SHA) {
    return process.env.GITHUB_SHA.trim();
  }
  try {
    return execSync('git rev-parse HEAD', {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

function injectProductionCsp(): Plugin {
  return {
    name: 'mapsapi-inject-production-csp',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      const isPrivacy = ctx.filename.endsWith('privacy.html');
      const policy = isPrivacy ? PRIVACY_META_CSP : INDEX_META_CSP;
      const metaTag = `    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n`;
      return html.replace(/<head([^>]*)>\n?/, `<head$1>\n${metaTag}`);
    },
  };
}

function computeDigest(
  filePath: string,
  algorithm: 'sha384' | 'sha256',
  encoding: 'base64' | 'hex'
): string {
  const contents = readFileSync(filePath);
  const hash = createHash(algorithm).update(contents).digest(encoding);
  return `${algorithm}-${hash}`;
}

function collectFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = resolve(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      files.push(...collectFiles(fullPath));
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

function addIntegrityToTag(tag: string, assetPath: string): string {
  const fullPath = resolve(outDir, assetPath.replace(/^\//, ''));
  const integrity = computeDigest(fullPath, 'sha384', 'base64');
  let updated = tag;
  if (!/\bintegrity\s*=/.test(updated)) {
    updated = updated.replace(/(\/?)>$/, ` integrity="${integrity}"$1>`);
  }
  if (!/\bcrossorigin\b/.test(updated)) {
    updated = updated.replace(/(\/?)>$/, ' crossorigin="anonymous"$1>');
  }
  return updated;
}

function sriAndBuildManifest(commitSha: string): Plugin {
  return {
    name: 'mapsapi-sri-and-build-manifest',
    apply: 'build',
    closeBundle() {
      const htmlFiles = ['index.html', 'privacy.html'];
      for (const htmlFile of htmlFiles) {
        const htmlPath = resolve(outDir, htmlFile);
        let html = readFileSync(htmlPath, 'utf8');

        html = html.replace(
          /<script\b[^>]*\bsrc="(\/assets\/[^"]+)"[^>]*>/g,
          (match, src: string) => addIntegrityToTag(match, src)
        );
        html = html.replace(
          /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\/assets\/[^"]+)"[^>]*>/g,
          (match, href: string) => addIntegrityToTag(match, href)
        );
        html = html.replace(
          /<link\b[^>]*\bhref="(\/assets\/[^"]+)"[^>]*\brel="stylesheet"[^>]*>/g,
          (match, href: string) => addIntegrityToTag(match, href)
        );

        writeFileSync(htmlPath, html, 'utf8');
      }

      const manifestFiles: Record<string, string> = {};
      const sortedPaths = collectFiles(outDir)
        .map((fullPath) => ({
          fullPath,
          relPath: relative(outDir, fullPath).replace(/\\/g, '/'),
        }))
        .filter(
          ({ relPath }) =>
            relPath !== 'build-manifest.json' && relPath !== '_headers'
        )
        .sort((a, b) => a.relPath.localeCompare(b.relPath));

      for (const { fullPath, relPath } of sortedPaths) {
        manifestFiles[relPath] = computeDigest(fullPath, 'sha256', 'hex');
      }

      const manifest = {
        repository: 'bamnet/mapsapi.dev',
        commit: commitSha,
        files: manifestFiles,
      };
      writeFileSync(
        resolve(outDir, 'build-manifest.json'),
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf8'
      );
    },
  };
}

function privacyCleanUrl(): Plugin {
  return {
    name: 'mapsapi-privacy-clean-url',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/privacy' || req.url === '/privacy/') {
          req.url = '/privacy.html';
        }
        next();
      });
    },
  };
}

const commitSha = resolveCommitSha();

export default defineConfig({
  plugins: [
    tailwindcss(),
    privacyCleanUrl(),
    injectProductionCsp(),
    sriAndBuildManifest(commitSha),
  ],
  define: {
    __BUILD_COMMIT__: JSON.stringify(commitSha),
  },
  build: {
    sourcemap: true,
    rollupOptions: {
      input: {
        main: resolve(rootDir, 'index.html'),
        privacy: resolve(rootDir, 'privacy.html'),
      },
    },
  },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.ts'],
  },
});
