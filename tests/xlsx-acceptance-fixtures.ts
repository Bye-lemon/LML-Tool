import { writeZip } from "@/lib/office-lint/zip";

const encoder = new TextEncoder();

export async function packParts(parts: Record<string, string>): Promise<Uint8Array> {
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

export function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** cellXfs: 0 default, 1 wrapText, 2 centered, 3 right aligned. */
export const SIMPLE_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="right"/></xf>
  </cellXfs>
</styleSheet>`;

/** cellXfs: 0 default, 1 protected with an extLst (no alignment child yet). */
export const PROTECTED_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyProtection="1"><protection locked="1" hidden="1"/><extLst><ext:extLst xmlns:ext="http://schemas.openxmlformats.org/officeDocument/2006/extensions"/></extLst></xf>
  </cellXfs>
</styleSheet>`;

export function worksheetXml(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${body}</worksheet>`;
}

export function inlineCell(address: string, text: string, styleIndex = 0): string {
  const style = styleIndex > 0 ? ` s="${styleIndex}"` : "";
  return `<c r="${address}"${style} t="inlineStr"><is><t>${escapeXml(text)}</t></is></c>`;
}

export function numberCell(address: string, value: number | string, styleIndex = 0): string {
  const style = styleIndex > 0 ? ` s="${styleIndex}"` : "";
  return `<c r="${address}"${style}><v>${escapeXml(String(value))}</v></c>`;
}

export interface XlsxSheetSpec {
  name: string;
  xml: string;
}

export interface XlsxWorkbookSpec {
  sheets: XlsxSheetSpec[];
  stylesXml?: string;
  sharedStringsXml?: string;
  extraParts?: Record<string, string>;
  extraOverrides?: string[];
  /** Keyed by zero-based sheet index. */
  sheetRels?: Record<number, string>;
}

export async function buildWorkbook(spec: XlsxWorkbookSpec): Promise<Uint8Array> {
  const overrides = [
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    ...spec.sheets.map(
      (_, index) =>
        `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ),
  ];
  if (spec.stylesXml) {
    overrides.push(
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    );
  }
  if (spec.sharedStringsXml) {
    overrides.push(
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>',
    );
  }
  if (spec.extraOverrides) overrides.push(...spec.extraOverrides);

  const sheets = spec.sheets
    .map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join("");
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheets}</sheets>
</workbook>`;

  const relationships = spec.sheets.map(
    (_, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  );
  let nextId = spec.sheets.length + 1;
  if (spec.stylesXml) {
    relationships.push(
      `<Relationship Id="rId${nextId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    );
    nextId += 1;
  }
  if (spec.sharedStringsXml) {
    relationships.push(
      `<Relationship Id="rId${nextId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`,
    );
  }

  const parts: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${overrides.join("")}
</Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    "xl/workbook.xml": workbook,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${relationships.join("")}
</Relationships>`,
  };

  spec.sheets.forEach((sheet, index) => {
    parts[`xl/worksheets/sheet${index + 1}.xml`] = sheet.xml;
    const rels = spec.sheetRels?.[index];
    if (rels) parts[`xl/worksheets/_rels/sheet${index + 1}.xml.rels`] = rels;
  });
  if (spec.stylesXml) parts["xl/styles.xml"] = spec.stylesXml;
  if (spec.sharedStringsXml) parts["xl/sharedStrings.xml"] = spec.sharedStringsXml;
  Object.assign(parts, spec.extraParts ?? {});
  return packParts(parts);
}

function relationshipsXml(entries: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${entries.join("")}
</Relationships>`;
}

