import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { ApiError, api, setApiToken } from '@/lib/api';
import { applyAppearanceConfig } from '@/lib/appearance';
import {
  DEFAULT_APP_CONFIG,
  type AppConfig,
  type AuthStatus,
  type BingWallpaper,
  type Bookmark,
  type BookmarkReorderItem,
  type Countdown,
  type ExportBundle,
  type Plan,
  type PlanCategory,
  type TelemetryBroadcast,
  type Todo,
  type Wallpaper,
} from '@/types';

export interface BookmarkModalState {
  open: boolean;
  tab: 'bookmark' | 'countdown';
  editingBookmark: Bookmark | null;
  defaultParentId: string | null;
}

export interface PlannerModalState {
  open: boolean;
  editingPlan: Plan | null;
  defaultCategory: PlanCategory;
}

interface AppState {
  // Persisted SWR snapshot (0ms cold start)
  config: AppConfig;
  bookmarks: Bookmark[];
  todos: Todo[];
  countdowns: Countdown[];
  plans: Plan[];
  bingWallpapers: BingWallpaper[];
  localWallpapers: Wallpaper[];
  authToken: string;
  dataRevision: number;
  bootstrapETag: string;
  lastSyncedAt: number;

  // Ephemeral runtime state
  authStatus: AuthStatus;
  bingHasMore: boolean;
  appUpdateAvailable: boolean;
  telemetry: TelemetryBroadcast | null;
  telemetryConnected: boolean;
  zenMode: boolean;
  openFolderId: string | null;
  telemetryModalOpen: boolean;
  settingsOpen: boolean;
  authModalOpen: boolean;
  bookmarkModal: BookmarkModalState;
  plannerModal: PlannerModalState;
  toast: { id: number; text: string; tone: 'info' | 'error' | 'success' } | null;

  // Actions
  showToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
  clearToast: () => void;
  setAppUpdateAvailable: (available: boolean) => void;
  hydrateFromServer: (force?: boolean) => Promise<void>;
  refreshBingWallpapers: (force?: boolean, more?: boolean) => Promise<void>;

  // Auth
  loginAdmin: (password: string) => Promise<boolean>;
  logoutAdmin: () => Promise<void>;

  // Config
  setConfigLocal: (updater: (prev: AppConfig) => AppConfig) => void;
  saveConfig: (next: AppConfig) => Promise<void>;
  exportBackup: () => Promise<ExportBundle | null>;
  importBackup: (bundle: ExportBundle) => Promise<boolean>;

  // Bookmarks
  createBookmark: (payload: Partial<Bookmark>) => Promise<Bookmark | null>;
  updateBookmark: (id: string, payload: Partial<Bookmark>) => Promise<Bookmark | null>;
  deleteBookmark: (id: string, deleteChildren?: boolean) => Promise<boolean>;
  reorderBookmarks: (nextBookmarks: Bookmark[], items: BookmarkReorderItem[]) => Promise<void>;

  // Todos & Notes
  createTodo: (payload: Partial<Todo>) => Promise<Todo | null>;
  updateTodo: (id: string, payload: Partial<Todo>) => Promise<Todo | null>;
  deleteTodo: (id: string) => Promise<boolean>;

  // Countdowns
  createCountdown: (payload: Partial<Countdown>) => Promise<Countdown | null>;
  updateCountdown: (id: string, payload: Partial<Countdown>) => Promise<Countdown | null>;
  deleteCountdown: (id: string) => Promise<boolean>;

  // Planner Events
  createPlan: (payload: Partial<Plan>) => Promise<Plan | null>;
  updatePlan: (id: string, payload: Partial<Plan>) => Promise<Plan | null>;
  deletePlan: (id: string) => Promise<boolean>;
  clearCompletedPlans: () => Promise<boolean>;

  // Wallpapers
  uploadWallpaper: (file: File) => Promise<Wallpaper | null>;
  favoriteBingWallpaper: (wp: BingWallpaper) => Promise<Wallpaper | null>;
  deleteWallpaper: (id: string) => Promise<boolean>;

  // Telemetry
  setTelemetry: (snap: TelemetryBroadcast) => void;
  setTelemetryConnected: (connected: boolean) => void;

