import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { MosaixError } from '../errors';
import { parseSheet } from './sheet';
import type { ParsedSheet, ParsedWorkbook, SkippedSheet } from './types';

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04

export async function parseWorkbook(data: Uint8Array): Promise<ParsedWorkbook> {
  const isZip = data.length >= ZIP_SIGNATURE.length && ZIP_SIGNATURE.every((b, i) => data[i] === b);
  if (!isZip) throw new MosaixError('invalid_file', 'Die Datei ist keine .xlsx-Arbeitsmappe.');

  const wb = new ExcelJS.Workbook();
  try {
    // ExcelJS typisiert `Buffer` anders als die lokalen Node-Typen; die Laufzeit-Eingabe ist gleich.
    const buffer: unknown = Buffer.from(data);
    await wb.xlsx.load(buffer as Parameters<ExcelJS.Xlsx['load']>[0]);
  } catch {
    throw new MosaixError('invalid_file', 'Die Datei ist keine .xlsx-Arbeitsmappe.');
  }

  const sheets: ParsedSheet[] = [];
  const skipped: SkippedSheet[] = [];
  for (const ws of wb.worksheets) {
    const result = parseSheet(ws);
    if ('skipped' in result) skipped.push({ name: ws.name, reason: result.skipped });
    else sheets.push(result);
  }

  return { sheets, skipped, sha256: createHash('sha256').update(data).digest('hex') };
}
