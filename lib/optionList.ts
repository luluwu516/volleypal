/**
 * The lunch / drink lists are stored as text, one option per line:
 * "Name" or "Name | https://url". Shared by the settings editor and the
 * home page.
 */
export interface Option {
  name: string;
  url: string;
}

/** Only http(s) addresses become links (no javascript:, data:, or relative). */
export function isHttpUrl(s: string): boolean {
  return /^https?:\/\/[^\s/]+/i.test(s);
}

export function parseOptions(raw: string): Option[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, ...rest] = line.split("|");
      const url = rest.join("|").trim();
      // Text after "|" that isn't a web address is part of the name
      // ("Pizza | Hut"), shown as plain text rather than a broken link.
      return isHttpUrl(url) ? { name: name.trim(), url } : { name: line, url: "" };
    });
}

export function serializeOptions(options: Option[]): string {
  return options
    .map((o) => (o.url ? `${o.name} | ${o.url}` : o.name))
    .join("\n");
}
