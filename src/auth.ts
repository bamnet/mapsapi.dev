export const CLOUD_READ_ONLY_SCOPE =
  'https://www.googleapis.com/auth/cloud-platform.read-only';

export const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

const TOKEN_EXPIRY_BUFFER_MS = 60_000;
const REVOKE_TIMEOUT_MS = 5_000;

export type AuthErrorCode =
  | 'missing_client_id'
  | 'script_load_failed'
  | 'popup_closed'
  | 'popup_failed_to_open'
  | 'access_denied'
  | 'oauth_error';

export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

export interface GoogleOAuth2Api {
  initTokenClient(
    config: google.accounts.oauth2.TokenClientConfig
  ): google.accounts.oauth2.TokenClient;
  revoke(accessToken: string, done: () => void): void;
}

export interface GoogleAuthClientOptions {
  loadScript?: () => Promise<void>;
  getOAuth2?: () => GoogleOAuth2Api | undefined;
  now?: () => number;
}

let gisLoadPromise: Promise<void> | null = null;

function defaultGetOAuth2(): GoogleOAuth2Api | undefined {
  return window.google?.accounts?.oauth2;
}

/**
 * Loads the Google Identity Services script exactly once.
 */
export function loadGisScript(): Promise<void> {
  if (defaultGetOAuth2()) {
    return Promise.resolve();
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`
    );
    const script = existing ?? document.createElement('script');

    const handleLoad = () => {
      cleanup();
      resolve();
    };
    const handleError = () => {
      cleanup();
      gisLoadPromise = null;
      reject(
        new AuthError(
          'script_load_failed',
          'Failed to load Google Identity Services. Please check your network connection or content blockers.'
        )
      );
    };
    const cleanup = () => {
      script.removeEventListener('load', handleLoad);
      script.removeEventListener('error', handleError);
    };

    script.addEventListener('load', handleLoad);
    script.addEventListener('error', handleError);

    if (!existing) {
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });

  return gisLoadPromise;
}

/**
 * Manages Google Identity Services OAuth 2.0 access tokens strictly in memory.
 * Tokens are never persisted to localStorage, sessionStorage, or cookies.
 */
export class GoogleAuthClient {
  private readonly clientId: string;
  private readonly loadScript: () => Promise<void>;
  private readonly getOAuth2: () => GoogleOAuth2Api | undefined;
  private readonly now: () => number;

  private accessToken: string | null = null;
  private expiresAt = 0;

  constructor(clientId: string, options: GoogleAuthClientOptions = {}) {
    this.clientId = clientId.trim();
    this.loadScript = options.loadScript ?? loadGisScript;
    this.getOAuth2 = options.getOAuth2 ?? defaultGetOAuth2;
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Returns true if a non-expired access token is currently held in memory.
   */
  isSignedIn(): boolean {
    return (
      this.accessToken !== null &&
      this.now() < this.expiresAt - TOKEN_EXPIRY_BUFFER_MS
    );
  }

  /**
   * Returns the current in-memory access token if valid, or null otherwise.
   */
  getAccessToken(): string | null {
    return this.isSignedIn() ? this.accessToken : null;
  }

  /**
   * Prompts the user to authorize read-only Google Cloud access via GIS.
   */
  async signIn(
    options: { prompt?: '' | 'consent' | 'select_account' } = {}
  ): Promise<string> {
    if (!this.clientId) {
      throw new AuthError(
        'missing_client_id',
        'Google OAuth Client ID is not configured (VITE_GOOGLE_CLIENT_ID).'
      );
    }

    await this.loadScript();
    const oauth2 = this.getOAuth2();
    if (!oauth2) {
      throw new AuthError(
        'script_load_failed',
        'Google Identity Services loaded without OAuth2 support.'
      );
    }

    return new Promise<string>((resolve, reject) => {
      const tokenClient = oauth2.initTokenClient({
        client_id: this.clientId,
        scope: CLOUD_READ_ONLY_SCOPE,
        callback: (response) => {
          if (response.error) {
            const code: AuthErrorCode =
              response.error === 'access_denied'
                ? 'access_denied'
                : 'oauth_error';
            const message =
              response.error === 'access_denied'
                ? 'Access was denied. Please grant read-only Google Cloud permission to continue.'
                : response.error_description ||
                  `Authorization failed (${response.error}).`;
            reject(new AuthError(code, message));
            return;
          }

          if (!response.access_token) {
            reject(
              new AuthError(
                'oauth_error',
                'Google did not return an access token.'
              )
            );
            return;
          }

          const expiresInSec = Number(response.expires_in);
          const ttlMs =
            Number.isFinite(expiresInSec) && expiresInSec > 0
              ? expiresInSec * 1000
              : 3_600_000;

          this.accessToken = response.access_token;
          this.expiresAt = this.now() + ttlMs;
          resolve(response.access_token);
        },
        error_callback: (error) => {
          if (error.type === 'popup_closed') {
            reject(
              new AuthError(
                'popup_closed',
                'Sign-in popup was closed before completing authorization.'
              )
            );
            return;
          }
          if (error.type === 'popup_failed_to_open') {
            reject(
              new AuthError(
                'popup_failed_to_open',
                'Could not open the sign-in popup. Please allow popups for this site and try again.'
              )
            );
            return;
          }
          reject(
            new AuthError(
              'oauth_error',
              error.message || 'Authorization popup failed.'
            )
          );
        },
      });

      tokenClient.requestAccessToken({ prompt: options.prompt ?? '' });
    });
  }

  /**
   * Immediately clears the in-memory token and attempts to revoke it with Google.
   */
  async signOut(): Promise<void> {
    const token = this.accessToken;
    this.accessToken = null;
    this.expiresAt = 0;

    if (!token) {
      return;
    }

    const oauth2 = this.getOAuth2();
    if (!oauth2) {
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      };

      const timer = setTimeout(finish, REVOKE_TIMEOUT_MS);
      try {
        oauth2.revoke(token, finish);
      } catch {
        finish();
      }
    });
  }
}