function drawingXml(count: number): string {
  const anchors = Array.from({ length: count }, (_, index) => {
    const fromRow = index * 15;
    return `<xdr:twoCellAnchor>
  <xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
  <xdr:to><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${fromRow + 10}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
  <xdr:graphicFrame macro="">
    <xdr:nvGraphicFramePr><xdr:cNvPr id="${index + 2}" name="Chart ${index + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>
    <xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>
    <a:graphic>
      <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
        <c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId${index + 1}"/>
      </a:graphicData>
    </a:graphic>
  </xdr:graphicFrame>
  <xdr:clientData/>
</xdr:twoCellAnchor>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${anchors}</xdr:wsDr>`;
}

export async function buildChartWorkbook(chartXmls: string[]): Promise<Uint8Array> {
  const extraParts: Record<string, string> = {};
  const extraOverrides = [
    '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>',
  ];
  chartXmls.forEach((xml, index) => {
    const chartNumber = index + 1;
    extraParts[`xl/charts/chart${chartNumber}.xml`] = xml;
    extraOverrides.push(
      `<Override PartName="/xl/charts/chart${chartNumber}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
    );
  });
  extraParts["xl/drawings/drawing1.xml"] = drawingXml(chartXmls.length);
  extraParts["xl/drawings/_rels/drawing1.xml.rels"] = relationshipsXml(
    chartXmls.map(
      (_, index) =>
        `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${index + 1}.xml"/>`,
    ),
  );
  const sheet = worksheetXml(
    `<dimension ref="A1:B3"/><sheetFormatPr defaultRowHeight="15"/><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>分类</t></is></c><c r="B1" t="inlineStr"><is><t>数值</t></is></c></row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>A</t></is></c><c r="B2"><v>1</v></c></row>
      <row r="3"><c r="A3" t="inlineStr"><is><t>B</t></is></c><c r="B3"><v>2</v></c></row>
    </sheetData><drawing r:id="rId1"/>`,
  );
  return buildWorkbook({
    sheets: [{ name: "图表", xml: sheet }],
    extraParts,
    extraOverrides,
    sheetRels: {
      0: relationshipsXml([
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>',
      ]),
    },
  });
}

function richTitle(text: string): string {
  return `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escapeXml(text)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
}

function axisTitle(text: string | null | undefined): string {
  return text ? richTitle(text) : "";
}

export interface SeriesNameRef {
  formula?: string | null;
  cache?: string[];
}

export interface SeriesFixture {
  name?: string | null;
  nameRef?: SeriesNameRef;
}

function seriesNameXml(series: SeriesFixture): string {
  if (series.nameRef) {
    const cache = series.nameRef.cache ?? [];
    const formula = series.nameRef.formula ? `<c:f>${escapeXml(series.nameRef.formula)}</c:f>` : "";
    const points = cache.map((value, index) => `<c:pt idx="${index}"><c:v>${escapeXml(value)}</c:v></c:pt>`).join("");
    const cacheXml =
      cache.length > 0
        ? `<c:strCache><c:ptCount val="${cache.length}"/>${points}</c:strCache>`
        : `<c:strCache><c:ptCount val="0"/></c:strCache>`;
    return `<c:tx><c:strRef>${formula}${cacheXml}</c:strRef></c:tx>`;
  }
  if (series.name === null || series.name === undefined) return "";
  if (series.name === "") return `<c:tx><c:v></c:v></c:tx>`;
  return `<c:tx><c:strRef><c:f>Sheet1!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeXml(series.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`;
}

function seriesXml(index: number, series: SeriesFixture): string {
  const tx = seriesNameXml(series);
  return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$3</c:f><c:strCache><c:ptCount val="2"/><c:pt idx="0"><c:v>A</c:v></c:pt><c:pt idx="1"><c:v>B</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Sheet1!$B$2:$B$3</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="1"><c:v>2</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>`;
}

function chartSpace(chart: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:date1904 val="0"/>
  <c:lang val="zh-CN"/>
  <c:roundedCorners val="0"/>
  ${chart}
  <c:printSettings><c:headerFooter/><c:pageMargins b="0.75" l="0.7" r="0.7" t="0.75" header="0.3" footer="0.3"/><c:pageSetup/></c:printSettings>
</c:chartSpace>`;
}

export interface AxisChartFixture {
  kind: "bar" | "line" | "area";
  title?: string | null;
  categoryTitle?: string | null;
  valueTitle?: string | null;
  legend?: boolean;
  series: SeriesFixture[];
}

export function axisChartXml(spec: AxisChartFixture): string {
  const series = spec.series.map((item, index) => seriesXml(index, item)).join("");
  const axIds = '<c:axId val="100"/><c:axId val="200"/>';
  let plot: string;
  if (spec.kind === "bar") {
    plot = `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}${axIds}</c:barChart>`;
  } else if (spec.kind === "line") {
    plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}${axIds}</c:lineChart>`;
  } else {
    plot = `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}${axIds}</c:areaChart>`;
  }
  const catAx = `<c:catAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>${axisTitle(spec.categoryTitle)}<c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="200"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`;
  const valAx = `<c:valAx><c:axId val="200"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/>${axisTitle(spec.valueTitle)}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="100"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const title = spec.title ? richTitle(spec.title) : "";
  const legend = spec.legend ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : "";
  return chartSpace(
    `<c:chart>${title}<c:autoTitleDeleted val="${title ? 0 : 1}"/><c:plotArea>${plot}${catAx}${valAx}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`,
  );
}

export interface ScatterChartFixture {
  title?: string | null;
  /** Title of the X value axis. */
  categoryTitle?: string | null;
  /** Title of the Y value axis. */
  valueTitle?: string | null;
  legend?: boolean;
  series: SeriesFixture[];
}

function scatterSeriesXml(index: number, series: SeriesFixture): string {
  const tx = seriesNameXml(series);
  const xVal = `<c:xVal><c:numRef><c:f>Sheet1!$A$2:$A$3</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="1"><c:v>2</c:v></c:pt></c:numCache></c:numRef></c:xVal>`;
  const yVal = `<c:yVal><c:numRef><c:f>Sheet1!$B$2:$B$3</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>3</c:v></c:pt><c:pt idx="1"><c:v>4</c:v></c:pt></c:numCache></c:numRef></c:yVal>`;
  return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}${xVal}${yVal}</c:ser>`;
}

export function scatterChartXml(spec: ScatterChartFixture): string {
  const series = spec.series.map((item, index) => scatterSeriesXml(index, item)).join("");
  const plot = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${series}<c:axId val="100"/><c:axId val="200"/></c:scatterChart>`;
  const xAxis = `<c:valAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>${axisTitle(spec.categoryTitle)}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="200"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>`;
  const yAxis = `<c:valAx><c:axId val="200"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/>${axisTitle(spec.valueTitle)}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="100"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>`;
  const title = spec.title ? richTitle(spec.title) : "";
  const legend = spec.legend ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : "";
  return chartSpace(
    `<c:chart>${title}<c:autoTitleDeleted val="${title ? 0 : 1}"/><c:plotArea>${plot}${xAxis}${yAxis}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`,
  );
}

export interface PieChartFixture {
  title?: string | null;
  legend?: boolean;
  series: SeriesFixture[];
}

export function pieChartXml(spec: PieChartFixture): string {
  const series = spec.series.map((item, index) => seriesXml(index, item)).join("");
  const title = spec.title ? richTitle(spec.title) : "";
  const legend = spec.legend ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : "";
  return chartSpace(
    `<c:chart>${title}<c:autoTitleDeleted val="${title ? 0 : 1}"/><c:plotArea><c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart></c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`,
  );
}
