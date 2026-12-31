export type Child = Node | string | number | null | undefined | false;

export type ElementProps = Readonly<
  Record<string, string | boolean | ((event: Event) => void) | undefined>
>;

const ALLOWED_HREF_PREFIXES = ['https://', 'mailto:', '/'] as const;

function isSafeHref(value: string): boolean {
  if (value.startsWith('//')) {
    return false;
  }
  return ALLOWED_HREF_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/**
 * Removes all child nodes from an element without touching innerHTML.
 */
export function clearElement(node: Element): void {
  node.replaceChildren();
}

/**
 * Creates a DOM element using only safe DOM APIs (createElement, textContent,
 * setAttribute, addEventListener, append). Never parses HTML strings.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: ElementProps,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);

  if (props) {
    let opensNewTab = false;
    let relValue: string | undefined;

    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === false) {
        continue;
      }

      if (typeof value === 'function') {
        if (!key.startsWith('on') || key.length <= 2) {
          throw new Error(`Invalid event listener prop: ${key}`);
        }
        const eventName = key.slice(2).toLowerCase();
        element.addEventListener(eventName, value);
        continue;
      }

      if (key.toLowerCase().startsWith('on')) {
        throw new Error(
          `String event handler attributes are forbidden: ${key}`
        );
      }

      if (key === 'className' || key === 'class') {
        if (typeof value === 'string') {
          element.className = value;
        }
        continue;
      }

      if (key === 'href') {
        if (typeof value !== 'string' || !isSafeHref(value)) {
          throw new Error(`Unsafe href value rejected: ${String(value)}`);
        }
        element.setAttribute('href', value);
        continue;
      }

      if (key === 'target' && value === '_blank') {
        opensNewTab = true;
      }

      if (key === 'rel' && typeof value === 'string') {
        relValue = value;
        continue;
      }

      if (value === true) {
        element.setAttribute(key, '');
      } else {
        element.setAttribute(key, value);
      }
    }

    if (opensNewTab) {
      const tokens = new Set((relValue ?? '').split(/\s+/).filter(Boolean));
      tokens.add('noopener');
      tokens.add('noreferrer');
      element.setAttribute('rel', Array.from(tokens).join(' '));
    } else if (relValue) {
      element.setAttribute('rel', relValue);
    }
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      element.append(document.createTextNode(String(child)));
    } else {
      element.append(child);
    }
  }

  return element;
}
