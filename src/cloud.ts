import { isMapsApi } from './maps-apis';
import { mapWithConcurrency } from './util';

export type KeyRestrictionType =
  'browser' | 'server' | 'android' | 'ios' | 'unrestricted';

export interface ApiKeyInfo {
  name: string;
  uid: string;
  displayName: string;
  restrictionType: KeyRestrictionType;
  restrictions: string[];
  apiTargets: string[];
  createTime?: string;
  keyString?: string;
}

export interface CloudProject {
  name: string;
  projectId: string;
  number: string;
  enabledMapsApis: string[];
  keys: ApiKeyInfo[];
}

export interface ProjectScanError {
  projectNumber: string;
  projectName: string;
  message: string;
}

export interface ScanProgress {
  stage: 'projects' | 'services' | 'keys';
  completed: number;
  total: number;
}

export interface ScanResult {
  projects: CloudProject[];
  totalScanned: number;
  errors: ProjectScanError[];
}

export interface CloudClientOptions {
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  concurrency?: number;
}

export class CloudApiError extends Error {
  readonly status: number;
  readonly reason?: string;

  constructor(message: string, status: number, reason?: string) {
    super(message);
    this.name = 'CloudApiError';
    this.status = status;
    this.reason = reason;
  }
}

interface GoogleApiErrorBody {
  error?: {
    message?: string;
    status?: string;
  };
}

interface CrmProject {
  name?: string;
  projectId?: string;
  displayName?: string;
  state?: string;
}

interface CrmSearchProjectsResponse {
  projects?: CrmProject[];
  nextPageToken?: string;
}

interface ServiceUsageService {
  name?: string;
}

interface ServiceUsageListResponse {
  services?: ServiceUsageService[];
  nextPageToken?: string;
}

interface ApiKeysKey {
  name?: string;
  uid?: string;
  displayName?: string;
  createTime?: string;
  restrictions?: {
    browserKeyRestrictions?: {
      allowedReferrers?: string[];
    };
    serverKeyRestrictions?: {
      allowedIps?: string[];
    };
    androidKeyRestrictions?: {
      allowedApplications?: Array<{ packageName?: string }>;
    };
    iosKeyRestrictions?: {
      allowedBundleIds?: string[];
    };
    apiTargets?: Array<{ service?: string }>;
  };
}

interface ApiKeysListResponse {
  keys?: ApiKeysKey[];
  nextPageToken?: string;
}

interface ApiKeysKeyStringResponse {
  keyString?: string;
}

const KEY_NAME_PATTERN = /^projects\/[^/]+\/locations\/[^/]+\/keys\/[^/]+$/;

const CRM_SEARCH_URL =
  'https://cloudresourcemanager.googleapis.com/v3/projects:search';
const SERVICE_USAGE_BASE_URL = 'https://serviceusage.googleapis.com/v1';
const API_KEYS_BASE_URL = 'https://apikeys.googleapis.com/v2';

const DEFAULT_CONCURRENCY = 6;

interface ActiveProjectSummary {
  name: string;
  projectId: string;
  number: string;
}

