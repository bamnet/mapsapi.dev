import './styles/main.css';

import { AuthError, GoogleAuthClient } from './auth';
import {
  CloudApiError,
  CloudClient,
  type ApiKeyInfo,
  type CloudProject,
  type KeyRestrictionType,
  type ScanProgress,
  type ScanResult,
} from './cloud';
import { clearElement, el } from './dom';
import { getMapsApiLabel } from './maps-apis';

const CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
const authClient = new GoogleAuthClient(CLIENT_ID);

type AppState =
  | { status: 'missing-config' }
  | { status: 'signed-out' }
  | { status: 'signing-in' }
  | { status: 'scanning'; progress: ScanProgress }
  | { status: 'error'; message: string; retryable: boolean }
  | {
      status: 'loaded';
      scan: ScanResult;
      selectedKeyString: string | null;
      keyStringError: string | null;
    };

let currentState: AppState = CLIENT_ID
  ? { status: 'signed-out' }
  : { status: 'missing-config' };
let activeScanController: AbortController | null = null;

function requireElement<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing required element #${id}`);
  }
  return node as T;
}

const mainEl = requireElement<HTMLElement>('app-main');
const authButton = requireElement<HTMLButtonElement>('auth-button');
const consentDialog = requireElement<HTMLDialogElement>('consent-dialog');
const consentContinue = requireElement<HTMLButtonElement>('consent-continue');
const consentCancel = requireElement<HTMLButtonElement>('consent-cancel');
const buildInfoEl = requireElement<HTMLSpanElement>('build-info');

function formatRestrictionLabel(type: KeyRestrictionType): string {
  switch (type) {
    case 'browser':
      return 'HTTP referrers';
    case 'server':
      return 'IP addresses';
    case 'android':
      return 'Android apps';
    case 'ios':
      return 'iOS apps';
    case 'unrestricted':
      return 'Unrestricted';
  }
}

function restrictionBadgeClasses(type: KeyRestrictionType): string {
  if (type === 'unrestricted') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200';
  }
  return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200';
}

function formatProgressText(progress: ScanProgress): string {
  switch (progress.stage) {
    case 'projects':
      return 'Listing active Google Cloud projects…';
    case 'services':
      return `Checking enabled Maps APIs… (${progress.completed}/${progress.total})`;
    case 'keys':
      return `Loading API keys… (${progress.completed}/${progress.total})`;
  }
}

function renderBuildInfo(): void {
  clearElement(buildInfoEl);
  const sha = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'dev';
  if (/^[0-9a-f]{40}$/i.test(sha)) {
    const shortSha = sha.slice(0, 7);
    buildInfoEl.append(
      'Build ',
      el(
        'a',
        {
          href: `https://github.com/bamnet/mapsapi.dev/commit/${sha}`,
          target: '_blank',
          className:
            'font-mono underline-offset-2 hover:text-slate-900 hover:underline dark:hover:text-slate-100',
        },
        shortSha
      )
    );
  } else {
    buildInfoEl.append(`Build ${sha}`);
  }
}

function setState(next: AppState): void {
  currentState = next;
  render();
}

function renderCopyButton(keyString: string): HTMLButtonElement {
  const button = el(
    'button',
    {
      type: 'button',
      className:
        'shrink-0 cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700',
      onClick: () => {
        void copyKeyString(keyString, button);
      },
    },
    'Copy'
  );
  return button;
}

async function copyKeyString(
  value: string,
  button: HTMLButtonElement
): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    button.textContent = 'Copied!';
    window.setTimeout(() => {
      button.textContent = 'Copy';
    }, 2000);
  } catch {
    button.textContent = 'Copy failed';
    window.setTimeout(() => {
      button.textContent = 'Copy';
    }, 2000);
  }
}

function renderMissingConfig(): HTMLElement {
  return el(
    'section',
    {
      className:
        'rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100',
    },
    el('h2', { className: 'text-lg font-semibold' }, 'Configuration required'),
    el(
      'p',
      { className: 'mt-2 text-sm leading-relaxed' },
      'Set ',
      el(
        'code',
        { className: 'font-mono font-semibold' },
        'VITE_GOOGLE_CLIENT_ID'
      ),
      ' in a local ',
      el('code', { className: 'font-mono font-semibold' }, '.env.local'),
      ' file (see ',
      el('code', { className: 'font-mono font-semibold' }, '.env.example'),
      ') with an OAuth 2.0 Web Application Client ID from Google Cloud Console.'
    )
  );
}

