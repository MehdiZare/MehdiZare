/**
 * Markdown is opt-in. Media ranges such as text/* still accept HTML, and a
 * browser that prefers HTML should keep receiving the normal page.
 */
export function prefersMarkdown(accept: string | null): boolean {
  const qualities = new Map<string, number>();

  for (const range of accept?.split(",") ?? []) {
    const [mediaType, ...parameters] = range.trim().toLowerCase().split(";");
    const type = mediaType.trim();
    const weight = parameters
      .map((parameter) => parameter.trim())
      .find((parameter) => /^q\s*=/.test(parameter))
      ?.replace(/^q\s*=\s*/, "");
    const quality = weight === undefined
      ? 1
      : /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(weight) ? Number(weight) : 0;

    qualities.set(type, Math.max(qualities.get(type) ?? 0, quality));
  }

  const markdown = qualities.get("text/markdown") ?? 0;
  const html = qualities.get("text/html") ?? qualities.get("text/*") ?? qualities.get("*/*") ?? 0;
  return markdown > html;
}
