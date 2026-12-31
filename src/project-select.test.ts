import { describe, expect, it, vi } from 'vitest';
import type { CloudProject } from './cloud';
import {
  createProjectControl,
  formatProjectOptionLabel,
} from './project-select';

function makeProject(number: string, name: string, keyCount = 1): CloudProject {
  return {
    number,
    name,
    projectId: `proj-${number}`,
    enabledMapsApis: ['maps-backend.googleapis.com'],
    keys: Array.from({ length: keyCount }, (_, i) => ({
      name: `projects/${number}/locations/global/keys/k${i}`,
      uid: `uid-${number}-${i}`,
      displayName: `Key ${i + 1}`,
      restrictionType: 'unrestricted',
      restrictions: [],
      apiTargets: [],
    })),
  };
}

describe('project-select', () => {
  it('formats project labels with (no keys) suffix only when empty', () => {
    expect(formatProjectOptionLabel(makeProject('1', 'Alpha', 1))).toBe(
      'Alpha'
    );
    expect(formatProjectOptionLabel(makeProject('2', 'Empty', 0))).toBe(
      'Empty (no keys)'
    );
  });

  it('renders a plain span when zero or one project is present', () => {
    const onSelect = vi.fn();

    const empty = createProjectControl([], '', onSelect);
    expect(empty.tagName).toBe('SPAN');
    expect(empty.id).toBe('projects');
    expect(empty.textContent).toBe('Unknown');

    const single = createProjectControl(
      [makeProject('100', 'Solo Project')],
      '100',
      onSelect
    );
    expect(single.tagName).toBe('SPAN');
    expect(single.id).toBe('projects');
    expect(single.textContent).toBe('Solo Project');
  });

  it('renders an accessible select with (no keys) labels and invokes onSelect on change', () => {
    const projects = [
      makeProject('101', 'Alpha'),
      makeProject('102', 'Beta'),
      makeProject('103', 'Gamma', 0),
    ];
    const onSelect = vi.fn();

    const control = createProjectControl(projects, '102', onSelect);
    expect(control.tagName).toBe('SELECT');
    expect(control.id).toBe('projects');
    expect(control.getAttribute('aria-label')).toBe('Select project');

    const select = control as HTMLSelectElement;
    const options = Array.from(select.querySelectorAll('option'));
    expect(options.map((o) => o.textContent)).toEqual([
      'Alpha',
      'Beta',
      'Gamma (no keys)',
    ]);
    expect(options.map((o) => o.value)).toEqual(['101', '102', '103']);
    expect(select.value).toBe('102');

    select.value = '103';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('103');
  });

  it('renders HTML payloads in project names strictly as literal text', () => {
    const payload = '<img src=x onerror="alert(1)">';
    const control = createProjectControl(
      [makeProject('1', payload), makeProject('2', 'Safe')],
      '1',
      vi.fn()
    );

    const firstOption = control.querySelector('option');
    expect(firstOption?.children.length).toBe(0);
    expect(firstOption?.textContent).toBe(payload);
  });
});