function renderSignedOut(): HTMLElement {
  return el(
    'section',
    {
      className:
        'rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900',
    },
    el(
      'h2',
      { className: 'text-2xl font-semibold tracking-tight' },
      'Find your Google Maps API key fast'
    ),
    el(
      'p',
      {
        className:
          'mx-auto mt-3 max-w-xl text-sm leading-relaxed text-slate-600 dark:text-slate-300',
      },
      'Sign in with Google to scan your active Cloud projects for enabled Maps Platform APIs and view their API keys and restrictions. Everything runs directly in your browser — no backend, no storage, read-only access.'
    ),
    el(
      'div',
      { className: 'mt-6 flex flex-wrap justify-center gap-3' },
      el(
        'button',
        {
          type: 'button',
          className:
            'cursor-pointer rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600',
          onClick: () => openConsentDialog(),
        },
        'Sign In with Google'
      ),
      el(
        'a',
        {
          href: 'https://github.com/bamnet/mapsapi.dev',
          target: '_blank',
          className:
            'rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800',
        },
        'Audit the code'
      )
    ),
    el(
      'p',
      { className: 'mt-6 text-xs text-slate-500 dark:text-slate-400' },
      'Uses the ',
      el('code', { className: 'font-mono' }, 'cloud-platform.read-only'),
      ' scope. See ',
      el(
        'a',
        {
          href: '/privacy.html',
          className:
            'underline underline-offset-2 hover:text-slate-900 dark:hover:text-slate-200',
        },
        'Privacy'
      ),
      ' for details.'
    )
  );
}

function renderLoading(message: string): HTMLElement {
  return el(
    'section',
    {
      role: 'status',
      'aria-live': 'polite',
      className:
        'rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900',
    },
    el(
      'p',
      { className: 'text-sm font-medium text-slate-700 dark:text-slate-200' },
      message
    )
  );
}

function renderError(message: string, retryable: boolean): HTMLElement {
  return el(
    'section',
    {
      role: 'alert',
      className:
        'rounded-2xl border border-red-200 bg-red-50 p-6 text-red-950 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-100',
    },
    el('h2', { className: 'text-base font-semibold' }, 'Something went wrong'),
    el('p', { className: 'mt-1.5 text-sm leading-relaxed' }, message),
    retryable
      ? el(
          'div',
          { className: 'mt-4' },
          el(
            'button',
            {
              type: 'button',
              className:
                'cursor-pointer rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600',
              onClick: () => {
                if (authClient.isSignedIn()) {
                  void runScan();
                } else {
                  openConsentDialog();
                }
              },
            },
            'Try again'
          )
        )
      : null
  );
}

function renderRestrictionList(key: ApiKeyInfo): HTMLElement {
  if (key.restrictions.length === 0) {
    return el(
      'p',
      { className: 'text-sm text-amber-800 dark:text-amber-300' },
      'No application restrictions configured — this key can be used from anywhere.'
    );
  }

  return el(
    'ul',
    { className: 'space-y-1' },
    ...key.restrictions.map((entry) =>
      el(
        'li',
        {
          className:
            'break-all rounded-md bg-slate-100 px-2.5 py-1 font-mono text-xs text-slate-800 dark:bg-slate-800 dark:text-slate-200',
        },
        entry
      )
    )
  );
}

function renderScanWarnings(scan: ScanResult): HTMLElement | null {
  if (scan.errors.length === 0) {
    return null;
  }

  return el(
    'details',
    {
      className:
        'mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100',
    },
    el(
      'summary',
      { className: 'cursor-pointer font-medium' },
      `${scan.errors.length} project${scan.errors.length === 1 ? '' : 's'} could not be scanned`
    ),
    el(
      'ul',
      { className: 'mt-2 space-y-1 text-xs' },
      ...scan.errors.map((err) =>
        el('li', undefined, `${err.projectName}: ${err.message}`)
      )
    )
  );
}

