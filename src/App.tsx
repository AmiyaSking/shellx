import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Plus, SquareTerminal } from "lucide-react";
import { api, isTauri, type CloseAction } from "./lib/api";
import { readClipboardText, writeClipboardText } from "./lib/clipboard";
import { comboFromEvent, SHORTCUT_ACTIONS } from "./lib/hotkeys";
import {
  loadSettings,
  saveSettings,
  SETTINGS_EVENT,
  type AppSettings,
} from "./lib/settings";
import { applyTheme } from "./lib/theme";
import type {
  AccessClientImport,
  AuthPromptClosedEvent,
  AuthPromptEvent,
  Connection,
  ConnectionInput,
  McpServerInfo,
} from "./lib/types";
import { loadWorkspace, saveWorkspace } from "./lib/workspace";
import AccessClientImportDrawer from "./components/AccessClientImportDrawer";
import AuditWorkspace from "./components/AuditWorkspace";
import AppContextMenu, {
  type ContextMenuEntry,
} from "./components/AppContextMenu";
import AuthPromptDialog from "./components/AuthPromptDialog";
import CloseConfirmDialog from "./components/CloseConfirmDialog";
import ConfirmDialog from "./components/ConfirmDialog";
import ConnectionDrawer from "./components/ConnectionDrawer";
import ForwardDrawer from "./components/ForwardDrawer";
import McpClientConfigDrawer from "./components/McpClientConfigDrawer";
import McpMonitor from "./components/McpMonitor";
import McpPolicyDrawer from "./components/McpPolicyDrawer";
import SettingsDrawer from "./components/SettingsDrawer";
import SftpDrawer from "./components/SftpDrawer";
import SshConfigImportDrawer from "./components/SshConfigImportDrawer";
import TabBar, {
  type TerminalPaneState,
  type TerminalTab,
} from "./components/TabBar";
import TerminalPane from "./components/TerminalPane";
import AppRail from "./components/shell/AppRail";
import CommandPalette from "./components/shell/CommandPalette";
import ConnectionExplorer from "./components/shell/ConnectionExplorer";
import KeepMounted from "./components/shell/KeepMounted";
import StatusBar from "./components/shell/StatusBar";
import WindowResizeHandles from "./components/shell/WindowResizeHandles";
import { Button } from "./components/ui/button";
import { TooltipProvider } from "./components/ui/tooltip";

let tabSeq = 0;
let paneSeq = 0;
const newTabId = () => `tab_${Date.now().toString(36)}_${(++tabSeq).toString(36)}`;
const newPaneId = () => `pane_${Date.now().toString(36)}_${(++paneSeq).toString(36)}`;

function buildRestoredWorkspace(
  connections: Connection[],
): { tabs: TerminalTab[]; activeIndex: number } | null {
  const stored = loadWorkspace();
  if (!stored) return null;
  const knownConnections = new Set(
    connections.map((connection) => connection.id),
  );
  const tabs: TerminalTab[] = [];

  for (const storedTab of stored.tabs) {
    const panes: TerminalPaneState[] = [];
    const paneSizes: number[] = [];
    for (const storedPane of storedTab.panes) {
      if (!knownConnections.has(storedPane.connectionId)) continue;
      panes.push({
        id: newPaneId(),
        connectionId: storedPane.connectionId,
      });
      paneSizes.push(storedPane.size);
    }
    if (panes.length === 0) continue;
    const activePaneIndex = Math.min(
      Math.max(storedTab.activePaneIndex, 0),
      panes.length - 1,
    );
    tabs.push({
      id: newTabId(),
      panes,
      paneSizes,
      layout: storedTab.layout,
      activePaneId: panes[activePaneIndex].id,
      customTitle: storedTab.customTitle,
    });
  }

  if (tabs.length === 0) return null;
  return {
    tabs,
    activeIndex: Math.min(
      Math.max(stored.activeTabIndex, 0),
      tabs.length - 1,
    ),
  };
}

interface ContextMenuState {
  x: number;
  y: number;
  connection: Connection | null;
  editable: HTMLElement | null;
  selection: string;
}

