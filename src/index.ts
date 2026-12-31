import './styles/main.css';

import { AuthError, GoogleAuthClient } from './auth';
import {
  CloudApiError,
  CloudClient,
  type ApiKeyInfo,
  type CloudProject,
  type ScanProgress,
  type ScanResult,
} from './cloud';
import { clearElement, el } from './dom';
import { createProjectControl } from './project-select';

const PLACEHOLDER_KEY = 'AIzaSyExampleKey00000000000000000000000';
const PLACEHOLDER_SITE = 'http://localhost:8080/*';
const PLACEHOLDER_PROJECT = 'Unknown';

const UNDERLINE_CLASS =
  'underline decoration-gray-200 decoration-2 dark:decoration-gray-700';

const CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
const authClient = new GoogleAuthClient(CLIENT_ID);

type AppState =
  | { status: 'missing-config' }
  | { status: 'signed-out' }
  | { status: 'signing-in' }
  | { status: 'scanning'; progress: ScanProgress }
  | { status: 'error'; message: string }
  | {
      status: 'loaded';
      scan: ScanResult;
      selectedProjectNumber: string;
      selectedKeyString: string | null;
      keyStringError: string | null;
    };

let currentState: AppState = CLIENT_ID
  ? { status: 'signed-out' }
  : { status: 'missing-config' };
let activeScanController: AbortController | null = null;
let activeKeyController: AbortController | null = null;
const keyStringCache = new Map<string, string>();

function requireElement<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing required element #${id}`);
  }
  return node as T;
}

const mainEl = requireElement<HTMLElement>('app-main');
const statusBannerEl = requireElement<HTMLDivElement>('status-banner');
const authButton = requireElement<HTMLButtonElement>('auth-button');
const consentDialog = requireElement<HTMLDialogElement>('consent-dialog');
const consentContinue = requireElement<HTMLButtonElement>('consent-continue');
const consentCancel = requireElement<HTMLButtonElement>('consent-cancel');
const buildInfoEl = requireElement<HTMLSpanElement>('build-info');

function formatProgressText(progress: ScanProgress): string {
  switch (progress.stage) {
    case 'projects':
      return 'Listing active projects…';
    case 'services':
      return `Checking Maps APIs… (${progress.completed}/${progress.total})`;
    case 'keys':
      return `Loading API keys… (${progress.completed}/${progress.total})`;
  }
}

function renderBuildInfo(): void {
  clearElement(buildInfoEl);
  const sha = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'dev';
  if (/^[0-9a-f]{40}$/i.test(sha)) {
    buildInfoEl.append(
      el(
        'a',
        {
          href: `https://github.com/bamnet/mapsapi.dev/commit/${sha}`,
          target: '_blank',
          className: 'font-mono hover:underline',
        },
        sha.slice(0, 7)
      )
    );
  } else {
    buildInfoEl.append(sha);
  }
  buildInfoEl.append(
    ' · ',
    el(
      'a',
      { href: '/build-manifest.json', className: 'hover:underline' },
      'manifest'
    )
  );
}

function setState(next: AppState): void {
  currentState = next;
  render();
}

function renderKeyBox(
  keyText: string,
  options: { copyValue?: string | null; isError?: boolean } = {}
): HTMLElement {
  const codeClass = options.isError
    ? 'break-words text-sm md:text-base'
    : 'whitespace-nowrap text-xs sm:text-lg md:text-2xl lg:text-3xl';

  const box = el(
    'div',
    {
      className:
        'mt-4 flex items-center justify-center gap-2 overflow-x-auto rounded-md border border-gray-300 p-2 dark:border-gray-700',
    },
    el('code', { id: 'key', className: codeClass }, keyText)
  );

  if (options.copyValue) {
    const copyValue = options.copyValue;
    const copyButton = el(
      'button',
      {
        type: 'button',
        className:
          'shrink-0 cursor-pointer text-xs text-gray-500 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:text-gray-400 dark:hover:text-gray-100',
        onClick: () => {
          void copyKeyString(copyValue, copyButton);
        },
      },
      'Copy'
    );
    box.append(copyButton);
  }

  return box;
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
    button.textContent = 'Failed';
    window.setTimeout(() => {
      button.textContent = 'Copy';
    }, 2000);
  }
}

