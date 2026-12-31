import { describe, expect, it, vi } from 'vitest';
import { clearElement, el } from './dom';

describe('dom helpers', () => {
  it('renders HTML strings strictly as literal text nodes', () => {
    const payload = '<img src=x onerror="alert(1)">';
    const node = el('div', { className: 'test' }, payload);

    expect(node.className).toBe('test');
    expect(node.children.length).toBe(0);
    expect(node.childNodes.length).toBe(1);
    expect(node.textContent).toBe(payload);
  });

  it('allows safe href schemes and rejects unsafe ones', () => {
    expect(
      el('a', { href: 'https://console.cloud.google.com' }).getAttribute('href')
    ).toBe('https://console.cloud.google.com');
    expect(el('a', { href: '/privacy.html' }).getAttribute('href')).toBe(
      '/privacy.html'
    );
    expect(
      el('a', { href: 'mailto:privacy@mapsapi.dev' }).getAttribute('href')
    ).toBe('mailto:privacy@mapsapi.dev');

    expect(() => el('a', { href: 'javascript:alert(1)' })).toThrow(
      /Unsafe href/
    );
    expect(() => el('a', { href: 'data:text/html,<script>' })).toThrow(
      /Unsafe href/
    );
    expect(() => el('a', { href: '//evil.example.com' })).toThrow(
      /Unsafe href/
    );
    expect(() => el('a', { href: 'http://insecure.example.com' })).toThrow(
      /Unsafe href/
    );
  });

  it('adds rel="noopener noreferrer" automatically for target="_blank"', () => {
    const link = el('a', {
      href: 'https://github.com/bamnet/mapsapi.dev',
      target: '_blank',
    });
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');

    const withRel = el('a', {
      href: 'https://github.com/bamnet/mapsapi.dev',
      target: '_blank',
      rel: 'external',
    });
    expect(withRel.getAttribute('rel')).toBe('external noopener noreferrer');
  });

  it('forbids string event handler attributes and binds function listeners', () => {
    expect(() => el('button', { onclick: 'alert(1)' })).toThrow(
      /String event handler/
    );

    const handler = vi.fn();
    const button = el('button', { type: 'button', onClick: handler }, 'Click');
    button.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('clears child nodes safely', () => {
    const container = el('div', undefined, el('span', undefined, 'hello'));
    expect(container.childNodes.length).toBe(1);
    clearElement(container);
    expect(container.childNodes.length).toBe(0);
  });
});
