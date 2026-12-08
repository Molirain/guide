import type { SuggestionProvider } from '@/types';

let seq = 0;

interface JsonpOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export function jsonp<T = unknown>(
  buildUrl: (callbackName: string) => string,
  options: JsonpOptions = {},
): Promise<T> {
  const { timeoutMs = 4000, signal } = options;

  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const cbName = `__fg_jsonp_${Date.now()}_${++seq}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      if (timer) window.clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      delete (window as unknown as Record<string, unknown>)[cbName];
      script.remove();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('JSONP timeout'));
    }, timeoutMs);

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    (window as unknown as Record<string, (data: T) => void>)[cbName] = (data: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(data);
    };

    script.async = true;
    script.src = buildUrl(cbName);
    script.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('JSONP network error'));
    };

    document.head.appendChild(script);
  });
}

interface BingSuggestResponse {
  AS?: {
    Results?: Array<{
      Suggests?: Array<{ Txt?: string }>;
    }>;
  };
}

interface BaiduSuggestResponse {
  s?: string[];
}

export async function fetchSearchSuggestions(
  query: string,
  provider: SuggestionProvider,
  signal?: AbortSignal,
): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  try {
    if (provider === 'baidu') {
      const data = await jsonp<BaiduSuggestResponse>(
        (cb) =>
          `https://suggestion.baidu.com/su?wd=${encodeURIComponent(trimmed)}&cb=${encodeURIComponent(cb)}`,
        { signal },
      );
      return (data?.s || []).filter(Boolean).slice(0, 6);
    }

    // Bing JSONP suggestions
    const data = await jsonp<BingSuggestResponse>(
      (cb) =>
        `https://api.bing.com/qsonhs.aspx?type=cb&q=${encodeURIComponent(trimmed)}&cb=${encodeURIComponent(cb)}`,
      { signal },
    );
    const list: string[] = [];
    for (const group of data?.AS?.Results || []) {
      for (const s of group.Suggests || []) {
        if (s.Txt && !list.includes(s.Txt)) {
          list.push(s.Txt);
        }
      }
    }
    return list.slice(0, 6);
  } catch {
    return [];
  }
}
