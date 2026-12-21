export type TextItem = { str: string; x: number; y: number; fontSize: number; width: number };
export type PageText = { width: number; height: number; items: TextItem[] };
export type Line = { page: number; items: TextItem[]; text: string; starts: number[] };
