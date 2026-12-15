/**
 * Validates that a navigation URL uses an explicit safe http(s) scheme before opening,
 * preventing javascript: / data: / vbscript: XSS from imported or untrusted bookmarks.
 */
export function sanitizeNavigableUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = trimmed.includes('://')
    ? trimmed
    : trimmed.includes(':') && !trimmed.startsWith('/')
      ? trimmed // Preserve explicit non-http schemes so URL() rejects them below
      : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function safeOpenUrl(raw: string, newTab = true): boolean {
  const safe = sanitizeNavigableUrl(raw);
  if (!safe) return false;
  if (newTab) {
    window.open(safe, '_blank', 'noopener,noreferrer');
  } else {
    window.location.href = safe;
  }
  return true;
}
