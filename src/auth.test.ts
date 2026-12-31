import { describe, expect, it, vi } from 'vitest';
import {
  AuthError,
  CLOUD_READ_ONLY_SCOPE,
  GoogleAuthClient,
  type GoogleOAuth2Api,
} from './auth';

function createMockOAuth2(
  behavior: (config: google.accounts.oauth2.TokenClientConfig) => void
) {
  const revoke = vi.fn((_token: string, done: () => void) => done());
  const requestAccessToken = vi.fn(() => {
    if (capturedConfig) {
      behavior(capturedConfig);
    }
  });
  let capturedConfig: google.accounts.oauth2.TokenClientConfig | undefined;

  const oauth2: GoogleOAuth2Api = {
    initTokenClient: vi.fn((config) => {
      capturedConfig = config;
      return { requestAccessToken };
    }),
    revoke,
  };

  return {
    oauth2,
    revoke,
    requestAccessToken,
    getCapturedConfig: () => capturedConfig,
  };
}

describe('GoogleAuthClient', () => {
  it('fails with missing_client_id when client ID is empty', async () => {
    const auth = new GoogleAuthClient('   ', {
      loadScript: async () => {},
    });

    await expect(auth.signIn()).rejects.toMatchObject({
      name: 'AuthError',
      code: 'missing_client_id',
    } satisfies Partial<AuthError>);
  });

  it('stores token in memory and applies expiry buffer', async () => {
    let currentTime = 1_000_000;
    const mock = createMockOAuth2((config) => {
      config.callback({
        access_token: 'tok-123',
        expires_in: '120',
        hd: '',
        prompt: '',
        token_type: 'Bearer',
        scope: CLOUD_READ_ONLY_SCOPE,
        state: '',
        error: '',
        error_description: '',
        error_uri: '',
      });
    });

    const auth = new GoogleAuthClient('client-id.apps.googleusercontent.com', {
      loadScript: async () => {},
      getOAuth2: () => mock.oauth2,
      now: () => currentTime,
    });

    expect(auth.isSignedIn()).toBe(false);
    const token = await auth.signIn();
    expect(token).toBe('tok-123');
    expect(auth.isSignedIn()).toBe(true);
    expect(auth.getAccessToken()).toBe('tok-123');
    expect(mock.getCapturedConfig()?.scope).toBe(CLOUD_READ_ONLY_SCOPE);

    // 59s remaining -> within 60s expiry buffer, treated as expired
    currentTime += 61_000;
    expect(auth.isSignedIn()).toBe(false);
    expect(auth.getAccessToken()).toBeNull();
  });

  it('rejects with popup_closed when the user closes the popup', async () => {
    const mock = createMockOAuth2((config) => {
      config.error_callback?.({
        name: 'Error',
        message: 'Popup closed',
        type: 'popup_closed',
      });
    });

    const auth = new GoogleAuthClient('client-id', {
      loadScript: async () => {},
      getOAuth2: () => mock.oauth2,
    });

    await expect(auth.signIn()).rejects.toMatchObject({
      code: 'popup_closed',
    } satisfies Partial<AuthError>);
  });

  it('rejects with access_denied when user declines consent', async () => {
    const mock = createMockOAuth2((config) => {
      config.callback({
        access_token: '',
        expires_in: '0',
        hd: '',
        prompt: '',
        token_type: '',
        scope: '',
        state: '',
        error: 'access_denied',
        error_description: 'The user denied access',
        error_uri: '',
      });
    });

    const auth = new GoogleAuthClient('client-id', {
      loadScript: async () => {},
      getOAuth2: () => mock.oauth2,
    });

    await expect(auth.signIn()).rejects.toMatchObject({
      code: 'access_denied',
    } satisfies Partial<AuthError>);
  });

  it('clears memory and calls revoke on signOut', async () => {
    const mock = createMockOAuth2((config) => {
      config.callback({
        access_token: 'tok-revoke',
        expires_in: '3600',
        hd: '',
        prompt: '',
        token_type: 'Bearer',
        scope: CLOUD_READ_ONLY_SCOPE,
        state: '',
        error: '',
        error_description: '',
        error_uri: '',
      });
    });

    const auth = new GoogleAuthClient('client-id', {
      loadScript: async () => {},
      getOAuth2: () => mock.oauth2,
    });

    await auth.signIn();
    expect(auth.isSignedIn()).toBe(true);

    await auth.signOut();
    expect(auth.isSignedIn()).toBe(false);
    expect(auth.getAccessToken()).toBeNull();
    expect(mock.revoke).toHaveBeenCalledWith(
      'tok-revoke',
      expect.any(Function)
    );
  });
});
