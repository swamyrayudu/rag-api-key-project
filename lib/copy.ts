/**
 * Copies a text that is still being loaded. Call it directly in the click: Safari does not allow copying later.
 * Returns false when the browser refused.
 */
export async function copyWhenReady(text: Promise<string>): Promise<boolean> {
  try {
    const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
    blob.catch(() => undefined); // the caller deals with a failed request
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
    return true;
  } catch {
    return false;
  }
}
