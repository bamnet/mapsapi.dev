import type { CloudProject } from './cloud';
import { el } from './dom';

const STATIC_PROJECT_CLASS =
  'mt-0 border-0 border-b-2 border-gray-200 px-0.5 dark:border-gray-700 md:text-lg';

const SELECT_PROJECT_CLASS =
  'inline-project-select mt-0 cursor-pointer border-0 border-b-2 border-gray-200 px-0.5 text-inherit hover:border-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:border-gray-700 dark:hover:border-gray-100 md:text-lg';

const OPTION_CLASS =
  'bg-white text-gray-900 dark:bg-gray-900 dark:text-gray-100';

/**
 * Formats a project option label, annotating projects without API keys.
 */
export function formatProjectOptionLabel(
  project: Pick<CloudProject, 'name' | 'keys'>
): string {
  return project.keys.length === 0 ? `${project.name} (no keys)` : project.name;
}

function supportsFieldSizing(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('field-sizing', 'content')
  );
}

function measureOptionWidth(selectEl: HTMLSelectElement, text: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  const measurer = document.createElement('span');
  const computed = window.getComputedStyle(selectEl);
  measurer.style.position = 'absolute';
  measurer.style.visibility = 'hidden';
  measurer.style.whiteSpace = 'pre';
  measurer.style.pointerEvents = 'none';
  measurer.style.top = '-9999px';
  measurer.style.left = '-9999px';
  measurer.style.font = computed.font;
  measurer.style.letterSpacing = computed.letterSpacing;
  measurer.textContent = text;

  document.body.append(measurer);
  const measured = Math.ceil(measurer.getBoundingClientRect().width);
  measurer.remove();

  if (measured > 0) {
    // Include room for the native dropdown chevron.
    selectEl.style.width = `${measured + 24}px`;
  }
}

/**
 * Renders the inline project name as a plain underlined span for 0-1 projects,
 * or as an auto-sized native <select> when multiple projects are available.
 */
export function createProjectControl(
  projects: readonly CloudProject[],
  selectedProjectNumber: string,
  onSelect: (projectNumber: string) => void
): HTMLElement {
  const selectedProject =
    projects.find((p) => p.number === selectedProjectNumber) ?? projects[0];

  if (projects.length <= 1) {
    return el(
      'span',
      { id: 'projects', className: STATIC_PROJECT_CLASS },
      selectedProject?.name ?? 'Unknown'
    );
  }

  const select = el(
    'select',
    {
      id: 'projects',
      'aria-label': 'Select project',
      className: SELECT_PROJECT_CLASS,
      onChange: (event) => {
        const target = event.target as HTMLSelectElement;
        onSelect(target.value);
      },
    },
    ...projects.map((project) =>
      el(
        'option',
        {
          value: project.number,
          selected: project.number === selectedProject?.number,
          className: OPTION_CLASS,
        },
        formatProjectOptionLabel(project)
      )
    )
  );

  if (selectedProject && !supportsFieldSizing()) {
    const selectedLabel = formatProjectOptionLabel(selectedProject);
    const schedule =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0);
    schedule(() => {
      if (select.isConnected) {
        measureOptionWidth(select, selectedLabel);
      }
    });
  }

  return select;
}
