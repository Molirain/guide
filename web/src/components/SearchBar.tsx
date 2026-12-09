import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Bookmark as BookmarkIcon, CornerDownLeft, Folder, Globe, Search, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { fetchSearchSuggestions } from '@/lib/jsonp';
import type { Bookmark, SearchBang } from '@/types';

interface SearchBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
}

type DropdownEntry =
  | { kind: 'suggestion'; text: string }
  | { kind: 'bookmark'; bookmark: Bookmark };

function EngineBadgeIcon({ engineId }: { engineId: string }) {
  if (engineId === 'google') {
    return (
      <span
        className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-semibold fg-mono"
        style={{
          backgroundColor: 'var(--fg-primary-tint)',
          color: 'var(--fg-primary)',
        }}
      >
        G
      </span>
    );
  }
  if (engineId === 'bing') {
    return (
      <span
        className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-semibold fg-mono"
        style={{
          backgroundColor: 'var(--fg-primary-tint)',
          color: 'var(--fg-primary)',
        }}
      >
        B
      </span>
    );
  }
  return <Globe className="w-4 h-4" style={{ color: 'var(--fg-primary)' }} />;
}

export function SearchBar({ inputRef }: SearchBarProps) {
  const config = useAppStore((s) => s.config);
  const saveConfig = useAppStore((s) => s.saveConfig);
  const bookmarks = useAppStore((s) => s.bookmarks);
  const setOpenFolderId = useAppStore((s) => s.setOpenFolderId);

  const [query, setQuery] = useState('');
  const [activeBang, setActiveBang] = useState<SearchBang | null>(null);
  const [bookmarkMode, setBookmarkMode] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [focused, setFocused] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);

  const currentEngine = useMemo(() => {
    const engines = config.search.engines;
    return engines.find((e) => e.id === config.search.default_engine) || engines[0] || {
      id: 'bing',
      name: 'Bing',
      url_template: 'https://www.bing.com/search?q=%s',
    };
  }, [config.search.default_engine, config.search.engines]);

  // Close dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Debounced JSONP suggestions (150ms)
  useEffect(() => {
    if (bookmarkMode || !config.search.show_suggestions || !query.trim()) {
      setSuggestions([]);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const list = await fetchSearchSuggestions(
        query,
        config.search.suggestion_provider || 'bing',
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setSuggestions(list);
        setSelectedIdx(-1);
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, bookmarkMode, config.search.show_suggestions, config.search.suggestion_provider]);

  // Fuzzy filter local bookmarks in `@ ` mode
  const filteredBookmarks = useMemo(() => {
    if (!bookmarkMode) return [];
    const kw = query.trim().toLowerCase();
    const list = bookmarks.filter((b) => {
      if (!kw) return true;
      return b.title.toLowerCase().includes(kw) || b.url.toLowerCase().includes(kw);
    });
    return list.slice(0, 7);
  }, [bookmarkMode, query, bookmarks]);

  const entries: DropdownEntry[] = useMemo(() => {
    if (bookmarkMode) {
      return filteredBookmarks.map((bookmark) => ({ kind: 'bookmark', bookmark }));
    }
    const items: DropdownEntry[] = [];
    const trimmed = query.trim();
    if (activeBang && trimmed) {
      items.push({ kind: 'suggestion', text: trimmed });
    }
    for (const text of suggestions) {
      if (!activeBang || text.toLowerCase() !== trimmed.toLowerCase()) {
        items.push({ kind: 'suggestion', text });
      }
    }
    return items.slice(0, 6);
  }, [bookmarkMode, filteredBookmarks, suggestions, activeBang, query]);

  const showDropdown = focused && (entries.length > 0 || (bookmarkMode && bookmarks.length > 0));

  const toggleDefaultEngine = () => {
    const engines = config.search.engines.length >= 2
      ? config.search.engines
      : [
          { id: 'bing', name: 'Bing', url_template: 'https://www.bing.com/search?q=%s' },
          { id: 'google', name: 'Google', url_template: 'https://www.google.com/search?q=%s' },
        ];
    const idx = engines.findIndex((e) => e.id === currentEngine.id);
    const nextEngine = engines[(idx + 1) % engines.length];
    void saveConfig({
      ...config,
      search: {
        ...config.search,
        default_engine: nextEngine.id,
      },
    });
  };

  const handleInputChange = (val: string) => {
    // Detect `@ ` prefix for instant local bookmark search
    if (!bookmarkMode && !activeBang && val === '@ ') {
      setBookmarkMode(true);
      setQuery('');
      setSelectedIdx(0);
      return;
    }

    // Detect registered Bang prefix + trailing space (e.g. `gh `, `bili `, `g `, `b `, `zh `)
    if (!bookmarkMode && !activeBang && val.endsWith(' ')) {
      const prefix = val.slice(0, -1).trim().toLowerCase();
      if (prefix) {
        const matched = config.search.bangs.find((b) => b.prefix.toLowerCase() === prefix);
        if (matched) {
          setActiveBang(matched);
          setQuery('');
          setSelectedIdx(-1);
          return;
        }
      }
    }

    setQuery(val);
    setSelectedIdx(-1);
  };

  const navigateToSearch = (rawTerm: string, newTab = true) => {
    const term = rawTerm.trim();
    if (!term) return;

    let dest = '';
    if (activeBang) {
      dest = activeBang.url_template.replace('%s', encodeURIComponent(term));
    } else if (/^https?:\/\/\S+$/i.test(term)) {
      dest = term;
    } else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(term)) {
      dest = `https://${term}`;
    } else {
      dest = currentEngine.url_template.replace('%s', encodeURIComponent(term));
    }

    setFocused(false);
    setQuery('');
    setSuggestions([]);
    setSelectedIdx(-1);

    if (newTab) {
      window.open(dest, '_blank', 'noopener,noreferrer');
    } else {
      window.location.href = dest;
    }
  };

  const openBookmarkEntry = (bm: Bookmark, newTab = true) => {
    setFocused(false);
    setBookmarkMode(false);
    setQuery('');
    if (bm.type === 'folder') {
      setOpenFolderId(bm.id);
      return;
    }
    if (newTab) {
      window.open(bm.url, '_blank', 'noopener,noreferrer');
    } else {
      window.location.href = bm.url;
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && query === '') {
      if (bookmarkMode) {
        e.preventDefault();
        setBookmarkMode(false);
        return;
      }
      if (activeBang) {
        e.preventDefault();
        setActiveBang(null);
        return;
      }
    }

    if (e.key === 'ArrowDown') {
      if (entries.length > 0) {
        e.preventDefault();
        setSelectedIdx((i) => (i + 1) % entries.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      if (entries.length > 0) {
        e.preventDefault();
        setSelectedIdx((i) => (i <= 0 ? entries.length - 1 : i - 1));
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      if (showDropdown) {
        setFocused(false);
      } else {
        inputRef.current?.blur();
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      // Default to opening in a new tab so FocusGuide stays open (Alt+Enter for same-tab navigation)
      const newTab = !e.altKey;
      if (selectedIdx >= 0 && selectedIdx < entries.length) {
        const picked = entries[selectedIdx];
        if (picked.kind === 'bookmark') {
          openBookmarkEntry(picked.bookmark, newTab);
        } else {
          navigateToSearch(picked.text, newTab);
        }
        return;
      }
      if (bookmarkMode) {
        if (filteredBookmarks.length > 0) {
          openBookmarkEntry(filteredBookmarks[0], newTab);
        }
        return;
      }
      navigateToSearch(query, newTab);
    }
  };

  return (
    <div ref={containerRef} className="w-full max-w-[600px] mx-auto relative z-30">
      {/* Main Frosted Pill Search Input */}
      <div
        className="fg-glass rounded-full px-3.5 py-2.5 flex items-center gap-2.5 transition-all"
        style={{
          borderColor: focused ? 'var(--fg-border-focus)' : 'var(--fg-border-subtle)',
        }}
      >
        {/* Engine Switcher */}
        <button
          type="button"
          onClick={toggleDefaultEngine}
          className="flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-full cursor-pointer transition-colors hover:bg-white/10 shrink-0"
          title={`当前搜索引擎：${currentEngine.name}（点击一键切换）`}
          aria-label={`切换搜索引擎，当前为 ${currentEngine.name}`}
        >
          <EngineBadgeIcon engineId={currentEngine.id} />
          <span className="text-[12px] font-medium hidden sm:inline" style={{ color: 'var(--fg-text-secondary)' }}>
            {currentEngine.name}
          </span>
        </button>

        {/* Active Bang Capsule Tag */}
        {activeBang && (
          <span
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] fg-mono font-medium shrink-0"
            style={{
              backgroundColor: 'var(--fg-primary-tint)',
              border: '1px solid var(--fg-border-focus)',
              color: 'var(--fg-primary)',
            }}
          >
            <span>{activeBang.prefix}</span>
            <span className="font-sans text-[11px] opacity-80">{activeBang.name}</span>
            <button
              type="button"
              onClick={() => setActiveBang(null)}
              className="ml-0.5 cursor-pointer opacity-75 hover:opacity-100"
              aria-label="取消快捷前缀"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        )}

        {/* Active @ Bookmark Mode Capsule */}
        {bookmarkMode && (
          <span
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-medium shrink-0"
            style={{
              backgroundColor: 'rgba(237, 191, 130, 0.18)',
              border: '1px solid rgba(237, 191, 130, 0.45)',
              color: 'var(--fg-tertiary)',
            }}
          >
            <BookmarkIcon className="w-3 h-3" />
            <span>书签直达</span>
            <button
              type="button"
              onClick={() => setBookmarkMode(false)}
              className="ml-0.5 cursor-pointer opacity-75 hover:opacity-100"
              aria-label="退出书签直达"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        )}

        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => setFocused(true)}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            bookmarkMode
              ? '输入关键词筛选已有书签，回车直达...'
              : activeBang
                ? `在 ${activeBang.name} 中搜索...`
                : '搜索网页、输入 gh / bili + 空格，或 @ + 空格直达书签...'
          }
          className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[14px] leading-5"
          style={{ color: 'var(--fg-text-strong)' }}
          aria-label="搜索输入框"
          autoComplete="off"
        />

        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10 shrink-0"
            style={{ color: 'var(--fg-text-muted)' }}
            aria-label="清空输入"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {!query && !activeBang && !bookmarkMode && (
          <span
            className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] fg-mono shrink-0 select-none"
            style={{
              backgroundColor: 'var(--fg-glass-nested-bg)',
              color: 'var(--fg-text-muted)',
              border: '1px solid var(--fg-border-subtle)',
            }}
          >
            / 聚焦
          </span>
        )}
      </div>

      {/* Translucent Glassmorphism Autocomplete & Bookmark Jump Dropdown */}
      {showDropdown && (
        <div
          className="fg-glass-modal fg-animate-fade absolute left-0 right-0 mt-2.5 rounded-2xl p-1.5 overflow-hidden"
          role="listbox"
        >
          {entries.length === 0 && bookmarkMode ? (
            <div className="px-3.5 py-3 text-[13px] text-center" style={{ color: 'var(--fg-text-muted)' }}>
              未匹配到相关书签
            </div>
          ) : (
            entries.map((entry, idx) => {
              const isSelected = idx === selectedIdx;
              if (entry.kind === 'bookmark') {
                const bm = entry.bookmark;
                return (
                  <button
                    key={bm.id}
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      openBookmarkEntry(bm, !e.altKey);
                    }}
                    className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left cursor-pointer transition-colors"
                    style={{
                      backgroundColor: isSelected ? 'var(--fg-primary-tint)' : 'transparent',
                      color: isSelected ? 'var(--fg-text-strong)' : 'var(--fg-text-primary)',
                    }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {bm.type === 'folder' ? (
                        <Folder className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-tertiary)' }} />
                      ) : (
                        <BookmarkIcon className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-primary)' }} />
                      )}
                      <span className="text-[14px] font-medium truncate">{bm.title}</span>
                      {bm.url && (
                        <span className="text-[12px] truncate" style={{ color: 'var(--fg-text-muted)' }}>
                          {bm.url.replace(/^https?:\/\//, '')}
                        </span>
                      )}
                    </div>
                    {isSelected && <CornerDownLeft className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-primary)' }} />}
                  </button>
                );
              }

              return (
                <button
                  key={`${entry.text}-${idx}`}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    navigateToSearch(entry.text, !e.altKey);
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left cursor-pointer transition-colors"
                  style={{
                    backgroundColor: isSelected ? 'var(--fg-primary-tint)' : 'transparent',
                    color: isSelected ? 'var(--fg-text-strong)' : 'var(--fg-text-primary)',
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Search
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: isSelected ? 'var(--fg-primary)' : 'var(--fg-text-muted)' }}
                    />
                    <span className="text-[14px] truncate">
                      {activeBang && (
                        <span className="fg-mono text-[12px] mr-1.5" style={{ color: 'var(--fg-primary)' }}>
                          [{activeBang.prefix}]
                        </span>
                      )}
                      {entry.text}
                    </span>
                  </div>
                  {isSelected && (
                    <CornerDownLeft className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-primary)' }} />
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