function renderSiteNode(sites: readonly string[]): HTMLElement {
  const siteEl = el('div', {
    id: 'site',
    className: `mt-0 inline-block px-0.5 text-left align-top ${UNDERLINE_CLASS}`,
  });

  if (sites.length === 0) {
    siteEl.textContent = 'anywhere';
    return siteEl;
  }

  sites.forEach((site, index) => {
    if (index > 0) {
      siteEl.append(document.createElement('br'));
    }
    siteEl.append(document.createTextNode(site));
  });

  return siteEl;
}

function renderAuthDetails(
  sites: readonly string[],
  projectNode: string | HTMLElement
): HTMLElement {
  const projectElement =
    typeof projectNode === 'string'
      ? el(
          'span',
          {
            id: 'projects',
            className:
              'mt-0 border-0 border-b-2 border-gray-200 px-0.5 dark:border-gray-700 md:text-lg',
          },
          projectNode
        )
      : projectNode;

  return el(
    'div',
    { className: 'mt-2 text-center md:text-lg' },
    el(
      'div',
      { id: 'auth-details' },
      el('div', { className: 'inline-block align-top' }, 'It can be used on'),
      ' ',
      renderSiteNode(sites),
      ' ',
      el(
        'div',
        { className: 'inline-block align-top' },
        'and comes from project ',
        projectElement,
        '.'
      )
    )
  );
}

function renderEmptyProjectKeys(
  project: CloudProject,
  projectControl: HTMLElement
): HTMLElement {
  const consoleCredentialsUrl = `https://console.cloud.google.com/apis/credentials?project=${encodeURIComponent(project.projectId)}`;
  return el(
    'div',
    { className: 'mt-2 text-center md:text-lg' },
    el(
      'div',
      undefined,
      'This project has Maps APIs enabled, but no API keys yet. Create one in ',
      el(
        'a',
        {
          href: consoleCredentialsUrl,
          target: '_blank',
          className: 'underline',
        },
        'Cloud Console'
      ),
      '.'
    ),
    el(
      'div',
      {
        className: 'mt-2 text-sm text-gray-500 dark:text-gray-400 md:text-base',
      },
      'Project: ',
      el(
        'span',
        { className: 'text-gray-900 dark:text-gray-100' },
        projectControl
      )
    )
  );
}

function renderNoProjects(): HTMLElement {
  return el(
    'div',
    { className: 'mt-2 text-center md:text-lg' },
    el(
      'div',
      { id: 'no-projects' },
      'You do not have access to any API Keys that work with Google Maps APIs.',
      document.createElement('br'),
      'Head to the ',
      el(
        'a',
        {
          href: 'https://console.cloud.google.com/google/maps-apis/start',
          target: '_blank',
          className: 'underline',
        },
        'Cloud Console'
      ),
      ' to create one.'
    )
  );
}