function renderLoaded(
  scan: ScanResult,
  selectedKeyString: string | null,
  keyStringError: string | null
): HTMLElement {
  const wrapper = el('div', { className: 'space-y-4' });

  if (scan.projects.length === 0) {
    wrapper.append(
      el(
        'section',
        {
          className:
            'rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900',
        },
        el(
          'h2',
          { className: 'text-lg font-semibold' },
          'No Maps-enabled projects found'
        ),
        el(
          'p',
          { className: 'mt-2 text-sm text-slate-600 dark:text-slate-300' },
          `Scanned ${scan.totalScanned} active project${scan.totalScanned === 1 ? '' : 's'}, and none had Google Maps Platform APIs enabled.`
        ),
        el(
          'a',
          {
            href: 'https://console.cloud.google.com/google/maps-apis/start',
            target: '_blank',
            className:
              'mt-5 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700',
          },
          'Open Google Cloud Console'
        )
      )
    );
    const warnings = renderScanWarnings(scan);
    if (warnings) {
      wrapper.append(warnings);
    }
    return wrapper;
  }

  const project: CloudProject = scan.projects[0]!;
  const consoleCredentialsUrl = `https://console.cloud.google.com/apis/credentials?project=${encodeURIComponent(project.projectId)}`;
  const primaryKey = project.keys[0];

  const card = el(
    'section',
    {
      className:
        'rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8',
    },
    el(
      'div',
      { className: 'flex flex-wrap items-start justify-between gap-3' },
      el(
        'div',
        undefined,
        el(
          'p',
          {
            className:
              'text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400',
          },
          'Project'
        ),
        el('h2', { className: 'mt-0.5 text-xl font-semibold' }, project.name),
        el(
          'p',
          { className: 'font-mono text-xs text-slate-500 dark:text-slate-400' },
          project.projectId
        )
      ),
      el(
        'a',
        {
          href: consoleCredentialsUrl,
          target: '_blank',
          className:
            'rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800',
        },
        'Open in Cloud Console'
      )
    )
  );

  if (!primaryKey) {
    card.append(
      el(
        'div',
        {
          className:
            'mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300',
        },
        'This project has Google Maps Platform APIs enabled, but no API keys were found. Create one in the Google Cloud Console.'
      )
    );
  } else {
    card.append(
      el(
        'div',
        { className: 'mt-6' },
        el(
          'div',
          { className: 'flex flex-wrap items-center justify-between gap-2' },
          el(
            'p',
            {
              className:
                'text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400',
            },
            `API Key — ${primaryKey.displayName}`
          ),
          el(
            'span',
            {
              className: `rounded-full px-2.5 py-0.5 text-xs font-medium ${restrictionBadgeClasses(primaryKey.restrictionType)}`,
            },
            formatRestrictionLabel(primaryKey.restrictionType)
          )
        ),
        el(
          'div',
          {
            className:
              'mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-950',
          },
          el(
            'code',
            {
              id: 'key',
              className:
                'min-w-0 flex-1 break-all font-mono text-sm text-slate-900 dark:text-slate-100',
            },
            keyStringError
              ? keyStringError
              : (selectedKeyString ?? 'Loading key string…')
          ),
          selectedKeyString ? renderCopyButton(selectedKeyString) : null
        )
      ),
      el(
        'div',
        { className: 'mt-5' },
        el(
          'p',
          {
            className:
              'mb-2 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400',
          },
          'Allowed applications / referrers'
        ),
        renderRestrictionList(primaryKey)
      )
    );
  }

  card.append(
    el(
      'div',
      { className: 'mt-5' },
      el(
        'p',
        {
          className:
            'mb-2 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400',
        },
        'Enabled Maps Platform APIs'
      ),
      el(
        'div',
        { className: 'flex flex-wrap gap-1.5' },
        ...project.enabledMapsApis.map((api) =>
          el(
            'span',
            {
              title: api,
              className:
                'rounded-md bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 dark:bg-blue-950/60 dark:text-blue-200',
            },
            getMapsApiLabel(api)
          )
        )
      )
    )
  );

  wrapper.append(card);

  if (scan.projects.length > 1) {
    const otherCount = scan.projects.length - 1;
    wrapper.append(
      el(
        'p',
        { className: 'text-center text-sm text-slate-600 dark:text-slate-400' },
        `Found ${otherCount} other project${otherCount === 1 ? '' : 's'} with Maps APIs enabled. `,
        el(
          'a',
          {
            href: 'https://github.com/bamnet/mapsapi.dev/issues/1',
            target: '_blank',
            className:
              'text-blue-600 underline underline-offset-2 hover:text-blue-700 dark:text-blue-400',
          },
          'Track project switching'
        ),
        '.'
      )
    );
  }

  const warnings = renderScanWarnings(scan);
  if (warnings) {
    wrapper.append(warnings);
  }

  return wrapper;
}

