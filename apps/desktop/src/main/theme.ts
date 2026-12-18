export const TITLEBAR_HEIGHT = 36;

export function chromeColors(dark: boolean): { color: string; symbolColor: string } {
  return dark
    ? { color: '#1c1c1e', symbolColor: '#f5f5f7' }
    : { color: '#f5f5f7', symbolColor: '#1d1d1f' };
}