function renderScanWarnings(scan: ScanResult): HTMLElement | null {
  if (scan.errors.length === 0) {
    return null;
  }

  return el(
    'details',
    { className: 'mt-4 text-sm text-gray-500 dark:text-gray-400' },
    el(
      'summary',
      { className: 'cursor-pointer' },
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

function renderBanner(content: Array<Node | string>): HTMLElement {
  return el(
    'div',
    {
      className:
        'mt-8 border border-red-100 bg-red-50 p-2 text-center dark:border-red-900/50 dark:bg-red-950/30 md:text-lg',
    },
    ...content
  );
}

function renderHeroPlaceholder(): void {
  mainEl.append(
    el('div', undefined, 'Your Maps API Key is:'),
    renderKeyBox(PLACEHOLDER_KEY),
    renderAuthDetails([PLACEHOLDER_SITE], PLACEHOLDER_PROJECT)
  );
}

function renderLoaded(
  scan: ScanResult,
  selectedProjectNumber: string,
  selectedKeyString: string | null,
  keyStringError: string | null
): void {
  mainEl.append(el('div', undefined, 'Your Maps API Key is:'));

  if (scan.projects.length === 0) {
    mainEl.append(renderKeyBox('...'), renderNoProjects());
    const warnings = renderScanWarnings(scan);
    if (warnings) {
      mainEl.append(warnings);
    }
    return;
  }

  const project: CloudProject =
    scan.projects.find((p) => p.number === selectedProjectNumber) ??
    scan.projects[0]!;
  const primaryKey: ApiKeyInfo | undefined = project.keys[0];

  if (scan.projects.length === 1 && !primaryKey) {
    mainEl.append(renderKeyBox('...'), renderNoProjects());
    const warnings = renderScanWarnings(scan);
    if (warnings) {
      mainEl.append(warnings);
    }
    return;
  }

  const projectControl = createProjectControl(
    scan.projects,
    project.number,
    (projectNumber) => {
      void selectProject(projectNumber);
    }
  );

  if (!primaryKey) {
    mainEl.append(
      renderKeyBox('...'),
      renderEmptyProjectKeys(project, projectControl)
    );
  } else {
    const keyDisplay = keyStringError
      ? keyStringError
      : (selectedKeyString ?? 'Loading…');
    mainEl.append(
      renderKeyBox(keyDisplay, {
        copyValue: selectedKeyString,
        isError: Boolean(keyStringError),
      }),
      renderAuthDetails(primaryKey.restrictions, projectControl)
    );
  }

  if (scan.projects.length > 1) {
    mainEl.append(
      el(
        'div',
        {
          id: 'alternatives',
          className: 'mt-4 text-sm text-gray-500 dark:text-gray-400',
        },
        `${scan.projects.length} projects with Maps APIs`
      )
    );
  }

  const warnings = renderScanWarnings(scan);
  if (warnings) {
    mainEl.append(warnings);
  }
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
  clearElement(statusBannerEl);

  switch (currentState.status) {
    case 'missing-config':
      renderHeroPlaceholder();
      statusBannerEl.append(
        renderBanner([
          'Set ',
          el(
            'code',
            { className: 'font-mono font-semibold' },
            'VITE_GOOGLE_CLIENT_ID'
          ),
          ' in ',
          el('code', { className: 'font-mono font-semibold' }, '.env.local'),
          ' to enable sign-in.',
        ])
      );
      break;
    case 'signed-out':
      renderHeroPlaceholder();
      statusBannerEl.append(
        renderBanner([
          'Please sign in to see a real API key from your account.',
          document.createElement('br'),
          "When you sign in, we'll search your Cloud Platform account to find the best API Key for use with ",
          el(
            'a',
            {
              href: 'https://developers.google.com/maps/documentation/',
              target: '_blank',
              className: 'underline',
            },
            'Maps APIs'
          ),
          '.',
        ])
      );
      break;
    case 'signing-in':
      mainEl.append(
        el('div', undefined, 'Your Maps API Key is:'),
        renderKeyBox('...'),
        el(
          'p',
          {
            role: 'status',
            'aria-live': 'polite',
            className:
              'mt-2 text-center text-gray-500 dark:text-gray-400 md:text-lg',
          },
          'Waiting for Google sign-in…'
        )
      );
      break;
    case 'scanning':
      mainEl.append(
        el('div', undefined, 'Your Maps API Key is:'),
        renderKeyBox('...'),
        el(
          'p',
          {
            role: 'status',
            'aria-live': 'polite',
            className:
              'mt-2 text-center text-gray-500 dark:text-gray-400 md:text-lg',
          },
          formatProgressText(currentState.progress)
        )
      );
      break;
    case 'error':
      if (authClient.isSignedIn()) {
        mainEl.append(
          el('div', undefined, 'Your Maps API Key is:'),
          renderKeyBox('...')
        );
      } else {
        renderHeroPlaceholder();
      }
      statusBannerEl.append(
        el(
          'div',
          {
            role: 'alert',
            className:
              'mt-8 border border-red-100 bg-red-50 p-2 text-center dark:border-red-900/50 dark:bg-red-950/30 md:text-lg',
          },
          currentState.message
        )
      );
      break;
    case 'loaded':
      renderLoaded(
        currentState.scan,
        currentState.selectedProjectNumber,
        currentState.selectedKeyString,
        currentState.keyStringError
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
    });
    return;
  }

  await runScan();
}

function cancelPendingKeyFetch(): void {
  activeKeyController?.abort();
  activeKeyController = null;
}

async function handleSignOut(): Promise<void> {
  activeScanController?.abort();
  activeScanController = null;
  cancelPendingKeyFetch();
  keyStringCache.clear();
  await authClient.signOut();
  setState(CLIENT_ID ? { status: 'signed-out' } : { status: 'missing-config' });
}

async function loadKeyForProject(
  scan: ScanResult,
  projectNumber: string
): Promise<void> {
  cancelPendingKeyFetch();

  const project = scan.projects.find((p) => p.number === projectNumber);
  if (!project) {
    setState({
      status: 'loaded',
      scan,
      selectedProjectNumber: '',
      selectedKeyString: null,
      keyStringError: null,
    });
    return;
  }

  const primaryKey = project.keys[0];
  if (!primaryKey) {
    setState({
      status: 'loaded',
      scan,
      selectedProjectNumber: project.number,
      selectedKeyString: null,
      keyStringError: null,
    });
    return;
  }

  const cached = keyStringCache.get(primaryKey.name);
  if (cached !== undefined) {
    setState({
      status: 'loaded',
      scan,
      selectedProjectNumber: project.number,
      selectedKeyString: cached,
      keyStringError: null,
    });
    return;
  }

  const token = authClient.getAccessToken();
  if (!token) {
    await handleSignOut();
    setState({
      status: 'error',
      message: 'Your Google session expired. Please sign in again.',
    });
    return;
  }

  const controller = new AbortController();
  activeKeyController = controller;

  setState({
    status: 'loaded',
    scan,
    selectedProjectNumber: project.number,
    selectedKeyString: null,
    keyStringError: null,
  });

  const client = new CloudClient(token, { signal: controller.signal });

  try {
    const keyString = (await client.getKeyString(primaryKey.name)) || '...';
    if (
      controller.signal.aborted ||
      currentState.status !== 'loaded' ||
      currentState.selectedProjectNumber !== project.number
    ) {
      return;
    }
    keyStringCache.set(primaryKey.name, keyString);
    setState({
      status: 'loaded',
      scan,
      selectedProjectNumber: project.number,
      selectedKeyString: keyString,
      keyStringError: null,
    });
  } catch (error) {
    if (
      controller.signal.aborted ||
      currentState.status !== 'loaded' ||
      currentState.selectedProjectNumber !== project.number
    ) {
      return;
    }
    if (error instanceof CloudApiError && error.status === 401) {
      await handleSignOut();
      setState({
        status: 'error',
        message: 'Your Google session expired. Please sign in again.',
      });
      return;
    }
    const message =
      error instanceof Error ? error.message : 'Unable to load key string.';
    setState({
      status: 'loaded',
      scan,
      selectedProjectNumber: project.number,
      selectedKeyString: null,
      keyStringError: `Could not retrieve key string: ${message}`,
    });
  } finally {
    if (activeKeyController === controller) {
      activeKeyController = null;
    }
  }
}

async function selectProject(projectNumber: string): Promise<void> {
  if (currentState.status !== 'loaded') {
    return;
  }
  await loadKeyForProject(currentState.scan, projectNumber);
}

async function runScan(): Promise<void> {
  const token = authClient.getAccessToken();
  if (!token) {
    setState({ status: 'signed-out' });
    return;
  }

  activeScanController?.abort();
  cancelPendingKeyFetch();
  keyStringCache.clear();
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

    const firstProjectNumber = scan.projects[0]?.number ?? '';
    await loadKeyForProject(scan, firstProjectNumber);
  } catch (error) {
    if (controller.signal.aborted) {
      return;
    }
    if (error instanceof CloudApiError && error.status === 401) {
      await handleSignOut();
      setState({
        status: 'error',
        message: 'Your Google session expired. Please sign in again.',
      });
      return;
    }
    setState({
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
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
