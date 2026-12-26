export const PREPAINT = `try {
  document.documentElement.classList.toggle("light", localStorage.getItem("Z_Theme") === "light");
} catch {}`;

export const THEME_BUTTON = `<button class="toggle" id="Z_Theme" type="button" aria-label="Light mode" aria-pressed="false"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4.22 4.22l1.42 1.42m12.72 12.72 1.42 1.42M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M20.98 12.49a9 9 0 1 1-9.47-9.47.405.405 0 0 1 .4.46 6 6 0 0 0 8.67 8.61.41.41 0 0 1 .4.4"/></svg></button>`;
