import type { Theme } from '@glideapps/glide-data-grid';

const VARIABLES: [keyof Theme, string][] = [
  ['accentColor', '--accent'],
  ['textDark', '--text'],
  ['textMedium', '--text-2'],
  ['textLight', '--text-3'],
  ['bgCell', '--surface'],
  ['bgHeader', '--bg'],
  ['borderColor', '--line'],
  ['headerBottomBorderColor', '--line-strong'],
];

/** Theme für Glide Data Grid aus den CSS-Variablen des Designs; nicht gesetzte Werte fallen auf Glide zurück. */
export function gridThemeFromCss(style?: CSSStyleDeclaration): Partial<Theme> {
  const theme: Partial<Theme> = {
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    baseFontStyle: '13px',
    headerFontStyle: '600 12px',
  };
  for (const [key, name] of VARIABLES) {
    const value = style?.getPropertyValue(name).trim();
    if (value) (theme as Record<string, string>)[key] = value;
  }
  return theme;
}
