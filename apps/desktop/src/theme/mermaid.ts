/**
 * Mermaid theme from the current CSS tokens (ADR-0015 §5): `theme: 'base'` + `themeVariables`.
 * Read at render time, so a re-render after `hs:themechange` picks up the new theme.
 */
const VARIABLE_TOKENS = {
  background: '--surface-2',
  primaryColor: '--panel',
  primaryTextColor: '--fg',
  primaryBorderColor: '--accent',
  secondaryColor: '--surface',
  tertiaryColor: '--surface-2',
  mainBkg: '--panel',
  nodeBorder: '--accent',
  // Edges need contrast against the canvas: --line-strong measured ~1.5:1.
  lineColor: '--muted',
  textColor: '--fg',
  titleColor: '--fg',
  clusterBkg: '--surface',
  clusterBorder: '--line',
  edgeLabelBackground: '--surface-2',
  fontFamily: '--font-ui-stack',
} as const;

export interface MermaidThemeConfig {
  theme: 'base';
  themeVariables: Record<string, string | boolean>;
}

export function getMermaidTheme(): MermaidThemeConfig {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const themeVariables: Record<string, string | boolean> = {
    darkMode: root.getAttribute('data-theme') !== 'light',
  };
  for (const [variable, token] of Object.entries(VARIABLE_TOKENS)) {
    const value = style.getPropertyValue(token).trim();
    // Unset tokens are left out so Mermaid derives them instead of failing to parse ''.
    if (value) {
      themeVariables[variable] = value;
    }
  }
  return { theme: 'base', themeVariables };
}