function parseApiKey(key: ApiKeysKey): ApiKeyInfo | null {
  if (!key.name) {
    return null;
  }

  const restrictionsObj = key.restrictions;
  const apiTargets = (restrictionsObj?.apiTargets ?? [])
    .map((target) => target.service)
    .filter((service): service is string => Boolean(service));

  let restrictionType: KeyRestrictionType = 'unrestricted';
  let restrictions: string[] = [];

  if (restrictionsObj?.browserKeyRestrictions?.allowedReferrers?.length) {
    restrictionType = 'browser';
    restrictions = restrictionsObj.browserKeyRestrictions.allowedReferrers.map(
      (referrer) => referrer.replace(/^__file_url__\//, 'file://')
    );
  } else if (restrictionsObj?.serverKeyRestrictions?.allowedIps?.length) {
    restrictionType = 'server';
    restrictions = [...restrictionsObj.serverKeyRestrictions.allowedIps];
  } else if (
    restrictionsObj?.androidKeyRestrictions?.allowedApplications?.length
  ) {
    const packages = restrictionsObj.androidKeyRestrictions.allowedApplications
      .map((app) => app.packageName)
      .filter((pkg): pkg is string => Boolean(pkg));
    if (packages.length > 0) {
      restrictionType = 'android';
      restrictions = packages;
    }
  } else if (restrictionsObj?.iosKeyRestrictions?.allowedBundleIds?.length) {
    restrictionType = 'ios';
    restrictions = [...restrictionsObj.iosKeyRestrictions.allowedBundleIds];
  }

  return {
    name: key.name,
    uid: key.uid ?? '',
    displayName: key.displayName || 'Unnamed key',
    restrictionType,
    restrictions,
    apiTargets,
    ...(key.createTime ? { createTime: key.createTime } : {}),
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/**
 * Typed client for Google Cloud REST APIs using native fetch and Bearer tokens.
 */
export class CloudClient {
  private readonly accessToken: string;
  private readonly fetchFn: typeof fetch;
  private readonly signal?: AbortSignal;
  private readonly concurrency: number;

  constructor(accessToken: string, options: CloudClientOptions = {}) {
    this.accessToken = accessToken;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.signal = options.signal;
    this.concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  }

  private async requestJson<T>(url: string): Promise<T> {
    const response = await this.fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        Accept: 'application/json',
      },
      signal: this.signal,
    });

    if (!response.ok) {
      let message = `Google Cloud API request failed (${response.status})`;
      let reason: string | undefined;

      try {
        const body = (await response.json()) as GoogleApiErrorBody;
        if (body.error?.message) {
          message = body.error.message;
        }
        if (body.error?.status) {
          reason = body.error.status;
        }
      } catch {
        // Response body may not be JSON.
      }

      throw new CloudApiError(message, response.status, reason);
    }

    return (await response.json()) as T;
  }

  /**
   * Lists all ACTIVE Google Cloud projects accessible to the signed-in user.
   */
  async listActiveProjects(): Promise<ActiveProjectSummary[]> {
    const projects: ActiveProjectSummary[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(CRM_SEARCH_URL);
      url.searchParams.set('query', 'state:ACTIVE');
      url.searchParams.set('pageSize', '300');
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken);
      }

      const data = await this.requestJson<CrmSearchProjectsResponse>(
        url.toString()
      );
      for (const project of data.projects ?? []) {
        if (!project.name) {
          continue;
        }
        const number = project.name.replace(/^projects\//, '');
        const projectId = project.projectId ?? number;
        const name = project.displayName || projectId;
        projects.push({ name, projectId, number });
      }

      pageToken = data.nextPageToken || undefined;
    } while (pageToken);

    return projects;
  }

  /**
   * Lists the service names of all enabled Google Maps Platform APIs for a project.
   */
  async listEnabledMapsApis(projectNumber: string): Promise<string[]> {
    const mapsApis: string[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(
        `${SERVICE_USAGE_BASE_URL}/projects/${encodeURIComponent(projectNumber)}/services`
      );
      url.searchParams.set('filter', 'state:ENABLED');
      url.searchParams.set('pageSize', '200');
      url.searchParams.set('fields', 'services.name,nextPageToken');
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken);
      }

      const data = await this.requestJson<ServiceUsageListResponse>(
        url.toString()
      );
      for (const service of data.services ?? []) {
        const serviceName = service.name?.split('/').pop();
        if (serviceName && isMapsApi(serviceName)) {
          mapsApis.push(serviceName);
        }
      }

      pageToken = data.nextPageToken || undefined;
    } while (pageToken);

    return mapsApis;
  }

  /**
   * Lists all API key metadata entries associated with a project.
   */
  async listKeys(projectNumber: string): Promise<ApiKeyInfo[]> {
    const keys: ApiKeyInfo[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(
        `${API_KEYS_BASE_URL}/projects/${encodeURIComponent(projectNumber)}/locations/global/keys`
      );
      url.searchParams.set('pageSize', '300');
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken);
      }

      const data = await this.requestJson<ApiKeysListResponse>(url.toString());
      for (const rawKey of data.keys ?? []) {
        const parsed = parseApiKey(rawKey);
        if (parsed) {
          keys.push(parsed);
        }
      }

      pageToken = data.nextPageToken || undefined;
    } while (pageToken);

    return keys;
  }

  /**
   * Fetches the API key string for a validated key resource name.
   */
  async getKeyString(keyName: string): Promise<string> {
    if (!KEY_NAME_PATTERN.test(keyName)) {
      throw new Error(`Invalid API key resource name: ${keyName}`);
    }

    const url = `${API_KEYS_BASE_URL}/${keyName}/keyString`;
    const data = await this.requestJson<ApiKeysKeyStringResponse>(url);
    return data.keyString ?? '';
  }

  /**
   * Scans all active projects for enabled Maps Platform APIs and fetches their API keys.
   * Per-project errors are collected without aborting the scan, except HTTP 401 which
   * throws immediately so the UI can prompt re-authentication.
   */
  async scanMapsProjects(
    onProgress?: (progress: ScanProgress) => void
  ): Promise<ScanResult> {
    onProgress?.({ stage: 'projects', completed: 0, total: 0 });
    const activeProjects = await this.listActiveProjects();
    const totalScanned = activeProjects.length;
    const errors: ProjectScanError[] = [];

    if (totalScanned === 0) {
      return { projects: [], totalScanned: 0, errors };
    }

    onProgress?.({ stage: 'services', completed: 0, total: totalScanned });
    const serviceResults = await mapWithConcurrency(
      activeProjects,
      this.concurrency,
      (project) => this.listEnabledMapsApis(project.number),
      (completed, total) => {
        onProgress?.({ stage: 'services', completed, total });
      }
    );

    const mapsProjects: CloudProject[] = [];
    for (let i = 0; i < activeProjects.length; i++) {
      const project = activeProjects[i]!;
      const result = serviceResults[i]!;
      if (result.status === 'rejected') {
        if (
          result.reason instanceof CloudApiError &&
          result.reason.status === 401
        ) {
          throw result.reason;
        }
        errors.push({
          projectNumber: project.number,
          projectName: project.name,
          message: errorMessage(result.reason),
        });
        continue;
      }

      if (result.value.length > 0) {
        mapsProjects.push({
          name: project.name,
          projectId: project.projectId,
          number: project.number,
          enabledMapsApis: result.value,
          keys: [],
        });
      }
    }

    if (mapsProjects.length === 0) {
      return { projects: [], totalScanned, errors };
    }

    onProgress?.({ stage: 'keys', completed: 0, total: mapsProjects.length });
    const keyResults = await mapWithConcurrency(
      mapsProjects,
      this.concurrency,
      (project) => this.listKeys(project.number),
      (completed, total) => {
        onProgress?.({ stage: 'keys', completed, total });
      }
    );

    for (let i = 0; i < mapsProjects.length; i++) {
      const project = mapsProjects[i]!;
      const result = keyResults[i]!;
      if (result.status === 'rejected') {
        if (
          result.reason instanceof CloudApiError &&
          result.reason.status === 401
        ) {
          throw result.reason;
        }
        errors.push({
          projectNumber: project.number,
          projectName: project.name,
          message: errorMessage(result.reason),
        });
        continue;
      }

      project.keys = result.value;
    }

    mapsProjects.sort((a, b) => {
      const aHasKeys = a.keys.length > 0 ? 0 : 1;
      const bHasKeys = b.keys.length > 0 ? 0 : 1;
      if (aHasKeys !== bHasKeys) {
        return aHasKeys - bHasKeys;
      }
      return a.name.localeCompare(b.name);
    });

    return { projects: mapsProjects, totalScanned, errors };
  }
}
