// pdfjs-dist liefert für den Browser-Build (build/pdf.mjs) keine Typen; die Typen des Pakets werden wiederverwendet.
declare module 'pdfjs-dist/build/pdf.mjs' {
  export * from 'pdfjs-dist/types/src/pdf';
}
