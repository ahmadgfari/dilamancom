export class MalformedOutputError extends Error {
  constructor(public readonly raw: string) {
    super("Web Builder returned no parseable HTML document");
  }
}

export function extractHtml(raw: string): string {
  const fence = raw.match(/```html\s*\n([\s\S]*?)```/);
  if (fence) return fence[1].trim();
  const start = raw.search(/<!DOCTYPE html>|<html[\s>]/i);
  const end = raw.lastIndexOf("</html>");
  if (start !== -1 && end !== -1) return raw.slice(start, end + "</html>".length).trim();
  throw new MalformedOutputError(raw);
}
