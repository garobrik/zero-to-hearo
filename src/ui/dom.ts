export type Child = Node | string | number | null | undefined | readonly Child[];

export function haptic(ms = 8): void {
  const nav = navigator as unknown as { vibrate?: (pattern: number | number[]) => boolean };
  if (typeof nav.vibrate === 'function') nav.vibrate(ms);
}

export interface ElProps {
  class?: string;
  text?: string;
  html?: string;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  style?: Record<string, string>;
  [key: string]: unknown;
}

function append(node: HTMLElement, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined) continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'html') node.innerHTML = String(value);
    else if (key === 'style' && typeof value === 'object') {
      for (const [name, v] of Object.entries(value as Record<string, string>)) {
        node.style.setProperty(name, v);
      }
    } else if (key === 'attrs' && typeof value === 'object') {
      for (const [name, v] of Object.entries(value as Record<string, unknown>)) {
        if (v === null || v === undefined || v === false) continue;
        node.setAttribute(name, v === true ? '' : String(v));
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (!(key in node)) {
      node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}
