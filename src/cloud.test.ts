import { describe, expect, it, vi } from 'vitest';
import { CloudApiError, CloudClient, type ScanProgress } from './cloud';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('CloudClient', () => {
  it('paginates CRM v3 projects:search with state:ACTIVE query', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      requestedUrls.push(url);
      expect(new Headers(init?.headers).get('Authorization')).toBe(
        'Bearer test-token'
      );

      if (!url.includes('pageToken=')) {
        return jsonResponse({
          projects: [
            {
              name: 'projects/111',
              projectId: 'alpha-proj',
              displayName: 'Alpha Project',
              state: 'ACTIVE',
            },
          ],
          nextPageToken: 'page-2',
        });
      }

      return jsonResponse({
        projects: [
          {
            name: 'projects/222',
            projectId: 'beta-proj',
            state: 'ACTIVE',
          },
        ],
      });
    });

    const client = new CloudClient('test-token', { fetchFn });
    const projects = await client.listActiveProjects();

    expect(projects).toEqual([
      { name: 'Alpha Project', projectId: 'alpha-proj', number: '111' },
      { name: 'beta-proj', projectId: 'beta-proj', number: '222' },
    ]);
    expect(requestedUrls[0]).toContain(
      'https://cloudresourcemanager.googleapis.com/v3/projects:search'
    );
    expect(requestedUrls[0]).toContain('query=state%3AACTIVE');
    expect(requestedUrls[1]).toContain('pageToken=page-2');
  });

  it('paginates enabled services with nextPageToken in fields and detects modern Maps APIs', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (!url.includes('pageToken=')) {
        return jsonResponse({
          services: [
            { name: 'projects/111/services/storage.googleapis.com' },
            { name: 'projects/111/services/places.googleapis.com' },
          ],
          nextPageToken: 'svc-page-2',
        });
      }

      return jsonResponse({
        services: [
          { name: 'projects/111/services/routes.googleapis.com' },
          { name: 'projects/111/services/tile.googleapis.com' },
          { name: 'projects/111/services/bigquery.googleapis.com' },
        ],
      });
    });

    const client = new CloudClient('test-token', { fetchFn });
    const apis = await client.listEnabledMapsApis('111');

    expect(apis).toEqual([
      'places.googleapis.com',
      'routes.googleapis.com',
      'tile.googleapis.com',
    ]);
    expect(requestedUrls[0]).toContain('fields=services.name%2CnextPageToken');
    expect(requestedUrls[1]).toContain('pageToken=svc-page-2');
  });

  it('paginates API keys and parses all restriction types and apiTargets', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (!url.includes('pageToken=')) {
        return jsonResponse({
          keys: [
            {
              name: 'projects/123/locations/global/keys/k1',
              uid: 'uid-1',
            },
            {
              name: 'projects/123/locations/global/keys/k2',
              uid: 'uid-2',
              displayName: 'Web Key',
              createTime: '2025-01-01T00:00:00Z',
              restrictions: {
                browserKeyRestrictions: {
                  allowedReferrers: [
                    'https://example.com/*',
                    '__file_url__//path/to/',
                  ],
                },
                apiTargets: [{ service: 'maps-backend.googleapis.com' }],
              },
            },
            {
              name: 'projects/123/locations/global/keys/k3',
              uid: 'uid-3',
              displayName: 'Server Key',
              restrictions: {
                serverKeyRestrictions: {
                  allowedIps: ['203.0.113.10', '2001:db8::/32'],
                },
              },
            },
          ],
          nextPageToken: 'keys-page-2',
        });
      }

      return jsonResponse({
        keys: [
          {
            name: 'projects/123/locations/global/keys/k4',
            uid: 'uid-4',
            displayName: 'Android Key',
            restrictions: {
              androidKeyRestrictions: {
                allowedApplications: [{ packageName: 'com.example.android' }],
              },
            },
          },
          {
            name: 'projects/123/locations/global/keys/k5',
            uid: 'uid-5',
            displayName: 'iOS Key',
            restrictions: {
              iosKeyRestrictions: {
                allowedBundleIds: ['com.example.ios'],
              },
            },
          },
        ],
      });
    });

    const client = new CloudClient('test-token', { fetchFn });
    const keys = await client.listKeys('123');

    expect(keys).toEqual([
      {
        name: 'projects/123/locations/global/keys/k1',
        uid: 'uid-1',
        displayName: 'Unnamed key',
        restrictionType: 'unrestricted',
        restrictions: [],
        apiTargets: [],
      },
      {
        name: 'projects/123/locations/global/keys/k2',
        uid: 'uid-2',
        displayName: 'Web Key',
        createTime: '2025-01-01T00:00:00Z',
        restrictionType: 'browser',
        restrictions: ['https://example.com/*', 'file:///path/to/'],
        apiTargets: ['maps-backend.googleapis.com'],
      },
      {
        name: 'projects/123/locations/global/keys/k3',
        uid: 'uid-3',
        displayName: 'Server Key',
        restrictionType: 'server',
        restrictions: ['203.0.113.10', '2001:db8::/32'],
        apiTargets: [],
      },
      {
        name: 'projects/123/locations/global/keys/k4',
        uid: 'uid-4',
        displayName: 'Android Key',
        restrictionType: 'android',
        restrictions: ['com.example.android'],
        apiTargets: [],
      },
      {
        name: 'projects/123/locations/global/keys/k5',
        uid: 'uid-5',
        displayName: 'iOS Key',
        restrictionType: 'ios',
        restrictions: ['com.example.ios'],
        apiTargets: [],
      },
    ]);
  });

  it('handles empty keys list', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({}));
    const client = new CloudClient('test-token', { fetchFn });
    expect(await client.listKeys('123')).toEqual([]);
  });

  it('validates keyName before fetching keyString', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      jsonResponse({ keyString: 'AIzaTestKeyString' })
    );
    const client = new CloudClient('test-token', { fetchFn });

    await expect(client.getKeyString('../bad/path')).rejects.toThrow(
      /Invalid API key resource name/
    );
    expect(fetchFn).not.toHaveBeenCalled();

    const value = await client.getKeyString(
      'projects/123/locations/global/keys/my-key'
    );
    expect(value).toBe('AIzaTestKeyString');
    expect(fetchFn).toHaveBeenCalledWith(
      'https://apikeys.googleapis.com/v2/projects/123/locations/global/keys/my-key/keyString',
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('isolates per-project 403 errors and sorts projects with keys first', async () => {
    const progress: ScanProgress[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (new URL(url).hostname === 'cloudresourcemanager.googleapis.com') {
        return jsonResponse({
          projects: [
            {
              name: 'projects/1',
              projectId: 'no-keys',
              displayName: 'A No Keys',
            },
            {
              name: 'projects/2',
              projectId: 'with-keys',
              displayName: 'Z With Keys',
            },
            {
              name: 'projects/3',
              projectId: 'forbidden',
              displayName: 'Forbidden',
            },
            {
              name: 'projects/4',
              projectId: 'no-maps',
              displayName: 'No Maps',
            },
          ],
        });
      }
      if (url.includes('/projects/1/services')) {
        return jsonResponse({
          services: [
            { name: 'projects/1/services/maps-backend.googleapis.com' },
          ],
        });
      }
      if (url.includes('/projects/2/services')) {
        return jsonResponse({
          services: [{ name: 'projects/2/services/places.googleapis.com' }],
        });
      }
      if (url.includes('/projects/3/services')) {
        return jsonResponse(
          {
            error: {
              message: 'Permission denied',
              status: 'PERMISSION_DENIED',
            },
          },
          403
        );
      }
      if (url.includes('/projects/4/services')) {
        return jsonResponse({
          services: [{ name: 'projects/4/services/compute.googleapis.com' }],
        });
      }
      if (url.includes('/projects/1/locations/global/keys')) {
        return jsonResponse({});
      }
      if (url.includes('/projects/2/locations/global/keys')) {
        return jsonResponse({
          keys: [
            {
              name: 'projects/2/locations/global/keys/k1',
              uid: 'u1',
              displayName: 'Primary',
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const client = new CloudClient('test-token', { fetchFn, concurrency: 2 });
    const result = await client.scanMapsProjects((p) => progress.push(p));

    expect(result.totalScanned).toBe(4);
    expect(result.projects.map((p) => p.projectId)).toEqual([
      'with-keys',
      'no-keys',
    ]);
    expect(result.errors).toEqual([
      {
        projectNumber: '3',
        projectName: 'Forbidden',
        message: 'Permission denied',
      },
    ]);
    expect(progress.some((p) => p.stage === 'projects')).toBe(true);
    expect(
      progress.some((p) => p.stage === 'services' && p.completed === 4)
    ).toBe(true);
    expect(progress.some((p) => p.stage === 'keys' && p.completed === 2)).toBe(
      true
    );
  });

  it('rethrows immediately on HTTP 401 during scan', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (new URL(url).hostname === 'cloudresourcemanager.googleapis.com') {
        return jsonResponse({
          projects: [
            { name: 'projects/1', projectId: 'one', displayName: 'One' },
          ],
        });
      }
      return jsonResponse(
        {
          error: { message: 'Invalid Credentials', status: 'UNAUTHENTICATED' },
        },
        401
      );
    });

    const client = new CloudClient('expired-token', { fetchFn });
    await expect(client.scanMapsProjects()).rejects.toMatchObject({
      name: 'CloudApiError',
      status: 401,
    } satisfies Partial<CloudApiError>);
  });
});
