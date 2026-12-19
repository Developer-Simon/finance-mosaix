import JSZip from 'jszip';

export interface ChartSeries {
  name: string;
  valueRef: string;
  values: number[];             // gespeicherte Werte, damit das Diagramm auch ohne Neuberechnung stimmt
  color: string;                // RRGGBB
}

/** Ein Säulen- oder Liniendiagramm über Datenreihen des Blatts; ab zwei Reihen mit Legende. */
export interface ChartSpec {
  type: 'bar' | 'line';
  title: string;
  categoryRef: string;          // z. B. 'Monatsübersicht'!$A$4:$A$15
  categories: string[];
  series: ChartSeries[];
  fromRow: number;              // 0-basiert
  toRow: number;
  toCol: number;
}

const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const NS_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const points = (values: (string | number)[]): string =>
  `<c:ptCount val="${values.length}"/>` +
  values.map((v, i) => `<c:pt idx="${i}"><c:v>${escapeXml(String(v))}</c:v></c:pt>`).join('');

const fill = (color: string): string => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;

function seriesXml(spec: ChartSpec, series: ChartSeries, index: number): string {
  const shape = spec.type === 'bar'
    ? `<c:spPr>${fill(series.color)}</c:spPr><c:invertIfNegative val="0"/>`
    : `<c:spPr><a:ln w="28575">${fill(series.color)}</a:ln></c:spPr>` +
      `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(series.color)}<a:ln>${fill(series.color)}</a:ln></c:spPr></c:marker>`;
  return (
    `<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx><c:v>${escapeXml(series.name)}</c:v></c:tx>${shape}` +
    `<c:cat><c:strRef><c:f>${escapeXml(spec.categoryRef)}</c:f><c:strCache>${points(spec.categories)}</c:strCache></c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>${escapeXml(series.valueRef)}</c:f><c:numCache><c:formatCode>General</c:formatCode>${points(series.values)}</c:numCache></c:numRef></c:val>` +
    (spec.type === 'line' ? '<c:smooth val="0"/>' : '') +
    '</c:ser>'
  );
}

function chartXml(spec: ChartSpec): string {
  const series = spec.series.map((s, i) => seriesXml(spec, s, i)).join('');
  const legend = spec.series.length > 1 ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : '';
  const axisIds = '<c:axId val="1"/><c:axId val="2"/>';
  const plot = spec.type === 'bar'
    ? `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/>${axisIds}</c:barChart>`
    : `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axisIds}</c:lineChart>`;
  const title =
    `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="de-DE" sz="1200" b="1"/>` +
    `<a:t>${escapeXml(spec.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
  return (
    `${HEAD}<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:roundedCorners val="0"/>` +
    `<c:chart>${title}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}` +
    '<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>' +
    '<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:crossAx val="2"/></c:catAx>' +
    '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>' +
    '<c:majorGridlines/><c:numFmt formatCode="#,##0 &quot;€&quot;" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="1"/></c:valAx>' +
    `</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`
  );
}

function anchorXml(spec: ChartSpec, index: number): string {
  const n = index + 1;
  const at = (col: number, row: number) =>
    `<xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff>`;
  return (
    `<xdr:twoCellAnchor><xdr:from>${at(0, spec.fromRow)}</xdr:from><xdr:to>${at(spec.toCol, spec.toRow)}</xdr:to>` +
    `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${n + 1}" name="Chart ${n}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
    '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
    `<a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" r:id="rId${n}"/></a:graphicData></a:graphic>` +
    '</xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>'
  );
}

const relationships = (entries: string[]): string =>
  `${HEAD}<Relationships xmlns="${NS_RELS}">${entries.join('')}</Relationships>`;

const relationship = (id: string, type: string, target: string): string =>
  `<Relationship Id="${id}" Type="${NS_R}/${type}" Target="${target}"/>`;

/**
 * Hängt native Excel-Diagramme an das erste Blatt einer Arbeitsmappe ohne eigene Zeichnungen.
 * ExcelJS kann keine Diagramme schreiben, deshalb werden die Teile direkt ins Paket gelegt.
 */
export async function addCharts(xlsx: Uint8Array, specs: ChartSpec[]): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(xlsx);
  const sheetPath = 'xl/worksheets/sheet1.xml';
  const sheet = await zip.file(sheetPath)!.async('string');
  zip.file(sheetPath, sheet.replace('</worksheet>', '<drawing r:id="rIdCharts"/></worksheet>'));
  zip.file('xl/worksheets/_rels/sheet1.xml.rels', relationships([relationship('rIdCharts', 'drawing', '../drawings/drawing1.xml')]));

  zip.file('xl/drawings/drawing1.xml',
    `${HEAD}<xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}" xmlns:r="${NS_R}">${specs.map(anchorXml).join('')}</xdr:wsDr>`);
  zip.file('xl/drawings/_rels/drawing1.xml.rels',
    relationships(specs.map((_, i) => relationship(`rId${i + 1}`, 'chart', `../charts/chart${i + 1}.xml`))));
  specs.forEach((spec, i) => zip.file(`xl/charts/chart${i + 1}.xml`, chartXml(spec)));

  const override = (part: string, type: string) =>
    `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`;
  const overrides =
    override('/xl/drawings/drawing1.xml', 'drawing') +
    specs.map((_, i) => override(`/xl/charts/chart${i + 1}.xml`, 'drawingml.chart')).join('');
  const types = await zip.file('[Content_Types].xml')!.async('string');
  zip.file('[Content_Types].xml', types.replace('</Types>', `${overrides}</Types>`));

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