function render(): void {
  const signedInLike =
    currentState.status === 'scanning' ||
    currentState.status === 'loaded' ||
    authClient.isSignedIn();

  authButton.textContent = signedInLike ? 'Sign Out' : 'Sign In';
  authButton.disabled =
    currentState.status === 'missing-config' ||
    currentState.status === 'signing-in';

  clearElement(mainEl);

  switch (currentState.status) {
    case 'missing-config':
      mainEl.append(renderMissingConfig());
      break;
    case 'signed-out':
      mainEl.append(renderSignedOut());
      break;
    case 'signing-in':
      mainEl.append(renderLoading('Waiting for Google sign-in…'));
      break;
    case 'scanning':
      mainEl.append(renderLoading(formatProgressText(currentState.progress)));
      break;
    case 'error':
      mainEl.append(renderError(currentState.message, currentState.retryable));
      break;
    case 'loaded':
      mainEl.append(
        renderLoaded(
          currentState.scan,
          currentState.selectedKeyString,
          currentState.keyStringError
        )
      );
      break;
  }
}

function openConsentDialog(): void {
  if (!CLIENT_ID) {
    return;
  }
  if (!consentDialog.open) {
    consentDialog.showModal();
  }
}

async function handleSignIn(): Promise<void> {
  if (consentDialog.open) {
    consentDialog.close();
  }

  setState({ status: 'signing-in' });

  try {
    await authClient.signIn();
  } catch (error) {
    if (error instanceof AuthError && error.code === 'popup_closed') {
      setState({ status: 'signed-out' });
      return;
    }
    setState({
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
      retryable: true,
    });
    return;
  }

  await runScan();
}

async function handleSignOut(): Promise<void> {
  activeScanController?.abort();
  activeScanController = null;
  await authClient.signOut();
  setState(CLIENT_ID ? { status: 'signed-out' } : { status: 'missing-config' });
}

async function runScan(): Promise<void> {
  const token = authClient.getAccessToken();
  if (!token) {
    setState({ status: 'signed-out' });
    return;
  }

  activeScanController?.abort();
  const controller = new AbortController();
  activeScanController = controller;

  const client = new CloudClient(token, { signal: controller.signal });

  setState({
    status: 'scanning',
    progress: { stage: 'projects', completed: 0, total: 0 },
  });

  try {
    const scan = await client.scanMapsProjects((progress) => {
      if (controller.signal.aborted) {
        return;
      }
      setState({ status: 'scanning', progress });
    });

    if (controller.signal.aborted) {
      return;
    }

    const firstKey = scan.projects[0]?.keys[0];
    setState({
      status: 'loaded',
      scan,
      selectedKeyString: null,
      keyStringError: null,
    });

    if (firstKey) {
      try {
        const keyString = await client.getKeyString(firstKey.name);
        if (controller.signal.aborted) {
          return;
        }
        setState({
          status: 'loaded',
          scan,
          selectedKeyString: keyString || '(empty key string)',
          keyStringError: null,
        });
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        if (error instanceof CloudApiError && error.status === 401) {
          await handleSignOut();
          setState({
            status: 'error',
            message: 'Your Google session expired. Please sign in again.',
            retryable: true,
          });
          return;
        }
        const message =
          error instanceof Error ? error.message : 'Unable to load key string.';
        setState({
          status: 'loaded',
          scan,
          selectedKeyString: null,
          keyStringError: `Could not retrieve key string: ${message}`,
        });
      }
    }
  } catch (error) {
    if (controller.signal.aborted) {
      return;
    }
    if (error instanceof CloudApiError && error.status === 401) {
      await handleSignOut();
      setState({
        status: 'error',
        message: 'Your Google session expired. Please sign in again.',
        retryable: true,
      });
      return;
    }
    setState({
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
      retryable: true,
    });
  } finally {
    if (activeScanController === controller) {
      activeScanController = null;
    }
  }
}

function init(): void {
  renderBuildInfo();

  authButton.addEventListener('click', () => {
    if (
      authClient.isSignedIn() ||
      currentState.status === 'scanning' ||
      currentState.status === 'loaded'
    ) {
      void handleSignOut();
    } else {
      openConsentDialog();
    }
  });

  consentContinue.addEventListener('click', () => {
    void handleSignIn();
  });

  consentCancel.addEventListener('click', () => {
    consentDialog.close();
  });

  // Close the modal when clicking the backdrop outside the dialog box.
  consentDialog.addEventListener('click', (event) => {
    if (event.target === consentDialog) {
      consentDialog.close();
    }
  });

  render();
}

init();