export default function App() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditFilter, setAuditFilter] = useState("");
  const [mcpMonitorOpen, setMcpMonitorOpen] = useState(false);
  const [mcpPolicyOpen, setMcpPolicyOpen] = useState(false);
  const [mcpConfigOpen, setMcpConfigOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [accessClientOpen, setAccessClientOpen] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [sftpOpen, setSftpOpen] = useState(false);
  const [sftpInitialConnectionId, setSftpInitialConnectionId] = useState<
    string | null
  >(null);
  const [sftpAutoConnectRequest, setSftpAutoConnectRequest] = useState(0);
  const [sftpOpenRequest, setSftpOpenRequest] = useState(0);
  const [removedSftpConnectionId, setRemovedSftpConnectionId] = useState<
    string | null
  >(null);
  const [authPrompts, setAuthPrompts] = useState<AuthPromptEvent[]>([]);
  const [mcpInfo, setMcpInfo] = useState<McpServerInfo | null>(null);
  const [connectionEditor, setConnectionEditor] = useState<
    { mode: "create" } | { mode: "edit"; connection: Connection } | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Live session count while the window close confirmation is open. */
  const [closePrompt, setClosePrompt] = useState<number | null>(null);
  /** Connection awaiting a styled delete confirmation. */
  const [pendingDelete, setPendingDelete] = useState<Connection | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [startMinimizedReady, setStartMinimizedReady] = useState(!isTauri());
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const workspaceRestoredRef = useRef(false);
  const explorerBeforeWorkspace = useRef<boolean | null>(null);
  const tabsRef = useRef<TerminalTab[]>(tabs);

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    applyTheme(settings.theme);
  }, [settings.theme]);

  // The window close handler lives in Rust; keep its policy in sync with the
  // persisted setting instead of reading frontend state at close time.
  useEffect(() => {
    void api.setCloseBehavior(settings.closeBehavior).catch(() => undefined);
  }, [settings.closeBehavior]);

  // Rust owns startup visibility; hydrate a cleared webview cache before the
  // sync effect below can overwrite ui_state.json with the stale default.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void api
      .getStartMinimized()
      .then((value) => {
        if (cancelled || !value) return;
        setSettings((current) =>
          current.startMinimized ? current : { ...current, startMinimized: true },
        );
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setStartMinimizedReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!startMinimizedReady) return;
    void api.setStartMinimized(settings.startMinimized).catch(() => undefined);
  }, [settings.startMinimized, startMinimizedReady]);

  // Applies the audit retention window on launch and whenever it changes.
  useEffect(() => {
    void api.pruneAudit(settings.auditRetentionDays).catch(() => undefined);
  }, [settings.auditRetentionDays]);

  // Starts forwarding rules the user marked for auto-start; per-rule failures
  // stay visible in the forwarding drawer.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void (async () => {
      try {
        const [rules, statuses] = await Promise.all([
          api.listForwardRules(),
          api.listForwardStatuses(),
        ]);
        const running = new Set(
          statuses.filter((status) => status.running).map((status) => status.ruleId),
        );
        for (const rule of rules) {
          if (cancelled) return;
          if (!rule.autoStart || running.has(rule.id)) continue;
          await api.startForward(rule.id).catch(() => undefined);
        }
      } catch {
        // Auto-start is best effort.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const connectionById = useMemo(
    () => new Map(connections.map((connection) => [connection.id, connection])),
    [connections],
  );

  // Replaces the WebView context menu; the terminal prevents the event and
  // renders its own menu, so that path is left alone.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      const target = event.target instanceof HTMLElement ? event.target : null;
      const connectionId = target?.closest<HTMLElement>("[data-connection-id]")
        ?.dataset.connectionId;
      const editable =
        target?.closest<HTMLElement>(
          "input, textarea, [contenteditable='true']",
        ) ?? null;
      let selection = "";
      if (
        editable instanceof HTMLInputElement ||
        editable instanceof HTMLTextAreaElement
      ) {
        const start = editable.selectionStart ?? 0;
        const end = editable.selectionEnd ?? 0;
        selection = editable.value.slice(start, end);
      } else {
        selection = window.getSelection()?.toString() ?? "";
      }
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        connection: connectionId
          ? (connectionById.get(connectionId) ?? null)
          : null,
        editable,
        selection,
      });
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, [connectionById]);

  const refreshConnections = useCallback(async (): Promise<Connection[]> => {
    try {
      const list = await api.listConnections();
      setConnections(list);
      return list;
    } catch (err) {
      setError(String(err));
      return [];
    }
  }, []);

  const refreshMcpInfo = useCallback(async () => {
    try {
      setMcpInfo(await api.mcpServerInfo());
    } catch {
      // MCP status is informational; ignore failures in the scaffold.
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const list = await refreshConnections();
      await refreshMcpInfo();

      if (!workspaceRestoredRef.current) {
        workspaceRestoredRef.current = true;
        if (loadSettings().restoreWorkspace) {
          const restored = buildRestoredWorkspace(list);
          if (restored) {
            setTabs(restored.tabs);
            setActiveTabId(
              restored.tabs[restored.activeIndex]?.id ??
                restored.tabs[0]?.id ??
                null,
            );
          }
        }
      }

      setWorkspaceReady(true);
      setLoading(false);
    })();
  }, [refreshConnections, refreshMcpInfo]);

  useEffect(() => {
    if (!workspaceReady) return;
    if (!settings.restoreWorkspace && tabs.length === 0) return;
    const timer = window.setTimeout(() => {
      saveWorkspace(tabs, activeTabId);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [activeTabId, settings.restoreWorkspace, tabs, workspaceReady]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    const register = (pending: Promise<() => void>) => {
      void pending.then((dispose) => {
        if (disposed) dispose();
        else unlisteners.push(dispose);
      });
    };

    register(
      listen<AuthPromptEvent>("auth:prompt", ({ payload }) => {
        setAuthPrompts((current) =>
          current.some((prompt) => prompt.promptId === payload.promptId)
            ? current
            : [...current, payload],
        );
      }),
    );
    register(
      listen<AuthPromptClosedEvent>("auth:closed", ({ payload }) => {
        setAuthPrompts((current) =>
          current.filter((prompt) => prompt.promptId !== payload.promptId),
        );
      }),
    );
    register(
      listen<number>("app:close-requested", ({ payload }) => {
        // Rust only emits this when the persisted policy is "ask".
        setClosePrompt(payload);
      }),
    );

    return () => {
      disposed = true;
      unlisteners.forEach((dispose) => dispose());
    };
  }, []);

  useEffect(() => {
    void api.setSessionLogging(loadSettings().sessionLogging).catch(() => {});
    const handler = (event: Event) => {
      const next = (event as CustomEvent<AppSettings>).detail;
      setSettings(next);
      void api.setSessionLogging(next.sessionLogging).catch(() => {});
    };
    window.addEventListener(SETTINGS_EVENT, handler);
    return () => window.removeEventListener(SETTINGS_EVENT, handler);
  }, []);

  const closeWorkspace = useCallback(() => {
    setAuditOpen(false);
    setMcpMonitorOpen(false);
    if (explorerBeforeWorkspace.current !== null) {
      setExplorerOpen(explorerBeforeWorkspace.current);
      explorerBeforeWorkspace.current = null;
    }
  }, []);

  const selectTab = useCallback(
    (tabId: string) => {
      closeWorkspace();
      setActiveTabId(tabId);
      setTabs((current) =>
        current.map((tab) =>
          tab.id === tabId ? { ...tab, attention: false } : tab,
        ),
      );
    },
    [closeWorkspace],
  );

  const focusPane = useCallback((tabId: string, paneId: string) => {
    setActiveTabId(tabId);
    setTabs((current) =>
      current.map((tab) =>
        tab.id === tabId
          ? { ...tab, activePaneId: paneId, attention: false }
          : tab,
      ),
    );
  }, []);

  const createTab = useCallback(
    (connectionId: string) => {
      closeWorkspace();
      const pane: TerminalPaneState = { id: newPaneId(), connectionId };
      const tab: TerminalTab = {
        id: newTabId(),
        panes: [pane],
        paneSizes: [1],
        layout: "row",
        activePaneId: pane.id,
      };
      setTabs((current) => [...current, tab]);
      setActiveTabId(tab.id);
      return tab.id;
    },
    [closeWorkspace],
  );

  const openConnection = useCallback(
    (connection: Connection) => {
      closeWorkspace();
      const existing = tabs.find((tab) =>
        tab.panes.some((pane) => pane.connectionId === connection.id),
      );
      if (existing) {
        const pane = existing.panes.find(
          (item) => item.connectionId === connection.id,
        );
        focusPane(existing.id, pane?.id ?? existing.activePaneId);
        return;
      }
      createTab(connection.id);
    },
    [closeWorkspace, createTab, focusPane, tabs],
  );

  const closeTab = useCallback((tabId: string) => {
    const index = tabs.findIndex((tab) => tab.id === tabId);
    if (index < 0) return;
    const next = tabs.filter((tab) => tab.id !== tabId);
    setTabs(next);
    setActiveTabId((active) => {
      if (active !== tabId) return active;
      if (next.length === 0) return null;
      return next[Math.max(0, index - 1)]?.id ?? next[0].id;
    });
  }, [tabs]);

  const updateTabTitle = useCallback((tabId: string, title: string) => {
    setTabs((current) =>
      current.map((tab) => (tab.id === tabId ? { ...tab, title } : tab)),
    );
  }, []);

  const markTabAttention = useCallback(
    (tabId: string) => {
      if (tabId === activeTabId) return;
      setTabs((current) =>
        current.map((tab) =>
          tab.id === tabId ? { ...tab, attention: true } : tab,
        ),
      );
    },
    [activeTabId],
  );

  const renameTab = useCallback((tabId: string, title: string) => {
    const cleaned = title.trim().slice(0, 80);
    setTabs((current) =>
      current.map((tab) =>
        tab.id === tabId
          ? { ...tab, customTitle: cleaned || undefined }
          : tab,
      ),
    );
  }, []);

  const closePane = useCallback(
    (tabId: string, paneId: string) => {
      const tab = tabs.find((item) => item.id === tabId);
      if (!tab) return;
      if (tab.panes.length <= 1) {
        closeTab(tabId);
        return;
      }
      setTabs((current) =>
        current.map((item) => {
          if (item.id !== tabId) return item;
          const index = item.panes.findIndex((pane) => pane.id === paneId);
          const panes = item.panes.filter((pane) => pane.id !== paneId);
          if (panes.length === 0) return item;
          const paneSizes = item.panes
            .map((_, paneIndex) => item.paneSizes[paneIndex] ?? 1)
            .filter((_, paneIndex) => paneIndex !== index);
          const activePaneId =
            item.activePaneId === paneId
              ? panes[Math.max(0, index - 1)]?.id ?? panes[0].id
              : item.activePaneId;
          return { ...item, panes, paneSizes, activePaneId };
        }),
      );
    },
    [closeTab, tabs],
  );

  const splitPane = useCallback(
    (tabId: string, paneId: string, direction: "row" | "column") => {
      const tab = tabs.find((item) => item.id === tabId);
      const source = tab?.panes.find((pane) => pane.id === paneId);
      if (!tab || !source) return;
      if (tab.panes.length >= 4) {
        setError("每个标签最多支持 4 个终端窗格");
        return;
      }
      const pane: TerminalPaneState = {
        id: newPaneId(),
        connectionId: source.connectionId,
      };
      setTabs((current) =>
        current.map((item) =>
          item.id === tabId
            ? {
                ...item,
                panes: [...item.panes, pane],
                paneSizes: [
                  ...item.panes.map(
                    (_, index) => item.paneSizes[index] ?? 1,
                  ),
                  1,
                ],
                layout: direction,
                activePaneId: pane.id,
              }
            : item,
        ),
      );
      setActiveTabId(tabId);
    },
    [tabs],
  );

  const equalizePanes = useCallback((tabId: string) => {
    setTabs((current) =>
      current.map((tab) =>
        tab.id === tabId
          ? { ...tab, paneSizes: tab.panes.map(() => 1) }
          : tab,
      ),
    );
  }, []);

  const beginResize = useCallback(
    (
      event: ReactMouseEvent<HTMLDivElement>,
      tabId: string,
      dividerIndex: number,
    ) => {
      event.preventDefault();
      const tab = tabs.find((item) => item.id === tabId);
      const container = event.currentTarget.parentElement;
      if (!tab || !container || tab.panes.length < 2) return;

      const paneElements = Array.from(
        container.querySelectorAll<HTMLElement>(
          ":scope > .terminal-pane",
        ),
      );
      const first = paneElements[dividerIndex - 1];
      const second = paneElements[dividerIndex];
      if (!first || !second) return;

      const row = tab.layout === "row";
      const firstRect = first.getBoundingClientRect();
      const secondRect = second.getBoundingClientRect();
      const startPos = row ? event.clientX : event.clientY;
      const firstSize = row ? firstRect.width : firstRect.height;
      const pairTotal =
        firstSize + (row ? secondRect.width : secondRect.height);
      if (pairTotal <= 0) return;

      const sizes = tab.panes.map(
        (_, index) => tab.paneSizes[index] ?? 1,
      );
      const pairWeight =
        sizes[dividerIndex - 1] + sizes[dividerIndex];
      let latest = [...sizes];
      let frame = 0;

      const onMove = (moveEvent: MouseEvent) => {
        const current = row ? moveEvent.clientX : moveEvent.clientY;
        const ratio = Math.min(
          0.88,
          Math.max(0.12, (firstSize + current - startPos) / pairTotal),
        );
        const firstWeight = pairWeight * ratio;
        latest = sizes.map((weight, index) => {
          if (index === dividerIndex - 1) return firstWeight;
          if (index === dividerIndex) return pairWeight - firstWeight;
          return weight;
        });
        if (frame === 0) {
          frame = requestAnimationFrame(() => {
            frame = 0;
            setTabs((currentTabs) =>
              currentTabs.map((item) =>
                item.id === tabId
                  ? { ...item, paneSizes: latest }
                  : item,
              ),
            );
          });
        }
      };

      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (frame !== 0) cancelAnimationFrame(frame);
        document.body.classList.remove(
          "is-resizing-panes",
          "is-resizing-panes-row",
          "is-resizing-panes-column",
        );
        setTabs((currentTabs) =>
          currentTabs.map((item) =>
            item.id === tabId ? { ...item, paneSizes: latest } : item,
          ),
        );
      };

      document.body.classList.add("is-resizing-panes");
      document.body.classList.add(
        row ? "is-resizing-panes-row" : "is-resizing-panes-column",
      );
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [tabs],
  );

  const moveTab = useCallback((fromTabId: string, toTabId: string) => {
    if (fromTabId === toTabId) return;
    setTabs((current) => {
      const from = current.findIndex((tab) => tab.id === fromTabId);
      const to = current.findIndex((tab) => tab.id === toTabId);
      if (from < 0 || to < 0) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, []);

  const handleImported = useCallback(
    async (count: number) => {
      setImportOpen(false);
      await refreshConnections();
      await refreshMcpInfo();
      if (count > 0) setError(null);
    },
    [refreshConnections, refreshMcpInfo],
  );

  const handleSaved = useCallback(
    async (input: ConnectionInput) => {
      try {
        const saved = await api.saveConnection(input);
        await refreshConnections();
        await refreshMcpInfo();
        setConnectionEditor(null);
        openConnection(saved);
        setError(null);
      } catch (err) {
        setError(String(err));
      }
    },
    [openConnection, refreshConnections, refreshMcpInfo],
  );

  const handleDuplicateConnection = useCallback(
    async (connection: Connection) => {
      try {
        const copy = await api.saveConnection({
          alias: `${connection.alias} 副本`,
          host: connection.host,
          port: connection.port,
          username: connection.username,
          group: connection.group,
          tags: connection.tags,
          environment: connection.environment,
          auth: { ...connection.auth, secretRef: null },
          mcpAccess: connection.mcpAccess,
          mcpPtyEnabled: connection.mcpPtyEnabled,
          jumpHost: connection.jumpHost,
          remark: connection.remark,
          term: connection.term,
          encoding: connection.encoding,
          startupCommand: connection.startupCommand,
          legacyAlgorithms: connection.legacyAlgorithms,
          forwardAgent: connection.forwardAgent,
        });
        await refreshConnections();
        setNotice(`已复制连接「${copy.alias}」，请在编辑连接中重新填写凭据`);
        setError(null);
      } catch (err) {
        setError(String(err));
      }
    },
    [refreshConnections],
  );

  const handleExportConnections = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const path = await saveDialog({
        defaultPath: "shellx-connections.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      const count = await api.exportConnections(path);
      setNotice(`已导出 ${count} 条连接（不含密码与密钥口令）到 ${path}`);
      setError(null);
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const handleImportConnections = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const selected = await openDialog({
        multiple: false,
        directory: false,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!selected || Array.isArray(selected)) return;
      const summary = await api.importConnections(selected);
      await refreshConnections();
      setNotice(
        `已导入 ${summary.imported} 条连接` +
          (summary.skipped ? `，跳过 ${summary.skipped} 条无效记录` : "") +
          "；密码与密钥口令需要在编辑连接中重新填写",
      );
      setError(null);
    } catch (err) {
      setError(String(err));
    }
  }, [refreshConnections]);

  const handleDelete = useCallback(
    async (connection: Connection) => {
      try {
        await api.deleteConnection(connection.id);
        const next = tabs.flatMap((tab) => {
          const kept = tab.panes
            .map((pane, index) => ({
              pane,
              size: tab.paneSizes[index] ?? 1,
            }))
            .filter(({ pane }) => pane.connectionId !== connection.id);
          if (kept.length === 0) return [];
          const panes = kept.map(({ pane }) => pane);
          const paneSizes = kept.map(({ size }) => size);
          const activePaneId = panes.some(
            (pane) => pane.id === tab.activePaneId,
          )
            ? tab.activePaneId
            : panes[0].id;
          return [{ ...tab, panes, paneSizes, activePaneId }];
        });
        setTabs(next);
        setActiveTabId((active) => {
          if (active && next.some((tab) => tab.id === active)) return active;
          return next[next.length - 1]?.id ?? null;
        });
        setConnectionEditor(null);
        await refreshConnections();
        await refreshMcpInfo();
      } catch (err) {
        setError(String(err));
      }
    },
    [refreshConnections, refreshMcpInfo, tabs],
  );

  const copyContextSelection = useCallback((text: string) => {
    void writeClipboardText(text);
  }, []);

  const cutContextSelection = useCallback((editable: HTMLElement | null) => {
    if (!editable) return;
    editable.focus();
    document.execCommand("cut");
  }, []);

  const pasteIntoContextTarget = useCallback(
    async (editable: HTMLElement | null) => {
      if (!editable) return;
      const text = await readClipboardText();
      if (!text) return;
      if (
        editable instanceof HTMLInputElement ||
        editable instanceof HTMLTextAreaElement
      ) {
        editable.focus();
        const start = editable.selectionStart ?? editable.value.length;
        const end = editable.selectionEnd ?? editable.value.length;
        editable.setRangeText(text, start, end, "end");
        editable.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      editable.focus();
      document.execCommand("insertText", false, text);
    },
    [],
  );

  const selectAllInContextTarget = useCallback(
    (editable: HTMLElement | null) => {
      if (!editable) return;
      editable.focus();
      if (
        editable instanceof HTMLInputElement ||
        editable instanceof HTMLTextAreaElement
      ) {
        editable.select();
      } else {
        document.execCommand("selectAll");
      }
    },
    [],
  );

  const contextMenuItems = useMemo<ContextMenuEntry[]>(() => {
    if (!contextMenu) return [];
    const { selection } = contextMenu;
    if (contextMenu.connection) {
      const connection = contextMenu.connection;
      return [
        { label: "打开终端", onSelect: () => openConnection(connection) },
        {
          label: "编辑连接",
          onSelect: () => setConnectionEditor({ mode: "edit", connection }),
        },
        {
          label: "复制连接",
          onSelect: () => void handleDuplicateConnection(connection),
        },
        "separator",
        {
          label: "删除连接",
          danger: true,
          onSelect: () => setPendingDelete(connection),
        },
      ];
    }
    const editable = contextMenu.editable;
    if (editable) {
      return [
        {
          label: "剪切",
          disabled: !selection,
          onSelect: () => cutContextSelection(editable),
        },
        {
          label: "复制",
          disabled: !selection,
          onSelect: () => copyContextSelection(selection),
        },
        {
          label: "粘贴",
          onSelect: () => void pasteIntoContextTarget(editable),
        },
        "separator",
        { label: "全选", onSelect: () => selectAllInContextTarget(editable) },
      ];
    }
    if (selection) {
      return [
        { label: "复制", onSelect: () => copyContextSelection(selection) },
      ];
    }
    return [];
  }, [
    contextMenu,
    copyContextSelection,
    cutContextSelection,
    handleDuplicateConnection,
    openConnection,
    pasteIntoContextTarget,
    selectAllInContextTarget,
  ]);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const activePane = activeTab
    ? (activeTab.panes.find((pane) => pane.id === activeTab.activePaneId) ??
      activeTab.panes[0] ??
      null)
    : null;
  const activeConnection = activePane
    ? (connectionById.get(activePane.connectionId) ?? null)
    : null;

  const duplicateActiveTab = useCallback(() => {
    if (activeConnection) {
      createTab(activeConnection.id);
    } else {
      setConnectionEditor({ mode: "create" });
    }
  }, [activeConnection, createTab]);

  const closeActivePane = useCallback(() => {
    if (activeTab && activePane) {
      closePane(activeTab.id, activePane.id);
    }
  }, [activePane, activeTab, closePane]);

  const duplicateActiveTabRef = useRef(duplicateActiveTab);
  const closeActivePaneRef = useRef(closeActivePane);
  duplicateActiveTabRef.current = duplicateActiveTab;
  closeActivePaneRef.current = closeActivePane;

  // Native application menu (macOS menu bar) forwards the items that need
  // frontend state: Preferences, New Tab and Close Tab.
  useEffect(() => {
    if (!isTauri()) return;
    const disposers: Array<() => void> = [];
    let disposed = false;
    const track = (promise: Promise<() => void>) => {
      void promise.then((dispose) => {
        if (disposed) dispose();
        else disposers.push(dispose);
      });
    };
    track(listen("app:open-settings", () => setSettingsOpen(true)));
    track(listen("app:new-tab", () => duplicateActiveTabRef.current()));
    track(listen("app:close-tab", () => closeActivePaneRef.current()));
    return () => {
      disposed = true;
      for (const dispose of disposers) dispose();
    };
  }, []);

  const splitActivePane = useCallback(
    (direction: "row" | "column") => {
      if (activeTab && activePane) {
        splitPane(activeTab.id, activePane.id, direction);
      }
    },
    [activePane, activeTab, splitPane],
  );

  const toggleExplorer = useCallback(() => {
    setExplorerOpen((open) => !open);
  }, []);

  const resolveClose = useCallback((action: CloseAction, remember: boolean) => {
    setClosePrompt(null);
    if (remember && action !== "cancel") {
      saveSettings({ ...loadSettings(), closeBehavior: action });
      void api.setCloseBehavior(action).catch(() => undefined);
    }
    void api.confirmClose(action).catch(() => undefined);
  }, []);

  const closeSidePanels = useCallback(() => {
    closeWorkspace();
    setSettingsOpen(false);
    setAccessClientOpen(false);
    setForwardOpen(false);
    setSftpOpen(false);
    setSftpAutoConnectRequest(0);
    setMcpPolicyOpen(false);
    setMcpConfigOpen(false);
  }, [closeWorkspace]);

  const openSftpFor = useCallback(
    (connectionId: string | null) => {
      closeSidePanels();
      setRemovedSftpConnectionId(null);
      setSftpInitialConnectionId(connectionId);
      setSftpOpenRequest((current) => current + 1);
      setSftpOpen(true);
    },
    [closeSidePanels],
  );

  const openFiles = useCallback(
    () => openSftpFor(activeConnection?.id ?? null),
    [activeConnection, openSftpFor],
  );

  const openAccessClientImport = useCallback(() => {
    closeSidePanels();
    setAccessClientOpen(true);
  }, [closeSidePanels]);

  const handleAccessClientImported = useCallback(
    async (result: AccessClientImport) => {
      setAccessClientOpen(false);
      await refreshConnections();
      await refreshMcpInfo();
      setError(null);
      if (result.app === "sftp") {
        closeSidePanels();
        setRemovedSftpConnectionId(null);
        setSftpInitialConnectionId(result.connection.id);
        setSftpAutoConnectRequest((current) => current + 1);
        setSftpOpenRequest((current) => current + 1);
        setSftpOpen(true);
        setNotice(
          `已导入「${result.connection.alias}」，正在打开 SFTP；该 AccessClient 令牌只允许 SFTP，如需终端请从门户用 SSH 客户端重新访问。`,
        );
      } else {
        openConnection(result.connection);
        setNotice(
          `已导入「${result.connection.alias}」，正在打开终端；可点工具栏文件图标打开同一会话的 SFTP。`,
        );
      }
    },
    [
      closeSidePanels,
      openConnection,
      refreshConnections,
      refreshMcpInfo,
    ],
  );

  const accessClientImportRef = useRef(handleAccessClientImported);
  useEffect(() => {
    accessClientImportRef.current = handleAccessClientImported;
  }, [handleAccessClientImported]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const drain = async () => {
      try {
        const pending = await api.takeAccessClientPending();
        if (disposed) return;
        for (const imported of pending.imports) {
          await accessClientImportRef.current(imported);
        }
        if (pending.errors.length > 0) {
          setError(pending.errors.join("；"));
        }
      } catch (err) {
        if (!disposed) setError(String(err));
      }
    };

    void listen("accessclient:ready", () => {
      void drain();
    })
      .then((dispose) => {
        if (disposed) {
          dispose();
          return;
        }
        unlisten = dispose;
        // Register first, then drain so a link arriving during startup either
        // lands in the inbox or hits the listener.
        void drain();
      })
      .catch((err) => {
        if (!disposed) setError(String(err));
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleAccessClientRemoved = useCallback(
    async (connectionId: string) => {
      await refreshConnections();
      const next = tabsRef.current.flatMap((tab) => {
        const kept = tab.panes
          .map((pane, index) => ({
            pane,
            size: tab.paneSizes[index] ?? 1,
          }))
          .filter(({ pane }) => pane.connectionId !== connectionId);
        if (kept.length === 0) return [];
        const panes = kept.map(({ pane }) => pane);
        const paneSizes = kept.map(({ size }) => size);
        const activePaneId = panes.some(
          (pane) => pane.id === tab.activePaneId,
        )
          ? tab.activePaneId
          : panes[0].id;
        return [{ ...tab, panes, paneSizes, activePaneId }];
      });
      setTabs(next);
      setActiveTabId((active) =>
        next.some((tab) => tab.id === active)
          ? active
          : (next[next.length - 1]?.id ?? null),
      );
      setConnectionEditor((current) =>
        current?.mode === "edit" && current.connection.id === connectionId
          ? null
          : current,
      );
      setPendingDelete((current) =>
        current?.id === connectionId ? null : current,
      );
      setRemovedSftpConnectionId(connectionId);
      setNotice("AccessClient 连接已随会话断开自动删除");
      setError(null);
    },
    [refreshConnections],
  );

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void listen<{ connectionId: string }>(
      "accessclient:removed",
      ({ payload }) => {
        if (!disposed) void handleAccessClientRemoved(payload.connectionId);
      },
    )
      .then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      })
      .catch((err) => {
        if (!disposed) setError(String(err));
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleAccessClientRemoved]);

  const openForwards = useCallback(() => {
    closeSidePanels();
    setForwardOpen(true);
  }, [closeSidePanels]);

  const openAudit = useCallback(
    (filter = "") => {
      setSettingsOpen(false);
      setAccessClientOpen(false);
      setForwardOpen(false);
      setSftpOpen(false);
      setSftpAutoConnectRequest(0);
      setMcpPolicyOpen(false);
      setMcpConfigOpen(false);
      if (!auditOpen && !mcpMonitorOpen) {
        explorerBeforeWorkspace.current = explorerOpen;
        setExplorerOpen(false);
      }
      setMcpMonitorOpen(false);
      setAuditFilter(filter);
      setAuditOpen(true);
    },
    [auditOpen, explorerOpen, mcpMonitorOpen],
  );

  const openMcpMonitor = useCallback(() => {
    setSettingsOpen(false);
    setAccessClientOpen(false);
    setForwardOpen(false);
    setSftpOpen(false);
    setSftpAutoConnectRequest(0);
    setMcpPolicyOpen(false);
    setMcpConfigOpen(false);
    if (!auditOpen && !mcpMonitorOpen) {
      explorerBeforeWorkspace.current = explorerOpen;
      setExplorerOpen(false);
    }
    setAuditOpen(false);
    setMcpMonitorOpen(true);
  }, [auditOpen, explorerOpen, mcpMonitorOpen]);

  const openSettings = useCallback(() => {
    closeSidePanels();
    setSettingsOpen(true);
  }, [closeSidePanels]);

  const openMcpPolicy = useCallback(() => {
    closeSidePanels();
    setMcpPolicyOpen(true);
  }, [closeSidePanels]);

  const openMcpConfig = useCallback(() => {
    closeSidePanels();
    setMcpConfigOpen(true);
  }, [closeSidePanels]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        connectionEditor ||
        closePrompt !== null ||
        accessClientOpen ||
        pendingDelete !== null ||
        auditOpen ||
        mcpMonitorOpen ||
        settingsOpen ||
        forwardOpen ||
        sftpOpen ||
        mcpPolicyOpen ||
        mcpConfigOpen ||
        importOpen ||
        paletteOpen
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable) &&
        !target.classList.contains("xterm-helper-textarea");
      if (typing) return;

      const combo = comboFromEvent(event);
      if (combo) {
        const action = SHORTCUT_ACTIONS.find(
          (candidate) => settings.shortcuts[candidate] === combo,
        );
        if (action) {
          event.preventDefault();
          event.stopPropagation();
          switch (action) {
            case "palette":
              setPaletteOpen(true);
              break;
            case "toggleExplorer":
              toggleExplorer();
              break;
            case "duplicateTab":
              duplicateActiveTab();
              break;
            case "closePane":
              closeActivePane();
              break;
            case "splitRow":
              splitActivePane("row");
              break;
            case "splitColumn":
              splitActivePane("column");
              break;
          }
          return;
        }
      }

      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "tab" && tabs.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        const index = tabs.findIndex((tab) => tab.id === activeTabId);
        const step = event.shiftKey ? -1 : 1;
        const next = tabs[(index + step + tabs.length) % tabs.length] ?? tabs[0];
        if (next) selectTab(next.id);
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && /^[1-9]$/.test(key)) {
        const index = Number(key) - 1;
        const tab = tabs[index];
        if (tab) {
          event.preventDefault();
          event.stopPropagation();
          selectTab(tab.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    accessClientOpen,
    activeTabId,
    auditOpen,
    closeActivePane,
    closePrompt,
    connectionEditor,
    duplicateActiveTab,
    forwardOpen,
    importOpen,
    mcpConfigOpen,
    mcpMonitorOpen,
    mcpPolicyOpen,
    paletteOpen,
    pendingDelete,
    selectTab,
    settings.shortcuts,
    settingsOpen,
    sftpOpen,
    splitActivePane,
    tabs,
    toggleExplorer,
  ]);

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
        <AppRail
          explorerOpen={explorerOpen}
          sftpOpen={sftpOpen}
          forwardOpen={forwardOpen}
          auditOpen={auditOpen}
          settingsOpen={settingsOpen}
          mcpPolicyOpen={mcpPolicyOpen}
          mcpConfigOpen={mcpConfigOpen}
          mcpMonitorOpen={mcpMonitorOpen}
          mcpInfo={mcpInfo}
          onToggleExplorer={toggleExplorer}
          onOpenFiles={openFiles}
          onOpenForwards={openForwards}
          onOpenAudit={openAudit}
          onOpenSettings={openSettings}
          onOpenMcpPolicy={openMcpPolicy}
          onOpenMcpConfig={openMcpConfig}
          onOpenMcpMonitor={openMcpMonitor}
        />

        <ConnectionExplorer
          open={explorerOpen}
          connections={connections}
          activeConnectionId={activeConnection?.id ?? null}
          loading={loading}
          onOpen={openConnection}
          onNew={() => setConnectionEditor({ mode: "create" })}
          onImport={() => {
            setImportOpen(true);
            setConnectionEditor(null);
          }}
          onImportAccessClient={openAccessClientImport}
          onEdit={(connection) => setConnectionEditor({ mode: "edit", connection })}
          onDuplicate={handleDuplicateConnection}
          onDelete={(connection) => setPendingDelete(connection)}
          onImportFile={() => void handleImportConnections()}
          onExport={() => void handleExportConnections()}
          onCollapse={() => setExplorerOpen(false)}
        />

        <main className="flex min-w-0 flex-1 flex-col bg-background">
          {error && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-destructive/25 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
              <span className="truncate">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="shrink-0 rounded px-2 py-0.5 text-[10.5px] text-destructive/80 transition-colors hover:bg-accent"
              >
                关闭
              </button>
            </div>
          )}

          {notice && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-success/25 bg-success/10 px-3 py-1.5 text-xs text-success">
              <span className="truncate">{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="shrink-0 rounded px-2 py-0.5 text-[10.5px] text-success/80 transition-colors hover:bg-accent"
              >
                关闭
              </button>
            </div>
          )}

          <TabBar
            tabs={tabs}
            connections={connectionById}
            activeTabId={activeTabId}
            onSelect={selectTab}
            onClose={closeTab}
            onNew={duplicateActiveTab}
            onRename={renameTab}
            onMove={moveTab}
            onOpenPalette={() => setPaletteOpen(true)}
          />

          {auditOpen ? (
            <AuditWorkspace
              initialFilter={auditFilter}
              connections={connections}
              onClose={closeWorkspace}
            />
          ) : mcpMonitorOpen ? (
            <McpMonitor
              onClose={closeWorkspace}
              onOpenTerminal={(connectionId) => {
                const connection = connectionById.get(connectionId);
                if (connection) openConnection(connection);
              }}
            />
          ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {tabs.length === 0 && (
              <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
                <div className="grid size-12 place-items-center rounded-xl border border-border bg-card text-primary">
                  <SquareTerminal className="size-6" />
                </div>
                <div>
                  <h2 className="m-0 text-[15px] font-semibold text-foreground">
                    没有打开的终端
                  </h2>
                  <p className="m-0 mt-1.5 max-w-sm text-xs leading-relaxed text-muted-foreground">
                    从左侧选择一个服务器开始，或先创建一条连接。新建连接默认
                    <strong className="font-medium text-foreground">
                      {" "}
                      不对 MCP 开放
                    </strong>
                    。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    onClick={() => setConnectionEditor({ mode: "create" })}
                    className="gap-1.5"
                  >
                    <Plus className="size-3.5" />
                    新建连接
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setImportOpen(true)}
                    className="text-xs font-normal text-muted-foreground hover:text-foreground"
                  >
                    从 SSH config 导入
                  </Button>
                </div>
              </div>
            )}

            {tabs.map((tab) => (
              <div
                key={tab.id}
                className={`tab-panes tab-panes-${tab.layout} ${
                  tab.id === activeTabId ? "is-active" : ""
                }`}
              >
                {tab.panes.map((pane, paneIndex) => {
                  const connection = connectionById.get(pane.connectionId);
                  if (!connection) return null;
                  return (
                    <Fragment key={pane.id}>
                      {paneIndex > 0 && (
                        <div
                          className={`pane-divider pane-divider-${tab.layout}`}
                          title="拖动调整比例，双击均分"
                          onMouseDown={(event) =>
                            beginResize(event, tab.id, paneIndex)
                          }
                          onDoubleClick={() => equalizePanes(tab.id)}
                        />
                      )}
                      <TerminalPane
                        connection={connection}
                        visible={tab.id === activeTabId}
                        focused={
                          tab.id === activeTabId &&
                          pane.id === tab.activePaneId
                        }
                        canSplit={tab.panes.length < 4}
                        style={{
                          flexGrow: tab.paneSizes[paneIndex] ?? 1,
                          flexBasis: 0,
                          flexShrink: 1,
                        }}
                        onFocus={() => focusPane(tab.id, pane.id)}
                        onTitleChange={(title) =>
                          updateTabTitle(tab.id, title)
                        }
                        onBell={() => markTabAttention(tab.id)}
                        onSplitRow={() =>
                          splitPane(tab.id, pane.id, "row")
                        }
                        onSplitColumn={() =>
                          splitPane(tab.id, pane.id, "column")
                        }
                        onClosePane={() => closePane(tab.id, pane.id)}
                        onOpenSftp={openSftpFor}
                      />
                    </Fragment>
                  );
                })}
              </div>
            ))}
          </div>
          )}

          <StatusBar
            activeConnection={activeConnection}
            mcpInfo={mcpInfo}
            connectionCount={connections.length}
            tabCount={tabs.length}
            mockMode={!isTauri()}
            onOpenMcpPolicy={openMcpPolicy}
          />
        </main>

        <WindowResizeHandles />

        <KeepMounted open={mcpPolicyOpen}>
          <McpPolicyDrawer
            open={mcpPolicyOpen}
            onClose={() => setMcpPolicyOpen(false)}
            onSaved={() => void refreshMcpInfo()}
            onOpenAudit={(filter) => {
              setMcpPolicyOpen(false);
              openAudit(filter);
            }}
          />
        </KeepMounted>
        <KeepMounted open={mcpConfigOpen}>
          <McpClientConfigDrawer
            open={mcpConfigOpen}
            onClose={() => setMcpConfigOpen(false)}
          />
        </KeepMounted>
        <KeepMounted open={settingsOpen}>
          <SettingsDrawer
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
          />
        </KeepMounted>
        <KeepMounted open={forwardOpen}>
          <ForwardDrawer
            connections={connections}
            open={forwardOpen}
            onClose={() => setForwardOpen(false)}
          />
        </KeepMounted>
        <SftpDrawer
          connections={connections}
          initialConnectionId={
            sftpInitialConnectionId ?? activeConnection?.id ?? null
          }
          autoConnectRequest={sftpAutoConnectRequest}
          openRequest={sftpOpenRequest}
          removedConnectionId={removedSftpConnectionId}
          onRemovedHandled={() => setRemovedSftpConnectionId(null)}
          open={sftpOpen}
          onClose={() => setSftpOpen(false)}
          onOpenTerminal={(connectionId) => {
            const connection = connectionById.get(connectionId);
            if (connection) {
              setSftpOpen(false);
              openConnection(connection);
            }
          }}
        />
        <KeepMounted open={accessClientOpen}>
          <AccessClientImportDrawer
            open={accessClientOpen}
            onClose={() => setAccessClientOpen(false)}
            onImported={handleAccessClientImported}
          />
        </KeepMounted>

        {importOpen && (
          <SshConfigImportDrawer
            existingConnections={connections}
            onImported={handleImported}
            onClose={() => setImportOpen(false)}
          />
        )}

        {connectionEditor && (
          <ConnectionDrawer
            mode={connectionEditor.mode}
            connection={
              connectionEditor.mode === "edit" ? connectionEditor.connection : null
            }
            connections={connections}
            onSave={handleSaved}
            onDelete={
              connectionEditor.mode === "edit"
                ? () => setPendingDelete(connectionEditor.connection)
                : undefined
            }
            onClose={() => setConnectionEditor(null)}
          />
        )}

        {pendingDelete && (
          <ConfirmDialog
            title={`删除连接「${pendingDelete.alias}」？`}
            description="连接配置与已保存的密码、密钥口令会被删除；远程服务器不受影响。"
            confirmLabel="删除连接"
            tone="danger"
            onCancel={() => setPendingDelete(null)}
            onConfirm={() => {
              const target = pendingDelete;
              setPendingDelete(null);
              void handleDelete(target);
            }}
          />
        )}

        {closePrompt !== null && (
          <CloseConfirmDialog sessions={closePrompt} onChoose={resolveClose} />
        )}

        {authPrompts[0] && (
          <AuthPromptDialog
            key={authPrompts[0].promptId}
            prompt={authPrompts[0]}
            onClose={() => setAuthPrompts((current) => current.slice(1))}
          />
        )}

        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          connections={connections}
          tabs={tabs}
          activeTabId={activeTabId}
          onOpenConnection={openConnection}
          onSelectTab={selectTab}
          onNewConnection={() => setConnectionEditor({ mode: "create" })}
          onImport={() => {
            setImportOpen(true);
            setConnectionEditor(null);
          }}
          onImportAccessClient={openAccessClientImport}
          onOpenFiles={openFiles}
          onOpenForwards={openForwards}
          onOpenMcpPolicy={openMcpPolicy}
          onOpenMcpConfig={openMcpConfig}
          onOpenMcpMonitor={openMcpMonitor}
          onOpenAudit={openAudit}
          onOpenSettings={openSettings}
          onToggleExplorer={toggleExplorer}
        />

        {contextMenu && contextMenuItems.length > 0 && (
          <AppContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            items={contextMenuItems}
            onClose={() => setContextMenu(null)}
          />
        )}
      </div>
    </TooltipProvider>
  );
}
