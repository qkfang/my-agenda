const MAX_INLINE_BYTES = 10_000_000;

export interface InlineImage {
  contentId: string;
  type: string;
  size: number;
  /** The image in base64. */
  read(): Promise<string>;
}

/** Puts the images attached to an email into its HTML, where it refers to them as "cid:...". */
export async function embedImages(html: string, images: InlineImage[]): Promise<string> {
  const found = new Map<string, string>();
  let total = 0;
  for (const { contentId, type, size, read } of images) {
    const reference = `cid:${contentId.replace(/^<|>$/g, "")}`;
    if (!/^image\/[\w.+-]+$/i.test(type) || !html.includes(reference) || total + size > MAX_INLINE_BYTES) continue;
    total += size;
    found.set(reference, `data:${type};base64,${await read()}`);
  }
  return html.replace(/cid:[^"'\s)<>]+/g, (reference) => found.get(reference) ?? reference);
}
