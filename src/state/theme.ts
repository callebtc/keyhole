import { flushSync } from 'react-dom';
import { create } from 'zustand';

export type ThemePref = 'system' | 'light' | 'dark';
type Resolved = 'light' | 'dark';

/** Also read by the inline script in index.html, which applies the theme before first paint. */
const KEY = 'keyhole.theme';
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

const resolve = (p: ThemePref): Resolved => (p === 'system' ? (dark.matches ? 'dark' : 'light') : p);

export const THEME_LABEL: Record<ThemePref, string> = { system: 'System', light: 'Light', dark: 'Dark' };

interface ThemeState {
  pref: ThemePref;
  resolved: Resolved;
}

export const useTheme = create<ThemeState>(() => {
  const pref = readPref();
  return { pref, resolved: resolve(pref) };
});

function apply({ pref, resolved }: ThemeState) {
  document.documentElement.dataset.theme = resolved;
  // The phone's status bar and browser chrome follow the page background (index.html sets it before first paint).
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#0b0b0b' : '#f4f3f1');
  useTheme.setState({ pref, resolved });
}

// Follow the OS while the preference is "system".
dark.addEventListener('change', () => {
  const { pref } = useTheme.getState();
  if (pref === 'system') apply({ pref, resolved: resolve(pref) });
});

/**
 * The next preference in the cycle. Starting from "system", the first click always
 * flips the look; the third returns to following the OS.
 */
export function nextThemePref(pref: ThemePref): ThemePref {
  const opposite: Resolved = dark.matches ? 'light' : 'dark';
  if (pref === 'system') return opposite;
  if (pref === opposite) return opposite === 'dark' ? 'light' : 'dark';
  return 'system';
}

/** Switch theme, revealing the new one in a circle that grows from `origin`. */
export function setThemePref(pref: ThemePref, origin?: { x: number; y: number }) {
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    // storage blocked: the choice lasts for this page only
  }

  const next: ThemeState = { pref, resolved: resolve(pref) };
  const changesLook = next.resolved !== useTheme.getState().resolved;
  if (!changesLook || !origin || reducedMotion.matches || !document.startViewTransition) {
    apply(next);
    return;
  }

  const transition = document.startViewTransition(() => flushSync(() => apply(next)));
  transition.ready
    .then(() => {
      const { x, y } = origin;
      const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 400, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
      );
    })
    .catch(() => {});
}