  // UI Overlays
  toggleZenMode: () => void;
  setZenMode: (v: boolean) => void;
  setOpenFolderId: (id: string | null) => void;
  setTelemetryModalOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setAuthModalOpen: (open: boolean) => void;
  openBookmarkModal: (opts?: Partial<BookmarkModalState>) => void;
  closeBookmarkModal: () => void;
  openPlannerModal: (plan?: Plan | null, defaultCategory?: PlanCategory) => void;
  closePlannerModal: () => void;
  closeTopOverlay: () => boolean;
}

let toastSeq = 0;
let hydrateInFlight: Promise<void> | null = null;

function mergeConfig(incoming: Partial<AppConfig> | undefined): AppConfig {
  if (!incoming) return DEFAULT_APP_CONFIG;
  return {
    site_title: incoming.site_title?.trim() || DEFAULT_APP_CONFIG.site_title,
    theme: incoming.theme || DEFAULT_APP_CONFIG.theme,
    wallpaper: { ...DEFAULT_APP_CONFIG.wallpaper, ...(incoming.wallpaper || {}) },
    card: { ...DEFAULT_APP_CONFIG.card, ...(incoming.card || {}) },
    search: {
      ...DEFAULT_APP_CONFIG.search,
      ...(incoming.search || {}),
      engines: incoming.search?.engines?.length ? incoming.search.engines : DEFAULT_APP_CONFIG.search.engines,
      bangs: incoming.search?.bangs ? incoming.search.bangs : DEFAULT_APP_CONFIG.search.bangs,
    },
    weather: { ...DEFAULT_APP_CONFIG.weather, ...(incoming.weather || {}) },
    widgets: { ...DEFAULT_APP_CONFIG.widgets, ...(incoming.widgets || {}) },
    favicon_allow_hosts: Array.isArray(incoming.favicon_allow_hosts) ? incoming.favicon_allow_hosts : [],
  };
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => {
      const handleMutationError = (err: unknown, fallbackMsg: string) => {
        if (err instanceof ApiError && err.status === 401) {
          set({ authModalOpen: true });
          get().showToast('当前为只读模式，请先验证管理员密码解锁', 'error');
          return;
        }
        const msg = err instanceof Error ? err.message : fallbackMsg;
        get().showToast(msg || fallbackMsg, 'error');
      };

      return {
        config: DEFAULT_APP_CONFIG,
        bookmarks: [],
        todos: [],
        countdowns: [],
        plans: [],
        bingWallpapers: [],
        localWallpapers: [],
        authToken: '',
        dataRevision: 0,
        bootstrapETag: '',
        lastSyncedAt: 0,

        authStatus: { auth_required: false, authenticated: true, mode: 'passwordless' },
        bingHasMore: true,
        appUpdateAvailable: false,
        telemetry: null,
        telemetryConnected: false,
        zenMode: false,
        openFolderId: null,
        telemetryModalOpen: false,
        settingsOpen: false,
        authModalOpen: false,
        bookmarkModal: {
          open: false,
          tab: 'bookmark',
          editingBookmark: null,
          defaultParentId: null,
        },
        plannerModal: {
          open: false,
          editingPlan: null,
          defaultCategory: 'task',
        },
        toast: null,

        showToast: (text, tone = 'info') => {
          const id = ++toastSeq;
          set({ toast: { id, text, tone } });
          window.setTimeout(() => {
            if (get().toast?.id === id) {
              set({ toast: null });
            }
          }, 3200);
        },

        clearToast: () => set({ toast: null }),
        setAppUpdateAvailable: (available) => set({ appUpdateAvailable: available }),

        hydrateFromServer: async (force = false) => {
          if (hydrateInFlight && !force) {
            return hydrateInFlight;
          }

          const run = async () => {
            const token = get().authToken;
            if (token) setApiToken(token);

            try {
              const etagToSend = force ? undefined : get().bootstrapETag || undefined;
              const boot = await api.getBootstrap(etagToSend);
              if (boot.notModified) {
                set({
                  bootstrapETag: boot.etag || get().bootstrapETag,
                  lastSyncedAt: Date.now(),
                });
                return;
              }

              const payload = boot.data;
              const merged = mergeConfig(payload.config);
              applyAppearanceConfig(merged);

              const nextAuth = payload.auth_status;
              const lockedPrivate = Boolean(nextAuth?.private_mode && !nextAuth?.authenticated);

              set((prev) => ({
                authStatus: nextAuth ?? prev.authStatus,
                authModalOpen: lockedPrivate ? true : prev.authModalOpen,
                config: merged,
                bookmarks: payload.bookmarks ?? prev.bookmarks,
                todos: payload.todos ?? prev.todos,
                countdowns: payload.countdowns ?? prev.countdowns,
                plans: payload.plans ?? prev.plans,
                localWallpapers: payload.wallpapers ?? prev.localWallpapers,
                bingWallpapers:
                  payload.bing_wallpapers && payload.bing_wallpapers.length > 0
                    ? payload.bing_wallpapers
                    : lockedPrivate
                      ? []
                      : prev.bingWallpapers,
                bingHasMore:
                  typeof payload.bing_has_more === 'boolean' ? payload.bing_has_more : prev.bingHasMore,
                dataRevision: payload.revision ?? prev.dataRevision,
                bootstrapETag: lockedPrivate ? '' : boot.etag,
                lastSyncedAt: Date.now(),
              }));
              return;
            } catch (err) {
              // Fall back gracefully to legacy endpoints only if talking to an older server lacking /bootstrap.
              if (!(err instanceof ApiError && err.status === 404)) {
                return;
              }
            }

            const [authRes, cfgRes, bmRes, todoRes, cdRes, planRes, bingRes, wpRes] = await Promise.allSettled([
              api.getAuthStatus(),
              api.getConfig(),
              api.listBookmarks(),
              api.listTodos(),
              api.listCountdowns(),
              api.listPlans(),
              api.listBingWallpapers(false),
              api.listWallpapers(),
            ]);

            if (authRes.status === 'fulfilled') {
              set({ authStatus: authRes.value });
            }
            if (cfgRes.status === 'fulfilled') {
              const merged = mergeConfig(cfgRes.value);
              set({ config: merged });
              applyAppearanceConfig(merged);
            }
            if (bmRes.status === 'fulfilled') {
              set({ bookmarks: bmRes.value });
            }
            if (todoRes.status === 'fulfilled') {
              set({ todos: todoRes.value });
            }
            if (cdRes.status === 'fulfilled') {
              set({ countdowns: cdRes.value });
            }
            if (planRes.status === 'fulfilled') {
              set({ plans: planRes.value });
            }
            if (bingRes.status === 'fulfilled' && bingRes.value.items?.length) {
              set({
                bingWallpapers: bingRes.value.items,
                bingHasMore: bingRes.value.has_more ?? true,
              });
            }
            if (wpRes.status === 'fulfilled') {
              set({ localWallpapers: wpRes.value });
            }
            set({ lastSyncedAt: Date.now() });
          };

          const p = run().finally(() => {
            if (hydrateInFlight === p) {
              hydrateInFlight = null;
            }
          });
          hydrateInFlight = p;
          return p;
        },

        refreshBingWallpapers: async (force = false, more = false) => {
          try {
            const res = await api.listBingWallpapers(force, more);
            if (res.items?.length) {
              set({
                bingWallpapers: res.items,
                bingHasMore: res.has_more ?? false,
              });
            }
          } catch (err) {
            handleMutationError(err, '获取 Bing 壁纸失败');
          }
        },

        loginAdmin: async (password) => {
          try {
            const res = await api.login(password);
            setApiToken(res.token);
            set((prev) => ({
              authToken: res.token,
              authStatus: {
                auth_required: true,
                authenticated: true,
                private_mode: prev.authStatus.private_mode,
                mode: 'password',
              },
              authModalOpen: false,
              bootstrapETag: '',
            }));
            get().showToast('已解锁管理员编辑权限', 'success');
            void get().hydrateFromServer(true);
            return true;
          } catch (err) {
            handleMutationError(err, '密码验证失败');
            return false;
          }
        },

        logoutAdmin: async () => {
          try {
            await api.logout();
          } catch {
            // Ignore logout transport errors.
          }
          setApiToken('');
          const status = await api.getAuthStatus().catch(() => ({
            auth_required: true,
            authenticated: false,
            mode: 'password' as const,
          }));
          set({ authToken: '', authStatus: status, bootstrapETag: '' });
          get().showToast('已退出管理员状态', 'info');
        },

        setConfigLocal: (updater) => {
          const next = updater(get().config);
          set({ config: next });
          applyAppearanceConfig(next);
        },

        saveConfig: async (next) => {
          const prev = get().config;
          set({ config: next });
          applyAppearanceConfig(next);
          try {
            const saved = mergeConfig(await api.updateConfig(next));
            set({ config: saved });
            applyAppearanceConfig(saved);
          } catch (err) {
            set({ config: prev });
            applyAppearanceConfig(prev);
            handleMutationError(err, '保存配置失败');
          }
        },

        exportBackup: async () => {
          try {
            return await api.exportAll();
          } catch (err) {
            handleMutationError(err, '导出配置失败');
            return null;
          }
        },

        importBackup: async (bundle) => {
          try {
            const res = await api.importAll(bundle);
            const merged = mergeConfig(res.config);
            set({
              config: merged,
              bookmarks: res.bookmarks || [],
              todos: res.todos || [],
              countdowns: res.countdowns || [],
              plans: res.plans || [],
            });
            applyAppearanceConfig(merged);
            get().showToast('备份数据已导入并同步', 'success');
            return true;
          } catch (err) {
            handleMutationError(err, '导入配置失败');
            return false;
          }
        },

        createBookmark: async (payload) => {
          try {
            const created = await api.createBookmark(payload);
            set({ bookmarks: [...get().bookmarks, created] });
            return created;
          } catch (err) {
            handleMutationError(err, '创建书签失败');
            return null;
          }
        },

        updateBookmark: async (id, payload) => {
          try {
            const updated = await api.updateBookmark(id, payload);
            set({
              bookmarks: get().bookmarks.map((b) => (b.id === id ? updated : b)),
            });
            return updated;
          } catch (err) {
            handleMutationError(err, '更新书签失败');
            return null;
          }
        },

        deleteBookmark: async (id, deleteChildren = false) => {
          try {
            await api.deleteBookmark(id, deleteChildren);
            const next = get().bookmarks
              .filter((b) => b.id !== id && !(deleteChildren && b.parent_id === id))
              .map((b) => (!deleteChildren && b.parent_id === id ? { ...b, parent_id: null } : b));
            set({
              bookmarks: next,
              openFolderId: get().openFolderId === id ? null : get().openFolderId,
            });
            return true;
          } catch (err) {
            handleMutationError(err, '删除书签失败');
            return false;
          }
        },

        reorderBookmarks: async (nextBookmarks, items) => {
          const prev = get().bookmarks;
          set({ bookmarks: nextBookmarks });
          try {
            const persisted = await api.reorderBookmarks(items);
            set({ bookmarks: persisted });
          } catch (err) {
            set({ bookmarks: prev });
            handleMutationError(err, '保存书签排序失败');
          }
        },

        createTodo: async (payload) => {
          try {
            const created = await api.createTodo(payload);
            set({ todos: [created, ...get().todos] });
            return created;
          } catch (err) {
            handleMutationError(err, '创建待办失败');
            return null;
          }
        },

        updateTodo: async (id, payload) => {
          const prev = get().todos;
          set({
            todos: prev.map((t) => (t.id === id ? { ...t, ...payload } : t)),
          });
          try {
            const updated = await api.updateTodo(id, payload);
            set({ todos: get().todos.map((t) => (t.id === id ? updated : t)) });
            return updated;
          } catch (err) {
            set({ todos: prev });
            handleMutationError(err, '更新待办失败');
            return null;
          }
        },

        deleteTodo: async (id) => {
          const prev = get().todos;
          set({ todos: prev.filter((t) => t.id !== id) });
          try {
            await api.deleteTodo(id);
            return true;
          } catch (err) {
            set({ todos: prev });
            handleMutationError(err, '删除待办失败');
            return false;
          }
        },

        createCountdown: async (payload) => {
          try {
            const created = await api.createCountdown(payload);
            const list = await api.listCountdowns();
            set({ countdowns: list });
            return created;
          } catch (err) {
            handleMutationError(err, '创建倒计时失败');
            return null;
          }
        },

        updateCountdown: async (id, payload) => {
          try {
            const updated = await api.updateCountdown(id, payload);
            const list = await api.listCountdowns();
            set({ countdowns: list });
            return updated;
          } catch (err) {
            handleMutationError(err, '更新倒计时失败');
            return null;
          }
        },

        deleteCountdown: async (id) => {
          try {
            await api.deleteCountdown(id);
            set({ countdowns: get().countdowns.filter((c) => c.id !== id) });
            return true;
          } catch (err) {
            handleMutationError(err, '删除倒计时失败');
            return false;
          }
        },

        createPlan: async (payload) => {
          try {
            const created = await api.createPlan(payload);
            set({ plans: [...get().plans, created] });
            return created;
          } catch (err) {
            handleMutationError(err, '创建计划事件失败');
            return null;
          }
        },

        updatePlan: async (id, payload) => {
          const prev = get().plans;
          const nowSec = Math.floor(Date.now() / 1000);
          set({
            plans: prev.map((p) => {
              if (p.id !== id) return p;
              const nextCompleted = payload.completed ?? p.completed;
              const nextCompletedAt =
                payload.completed !== undefined
                  ? payload.completed
                    ? p.completed_at || nowSec
                    : 0
                  : p.completed_at;
              const nextDueDate = payload.due_date !== undefined ? payload.due_date : p.due_date;
              const nextDueTime =
                nextDueDate === ''
                  ? ''
                  : payload.due_time !== undefined
                    ? payload.due_time
                    : p.due_time;
              return {
                ...p,
                ...payload,
                due_date: nextDueDate,
                due_time: nextDueTime,
                completed: nextCompleted,
                completed_at: nextCompletedAt,
              };
            }),
          });
          try {
            const updated = await api.updatePlan(id, payload);
            set((state) => ({
              plans: state.plans.map((p) => (p.id === id ? updated : p)),
              plannerModal:
                state.plannerModal.editingPlan?.id === id
                  ? { ...state.plannerModal, editingPlan: updated }
                  : state.plannerModal,
            }));
            return updated;
          } catch (err) {
            set({ plans: prev });
            handleMutationError(err, '更新计划事件失败');
            return null;
          }
        },

        deletePlan: async (id) => {
          const prev = get().plans;
          set((state) => ({
            plans: state.plans.filter((p) => p.id !== id),
            plannerModal:
              state.plannerModal.editingPlan?.id === id
                ? { open: false, editingPlan: null, defaultCategory: 'task' }
                : state.plannerModal,
          }));
          try {
            await api.deletePlan(id);
            return true;
          } catch (err) {
            set({ plans: prev });
            handleMutationError(err, '删除计划事件失败');
            return false;
          }
        },

        clearCompletedPlans: async () => {
          const prev = get().plans;
          set({ plans: prev.filter((p) => !p.completed) });
          try {
            const res = await api.clearCompletedPlans();
            if (res.deleted_count > 0) {
              get().showToast(`已清理 ${res.deleted_count} 条已完成计划`, 'info');
            }
            return true;
          } catch (err) {
            set({ plans: prev });
            handleMutationError(err, '清理已完成计划失败');
            return false;
          }
        },

        uploadWallpaper: async (file) => {
          try {
            const wp = await api.uploadWallpaper(file);
            set({ localWallpapers: [wp, ...get().localWallpapers] });
            const nextCfg: AppConfig = {
              ...get().config,
              wallpaper: {
                ...get().config.wallpaper,
                mode: 'custom',
                bing_auto_rotate: false,
                selected_url: wp.url,
                selected_id: wp.id,
              },
            };
            await get().saveConfig(nextCfg);
            get().showToast('自定义壁纸已上传并应用', 'success');
            return wp;
          } catch (err) {
            handleMutationError(err, '上传壁纸失败');
            return null;
          }
        },

        favoriteBingWallpaper: async (wp) => {
          try {
            const saved = await api.favoriteBingWallpaper(wp);
            const existing = get().localWallpapers;
            const already = existing.some((w) => w.id === saved.id);
            set({
              localWallpapers: already
                ? existing.map((w) => (w.id === saved.id ? saved : w))
                : [saved, ...existing],
            });
            get().showToast(already ? '该 Bing 壁纸已在本地收藏列表中' : '已收藏到本地 Bing 壁纸库', 'success');
            return saved;
          } catch (err) {
            handleMutationError(err, '收藏 Bing 壁纸失败');
            return null;
          }
        },

        deleteWallpaper: async (id) => {
          try {
            await api.deleteWallpaper(id);
            const remaining = get().localWallpapers.filter((w) => w.id !== id);
            set({ localWallpapers: remaining });
            if (get().config.wallpaper.selected_id === id) {
              const nextCfg: AppConfig = {
                ...get().config,
                wallpaper: {
                  ...get().config.wallpaper,
                  mode: 'bing',
                  bing_auto_rotate: true,
                  selected_id: '',
                  selected_url: '',
                },
              };
              await get().saveConfig(nextCfg);
            }
            get().showToast('已删除本地壁纸', 'info');
            return true;
          } catch (err) {
            handleMutationError(err, '删除壁纸失败');
            return false;
          }
        },

        setTelemetry: (snap) => set({ telemetry: snap }),
        setTelemetryConnected: (connected) => set({ telemetryConnected: connected }),

        toggleZenMode: () => set({ zenMode: !get().zenMode }),
        setZenMode: (v) => set({ zenMode: v }),
        setOpenFolderId: (id) => set({ openFolderId: id }),
        setTelemetryModalOpen: (open) => set({ telemetryModalOpen: open }),
        setSettingsOpen: (open) => set({ settingsOpen: open }),
        setAuthModalOpen: (open) => set({ authModalOpen: open }),

        openBookmarkModal: (opts = {}) =>
          set({
            bookmarkModal: {
              open: true,
              tab: opts.tab ?? 'bookmark',
              editingBookmark: opts.editingBookmark ?? null,
              defaultParentId: opts.defaultParentId ?? null,
            },
          }),

        closeBookmarkModal: () =>
          set({
            bookmarkModal: {
              open: false,
              tab: 'bookmark',
              editingBookmark: null,
              defaultParentId: null,
            },
          }),

        openPlannerModal: (plan = null, defaultCategory: PlanCategory = 'task') =>
          set({
            plannerModal: {
              open: true,
              editingPlan: plan,
              defaultCategory,
            },
          }),

        closePlannerModal: () =>
          set({
            plannerModal: {
              open: false,
              editingPlan: null,
              defaultCategory: 'task',
            },
          }),

        closeTopOverlay: () => {
          const s = get();
          if (s.authModalOpen) {
            set({ authModalOpen: false });
            return true;
          }
          if (s.plannerModal.open) {
            s.closePlannerModal();
            return true;
          }
          if (s.bookmarkModal.open) {
            s.closeBookmarkModal();
            return true;
          }
          if (s.telemetryModalOpen) {
            set({ telemetryModalOpen: false });
            return true;
          }
          if (s.openFolderId) {
            set({ openFolderId: null });
            return true;
          }
          if (s.settingsOpen) {
            set({ settingsOpen: false });
            return true;
          }
          return false;
        },
      };
    },
    {
      name: 'focusguide:store:v1',
      partialize: (state) => ({
        config: state.config,
        bookmarks: state.bookmarks,
        todos: state.todos,
        countdowns: state.countdowns,
        plans: state.plans,
        bingWallpapers: state.bingWallpapers,
        localWallpapers: state.localWallpapers,
        authToken: state.authToken,
        authStatus: state.authStatus,
        dataRevision: state.dataRevision,
        bootstrapETag: state.bootstrapETag,
        lastSyncedAt: state.lastSyncedAt,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          if (state.authToken) setApiToken(state.authToken);
          applyAppearanceConfig(mergeConfig(state.config));
        }
      },
    },
  ),
);
