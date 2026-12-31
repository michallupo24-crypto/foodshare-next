// Returns a path inside this site, or /board when returnUrl could lead anywhere else.
export function safeReturnUrl(raw: string | null): string {
  const fallback = "/board";
  const isLocalPath = (path: string) => /^\/(?!\/)/.test(path) && !/[\\\u0000-\u001f\u007f]/.test(path);
  if (!raw || !isLocalPath(raw)) return fallback;
  try {
    // any origin works for this check; a fixed one also works during server rendering
    const origin = "http://site.invalid";
    const url = new URL(raw, origin);
    const path = url.pathname + url.search + url.hash;
    // checked again after resolving: "/.//evil.com" becomes "//evil.com"
    if (url.origin !== origin || !isLocalPath(path) || /^\/(login|register)$/.test(url.pathname)) return fallback;
    return path;
  } catch {
    return fallback;
  }
}
