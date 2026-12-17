// The saved theme, if there is one. Without it, CSS follows the system setting.
try {
  const theme = localStorage.getItem('flightreel-theme');
  if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
} catch {
  // Storage is blocked: follow the system setting.
}
