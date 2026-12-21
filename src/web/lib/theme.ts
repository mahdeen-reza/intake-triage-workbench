export type Theme = 'light' | 'dark';
const KEY = 'is-intake.theme';

export function initialTheme(): Theme {
  const stored = window.localStorage.getItem(KEY);
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

/** Only an explicit choice is remembered; otherwise the OS preference keeps applying. */
export function saveTheme(theme: Theme): void {
  window.localStorage.setItem(KEY, theme);
}
