import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Terminal } from "@xterm/xterm";
import {
  ChevronDown,
  ChevronUp,
  Columns2,
  FolderClosed,
  Rows2,
  Search,
  X,
} from "lucide-react";
import { api, isTauri } from "../lib/api";
import { readClipboardText, writeClipboardText } from "../lib/clipboard";
import { formatCombo } from "../lib/hotkeys";
import { isMac } from "../lib/platform";
import {
  defaultSettings,
  loadSettings,
  saveSettings,
  SETTINGS_EVENT,
  useSettings,
  type AppSettings,
} from "../lib/settings";
import { terminalTheme } from "../lib/theme";
import {
  ENV_LABELS,
  MCP_ACCESS_LABELS,
  type ApprovalRequest,
  type CommandOutcome,
  type Connection,
  type HostKey,
  type HostKeyPrompt,
  type HostKeyTrust,
  type PtyClosedEvent,
  type PtyExitEvent,
  type PtyOpenError,
  type PtyOutputEvent,
} from "../lib/types";
import ApprovalDialog from "./ApprovalDialog";
import HostKeyDialog from "./HostKeyDialog";
import PasteConfirmDialog from "./PasteConfirmDialog";
import { Button } from "./ui/button";
import { ENV_TEXT } from "./shell/env";
import { cn } from "@/lib/utils";

interface Props {
  connection: Connection;
  visible: boolean;
  focused: boolean;
  canSplit?: boolean;
  style?: CSSProperties;
  onFocus?: () => void;
  onTitleChange?: (title: string) => void;
  onBell?: () => void;
  onSplitRow?: () => void;
  onSplitColumn?: () => void;
  onClosePane?: () => void;
  /** Open SFTP on this terminal's already authenticated SSH session. */
  onOpenSftp?: (connectionId: string) => void;
  /** True when this is the tab's only pane; actions then live in the tab bar. */
  singlePane?: boolean;
}

function openExternalUrl(uri: string) {
  if (!/^(https?:\/\/|mailto:)/i.test(uri)) return;
  if (isTauri()) {
    void openUrl(uri).catch(() => {});
  } else {
    window.open(uri, "_blank", "noopener,noreferrer");
  }
}

type PtyStatus = "idle" | "connecting" | "live" | "closed" | "error";

/** The desktop build talks to a real SSH PTY; the browser demo does not. */
const PTY_CAPABLE = isTauri();

const STATUS_LABELS: Record<PtyStatus, string> = {
  idle: "未连接",
  connecting: "连接中…",
  live: "已连接",
  closed: "已断开",
  error: "连接失败",
};

/** 连接状态用文字/点表达，不再为每个状态套彩色胶囊。 */
const STATUS_TEXT: Record<PtyStatus, string> = {
  idle: "text-muted-foreground",
  connecting: "text-warning",
  live: "text-foreground",
  closed: "text-muted-foreground",
  error: "text-destructive",
};

/** Backoff before each automatic reconnect after an unexpected disconnect. */
const AUTO_RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];
/** A session that stayed up this long resets the retry budget. */
const AUTO_RECONNECT_STABLE_MS = 30_000;

interface ReconnectInfo {
  seconds: number;
  attempt: number;
  max: number;
}

function isPtyOpenError(value: unknown): value is PtyOpenError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "message" in value
  );
}

function newRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

/** Raw bytes arrive base64-encoded so a split UTF-8 character stays intact. */
function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export default function TerminalPane({
  connection,
  visible,
  focused,
  canSplit = false,
  style,
  onFocus,
  onTitleChange,
  onBell,
  onSplitRow,
  onSplitColumn,
  onClosePane,
  onOpenSftp,
  singlePane = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const onTitleChangeRef = useRef<Props["onTitleChange"]>(onTitleChange);
  const onBellRef = useRef<Props["onBell"]>(onBell);
  const settingsRef = useRef<AppSettings>(loadSettings());
  const requestPasteRef = useRef<(text: string) => void>(() => {});
  const sessionRef = useRef<string | null>(null);
  const connectionRef = useRef(connection);
  const sizeRef = useRef<{ cols: number; rows: number } | null>(null);
  const trustedHostKeysRef = useRef<HostKeyTrust[]>([]);
  const retryOpenRef = useRef<() => void>(() => {});
  const cancelRequestRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const autoAttemptsRef = useRef(0);
  const cancelReconnectRef = useRef<(silent: boolean) => void>(() => {});
  const fitNowRef = useRef<() => void>(() => {});

  // Browser-demo REPL state (kept so `npm run dev` still shows something).
  const inputRef = useRef("");
  const agentModeRef = useRef(false);
  const promptRef = useRef<() => void>(() => {});
  const submitRef = useRef<(command: string) => void>(() => {});

  const [status, setStatus] = useState<PtyStatus>("idle");
  const [hostKey, setHostKey] = useState<HostKey | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [reconnectInfo, setReconnectInfo] = useState<ReconnectInfo | null>(null);
  const [pendingHostKey, setPendingHostKey] = useState<HostKeyPrompt | null>(null);
  const [hostKeyIssue, setHostKeyIssue] = useState<HostKeyPrompt | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingPaste, setPendingPaste] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [hasSelection, setHasSelection] = useState(false);
  // Pane-header tooltips name the current bindings, which differ on macOS.
  const { shortcut } = useSettings();

  const [agentMode, setAgentMode] = useState(false);
  const [approval, setApproval] = useState<ApprovalRequest | null>(null);

  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  useEffect(() => {
    onTitleChangeRef.current = onTitleChange;
  }, [onTitleChange]);

  useEffect(() => {
    onBellRef.current = onBell;
  }, [onBell]);

  useEffect(() => {
    if (!searchOpen) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [searchOpen]);

  const findInTerminal = useCallback(
    (direction: "next" | "previous", value?: string) => {
      const addon = searchAddonRef.current;
      if (!addon) return;
      const query = value ?? searchQuery;
      if (!query) {
        addon.clearDecorations();
        return;
      }
      const options = { caseSensitive: false, incremental: true };
      if (direction === "next") {
        addon.findNext(query, options);
      } else {
        addon.findPrevious(query, options);
      }
    },
    [searchQuery],
  );

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    searchAddonRef.current?.clearDecorations();
    terminalRef.current?.focus();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const next = (event as CustomEvent<AppSettings>).detail;
      settingsRef.current = next;
      const term = terminalRef.current;
      if (!term) return;
      term.options.fontSize = next.fontSize;
      term.options.scrollback = next.scrollback;
      term.options.cursorBlink = next.cursorBlink;
      term.options.theme = terminalTheme(next.theme);
      // 字号/回滚缓冲变化后合并到下一帧再 fit，并由同一条路径同步 PTY。
      fitNowRef.current?.();
    };
    window.addEventListener(SETTINGS_EVENT, handler);
    return () => window.removeEventListener(SETTINGS_EVENT, handler);
  }, []);

  const pasteText = useCallback((text: string) => {
    if (!text) return;
    const term = terminalRef.current;
    if (!term) return;
    if (PTY_CAPABLE && sessionRef.current) {
      void api.ptyWrite(sessionRef.current, text).catch(() => {});
      return;
    }
    if (!PTY_CAPABLE) {
      inputRef.current += text;
      term.write(text);
    }
  }, []);

  const requestPaste = useCallback(
    (text: string) => {
      if (!text) return;
      const settings = settingsRef.current;
      if (
        settings.pasteWarning &&
        (/[\r\n]/.test(text) || text.length > 2000)
      ) {
        setPendingPaste(text);
        return;
      }
      pasteText(text);
    },
    [pasteText],
  );

  useEffect(() => {
    requestPasteRef.current = requestPaste;
  }, [requestPaste]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The focused xterm swallows Escape; dismiss the menu before it reaches the PTY.
      event.preventDefault();
      event.stopPropagation();
      setContextMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [contextMenu]);

  /* ---------------- browser mock REPL (unchanged behaviour) ---------------- */

  const prompt = useCallback(() => {
    const term = terminalRef.current;
    if (!term) return;
    const conn = connectionRef.current;
    if (agentModeRef.current) {
      term.write(
        `\r\n\x1b[38;5;215m[AI]\x1b[0m \x1b[38;5;245m${conn.username}@${conn.alias}\x1b[0m $ `,
      );
    } else {
      term.write(
        `\r\n\x1b[38;5;114m${conn.username}@${conn.alias}\x1b[0m:\x1b[38;5;110m~\x1b[0m$ `,
      );
    }
  }, []);

  const writeOutcome = useCallback(
    (outcome: CommandOutcome) => {
      const term = terminalRef.current;
      if (!term) return;
      if (outcome.status === "completed") {
        const result = outcome.result;
        const text = result.output.replace(/\r\n/g, "\n");
        for (const line of text.split("\n")) {
          term.writeln(line);
        }
        const simulated = result.simulated ? " · 模拟" : "";
        term.writeln(
          `\x1b[38;5;245m[exit ${result.exitCode ?? "-"} · ${result.durationMs}ms · ${result.risk}${simulated}]\x1b[0m`,
        );
        prompt();
        return;
      }
      if (outcome.status === "blocked") {
        term.writeln(`\x1b[31m✖ 已拦截：${outcome.message}\x1b[0m`);
        term.writeln(`\x1b[38;5;245maudit=${outcome.auditId}\x1b[0m`);
        prompt();
        return;
      }
      term.writeln("\x1b[33m⏸ 已挂起，等待人工审批…\x1b[0m");
      setApproval(outcome.approval);
    },
    [prompt],
  );

  const submit = useCallback(
    async (command: string) => {
      const term = terminalRef.current;
      if (!term) return;
      term.writeln("\x1b[38;5;245m• 策略判定中…\x1b[0m");
      try {
        const outcome = await api.runCommand({
          connectionId: connectionRef.current.id,
          command,
          source: agentModeRef.current ? "agent" : "user",
        });
        writeOutcome(outcome);
      } catch (err) {
        term.writeln(`\x1b[31m✖ 调用失败：${String(err)}\x1b[0m`);
        prompt();
      }
    },
    [prompt, writeOutcome],
  );

  useEffect(() => {
    promptRef.current = prompt;
  }, [prompt]);

  useEffect(() => {
    submitRef.current = submit;
  }, [submit]);

  /* --------------------------- terminal lifecycle --------------------------- */

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: settingsRef.current.cursorBlink,
      fontSize: settingsRef.current.fontSize,
      lineHeight: 1.35,
      scrollback: settingsRef.current.scrollback,
      allowProposedApi: true,
      convertEol: false,
      fontFamily:
        '"JetBrains Mono", "Cascadia Code", "SFMono-Regular", Consolas, monospace',
      theme: terminalTheme(settingsRef.current.theme),
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    searchAddonRef.current = searchAddon;
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    term.loadAddon(new WebLinksAddon((_event, uri) => openExternalUrl(uri)));
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // WebGL is optional; xterm falls back to the DOM renderer.
    }

    const titleSub = term.onTitleChange((title) => {
      const cleaned = title.trim().slice(0, 80);
      if (cleaned) onTitleChangeRef.current?.(cleaned);
    });
    const bellSub = term.onBell(() => onBellRef.current?.());

    let selectionTimer: number | undefined;
    const selectionSub = term.onSelectionChange(() => {
      const selection = term.getSelection();
      setHasSelection(Boolean(selection));
      if (!settingsRef.current.copyOnSelect || !selection) return;
      window.clearTimeout(selectionTimer);
      selectionTimer = window.setTimeout(() => {
        void writeClipboardText(selection);
      }, 120);
    });

    // xterm routes browser paste through its hidden textarea; intercept it so
    // multi-line pastes can be reviewed before they reach the remote shell.
    const onNativePaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (!text) return;
      event.preventDefault();
      event.stopPropagation();
      requestPasteRef.current(text);
    };
    container.addEventListener("paste", onNativePaste, true);

    const conn = connectionRef.current;

    let disposed = false;
    let fitFrame = 0;
    let fitTimer: number | undefined;

    /** 真正执行一次 fit：仅在行列真的变化时才通知远端调整 PTY。 */
    const performFit = () => {
      fitFrame = 0;
      if (disposed) return;
      try {
        fitAddon.fit();
      } catch {
        // The pane can be hidden while fitting; retried when it becomes active.
      }
      const cols = term.cols;
      const rows = term.rows;
      const previous = sizeRef.current;
      if (previous && previous.cols === cols && previous.rows === rows) return;
      sizeRef.current = { cols, rows };
      const sessionId = sessionRef.current;
      if (sessionId) void api.ptyResize(sessionId, cols, rows).catch(() => {});
    };

    /** 合并到下一帧，多个触发源（可见性、字体、面板过渡、窗口缩放）只排一次。 */
    const scheduleFitNow = () => {
      if (disposed) return;
      if (fitTimer !== undefined) {
        window.clearTimeout(fitTimer);
        fitTimer = undefined;
      }
      if (fitFrame) return;
      fitFrame = requestAnimationFrame(performFit);
    };

    /** 连续拖拽/尺寸变化期间不逐帧 fit：等布局安静 90ms 后再排一次。 */
    const scheduleFitAfterLayout = () => {
      if (disposed) return;
      if (fitTimer !== undefined) window.clearTimeout(fitTimer);
      fitTimer = window.setTimeout(() => {
        fitTimer = undefined;
        scheduleFitNow();
      }, 90);
    };

    // 连接面板是唯一会做宽度过渡的布局推动者；过渡结束立刻校准一次，
    // 其余布局变化由上面的静默窗口兜底。
    const onLayoutTransitionEnd = (event: TransitionEvent) => {
      if (event.propertyName !== "width") return;
      const target = event.target;
      if (target instanceof Element && target.matches(".explorer")) {
        scheduleFitNow();
      }
    };

    fitNowRef.current = scheduleFitNow;
    fitFrame = requestAnimationFrame(performFit);
    const observer = new ResizeObserver(scheduleFitAfterLayout);
    observer.observe(container);
    window.addEventListener("resize", scheduleFitAfterLayout);
    document.addEventListener("transitionend", onLayoutTransitionEnd);

    const applyFontSize = (size: number) => {
      const clamped = Math.max(10, Math.min(24, size));
      // saveSettings broadcasts to every terminal, including this one.
      saveSettings({ ...settingsRef.current, fontSize: clamped });
    };
    let sessionId: string | null = null;
    let unlisteners: UnlistenFn[] = [];
    // Bytes produced before `pty_open` resolved, keyed by session id.
    const early = new Map<string, string[]>();
    let shellExited = false;
    let autoTimer: number | undefined;
    let autoCountdown: number | undefined;
    let stableTimer: number | undefined;
    let autoPending = false;

    const clearAutoTimers = () => {
      window.clearTimeout(autoTimer);
      window.clearInterval(autoCountdown);
      autoTimer = undefined;
      autoCountdown = undefined;
    };

    const stopAutoReconnect = (silent: boolean) => {
      clearAutoTimers();
      autoPending = false;
      autoAttemptsRef.current = 0;
      setReconnectInfo(null);
      if (!silent) term.writeln("\x1b[38;5;245m[已取消自动重连]\x1b[0m");
    };
    cancelReconnectRef.current = stopAutoReconnect;

    const scheduleAutoReconnect = (reason: string) => {
      if (disposed || autoPending) return;
      const attempt = autoAttemptsRef.current + 1;
      const max = AUTO_RECONNECT_DELAYS_MS.length;
      if (attempt > max) {
        setReconnectInfo(null);
        term.writeln("\x1b[33m[自动重连已达上限，请手动重试]\x1b[0m");
        return;
      }
      autoAttemptsRef.current = attempt;
      autoPending = true;
      const delay = AUTO_RECONNECT_DELAYS_MS[attempt - 1];
      let remaining = Math.ceil(delay / 1000);
      const info = (): ReconnectInfo => ({ seconds: remaining, attempt, max });
      setReconnectInfo(info());
      term.writeln(
        `\x1b[38;5;245m[${reason}，${remaining} 秒后自动重连（第 ${attempt}/${max} 次）]\x1b[0m`,
      );
      autoCountdown = window.setInterval(() => {
        remaining = Math.max(0, remaining - 1);
        setReconnectInfo(info());
      }, 1000);
      autoTimer = window.setTimeout(() => {
        clearAutoTimers();
        autoPending = false;
        setReconnectInfo(null);
        void startPty(true);
      }, delay);
    };

    const writeChunk = (chunkSessionId: string, payload: string) => {
      const bytes = base64ToBytes(payload);
      // The ACK tells the backend this batch has been parsed, releasing its
      // flow-control budget. Without it a fast remote would be throttled.
      term.write(bytes, () => {
        if (disposed) return;
        void api.ptyAck(chunkSessionId, bytes.length).catch(() => {});
      });
    };

    /* ------------------------- real SSH PTY session ------------------------- */
    const earlyExit = new Map<string, PtyExitEvent>();
    const earlyClosed = new Map<string, PtyClosedEvent>();

    const handleExit = (payload: PtyExitEvent) => {
      shellExited = true;
      window.clearTimeout(stableTimer);
      stopAutoReconnect(true);
      setStatus("closed");
      term.write(
        `\r\n\x1b[38;5;245m[远端 shell 已退出 · code ${payload.exitCode ?? "?"}]\x1b[0m\r\n`,
      );
      sessionId = null;
      sessionRef.current = null;
      // Drop the backend entry so active-count and audit stay truthful.
      void api.ptyClose(payload.sessionId).catch(() => {});
    };

    const handleClosed = (payload: PtyClosedEvent) => {
      if (shellExited) return;
      window.clearTimeout(stableTimer);
      setStatus("closed");
      term.write(`\r\n\x1b[38;5;245m[${payload.reason}]\x1b[0m\r\n`);
      sessionId = null;
      sessionRef.current = null;
      void api.ptyClose(payload.sessionId).catch(() => {});
      scheduleAutoReconnect(payload.reason);
    };

    let listenersReady = false;
    const addListener = async <T,>(
      event: string,
      handler: (event: { payload: T }) => void,
    ) => {
      const dispose = await listen<T>(event, handler);
      if (disposed) {
        dispose();
        return;
      }
      unlisteners.push(dispose);
    };

    const register = async () => {
      if (listenersReady) return;
      listenersReady = true;
      await addListener<PtyOutputEvent>("pty:output", ({ payload }) => {
        if (disposed) return;
        if (!sessionId) {
          const queued = early.get(payload.sessionId) ?? [];
          queued.push(payload.data);
          early.set(payload.sessionId, queued);
          return;
        }
        if (payload.sessionId !== sessionId) return;
        writeChunk(payload.sessionId, payload.data);
      });
      await addListener<PtyExitEvent>("pty:exit", ({ payload }) => {
        if (disposed) return;
        if (!sessionId) {
          earlyExit.set(payload.sessionId, payload);
          return;
        }
        if (payload.sessionId !== sessionId) return;
        handleExit(payload);
      });
      await addListener<PtyClosedEvent>("pty:closed", ({ payload }) => {
        if (disposed) return;
        if (!sessionId) {
          earlyClosed.set(payload.sessionId, payload);
          return;
        }
        if (payload.sessionId !== sessionId) return;
        handleClosed(payload);
      });
    };

    const startPty = async (auto = false) => {
      setStatus("connecting");
      setErrorText(null);
      setHostKey(null);
      setHostKeyIssue(null);
      cancelledRef.current = false;
      shellExited = false;

      try {
        await register();
        if (disposed) return;
        term.writeln(
          `\x1b[38;5;245m正在连接 ${conn.username}@${conn.host}:${conn.port} …\x1b[0m`,
        );
        const requestId = newRequestId();
        cancelRequestRef.current = requestId;
        const opened = await api.ptyOpen(
          conn.id,
          term.cols,
          term.rows,
          trustedHostKeysRef.current,
          requestId,
        );
        cancelRequestRef.current = null;
        if (disposed || cancelledRef.current) {
          void api.ptyClose(opened.sessionId).catch(() => {});
          return;
        }
        sessionId = opened.sessionId;
        sessionRef.current = opened.sessionId;
        setHostKey(opened.hostKey);
        setStatus("live");
        window.clearTimeout(stableTimer);
        stableTimer = window.setTimeout(() => {
          autoAttemptsRef.current = 0;
        }, AUTO_RECONNECT_STABLE_MS);
        const queued = early.get(sessionId);
        early.clear();
        if (queued) queued.forEach((data) => writeChunk(opened.sessionId, data));
        const pendingExit = earlyExit.get(opened.sessionId);
        const pendingClosed = earlyClosed.get(opened.sessionId);
        earlyExit.clear();
        earlyClosed.clear();
        if (pendingExit) handleExit(pendingExit);
        else if (pendingClosed) handleClosed(pendingClosed);
        scheduleFitNow();
        term.focus();
      } catch (err) {
        cancelRequestRef.current = null;
        if (disposed) return;
        if (cancelledRef.current) {
          cancelledRef.current = false;
          setStatus("idle");
          term.writeln("\x1b[33m[连接已取消]\x1b[0m");
          return;
        }
        if (
          isPtyOpenError(err) &&
          (err.kind === "accessclient_token_used" ||
            err.kind === "accessclient_terminal_unavailable")
        ) {
          stopAutoReconnect(true);
          setStatus("error");
          setErrorText(err.message);
          term.writeln(`\x1b[31m✖ ${err.message}\x1b[0m`);
          return;
        }
        if (isPtyOpenError(err) && err.kind === "host_key_unknown" && err.hostKey) {
          stopAutoReconnect(true);
          setStatus("idle");
          setPendingHostKey(err.hostKey);
          term.writeln(
            `\x1b[33m等待确认主机密钥：${err.hostKey.fingerprint}\x1b[0m`,
          );
          return;
        }
        if (isPtyOpenError(err) && err.kind === "host_key_changed" && err.hostKey) {
          stopAutoReconnect(true);
          setStatus("error");
          setHostKeyIssue(err.hostKey);
          setErrorText(err.message);
          term.writeln(`\x1b[31m✖ ${err.message}\x1b[0m`);
          return;
        }
        const message = isPtyOpenError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err);
        term.writeln(`\x1b[31m✖ ${message}\x1b[0m`);
        if (auto) {
          setStatus("closed");
          setErrorText(message);
          scheduleAutoReconnect("重连失败");
        } else {
          setStatus("error");
          setErrorText(message);
        }
      }
    };
    retryOpenRef.current = () => {
      void startPty();
    };

    /* ------------------------- browser demo REPL ------------------------- */
    const startMock = () => {
      term.writeln(
        "\x1b[1;38;5;121mShellX\x1b[0m \x1b[38;5;245mv1.0.0 · 浏览器 Mock 模式\x1b[0m",
      );
      term.writeln(
        `\x1b[38;5;245m连接\x1b[0m ${conn.username}@${conn.host}:${conn.port}  ` +
          `\x1b[38;5;245m环境\x1b[0m ${ENV_LABELS[conn.environment]}  ` +
          `\x1b[38;5;245mMCP\x1b[0m ${MCP_ACCESS_LABELS[conn.mcpAccess]}`,
      );
      term.writeln(
        "\x1b[38;5;245m这是浏览器内的模拟执行；请在桌面版中体验真实 SSH 会话。\x1b[0m",
      );
      promptRef.current();
      setStatus("live");
    };

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      const mac = isMac();

      if (mod && event.shiftKey && key === "f") {
        event.preventDefault();
        setSearchOpen(true);
        return false;
      }
      if (mod && event.shiftKey && (key === "+" || key === "=")) {
        event.preventDefault();
        applyFontSize((term.options.fontSize ?? defaultSettings().fontSize) + 1);
        return false;
      }
      if (mod && event.shiftKey && key === "-") {
        event.preventDefault();
        applyFontSize((term.options.fontSize ?? defaultSettings().fontSize) - 1);
        return false;
      }
      if (mod && event.shiftKey && key === "0") {
        event.preventDefault();
        applyFontSize(defaultSettings().fontSize);
        return false;
      }

      // Copy/paste. macOS terminals use plain Cmd+C / Cmd+V, while the
      // Windows convention is Ctrl+Shift+C / Ctrl+Shift+V (plain Ctrl+C must
      // reach the remote shell as an interrupt). macOS users expect plain
      // Cmd+C / Cmd+V, so both forms are accepted there.
      const copyKey =
        (mod && event.shiftKey && key === "c") ||
        (mac && event.metaKey && !event.shiftKey && !event.altKey && key === "c");
      const pasteKey =
        (mod && event.shiftKey && key === "v") ||
        (mac && event.metaKey && !event.shiftKey && !event.altKey && key === "v");

      if (copyKey) {
        const selection = term.getSelection();
        if (selection) {
          // Stop xterm from also sending the keystroke as input.
          event.preventDefault();
          void writeClipboardText(selection);
          return false;
        }
        return true;
      }
      if (pasteKey) {
        event.preventDefault();
        void readClipboardText().then((text) => requestPasteRef.current(text));
        return false;
      }
      return true;
    });

    const dataSub = term.onData((data) => {
      if (PTY_CAPABLE) {
        // Everything, including ESC sequences, Ctrl-C and IME output, goes
        // straight to the remote shell: that is what makes it a terminal.
        if (sessionId) void api.ptyWrite(sessionId, data).catch(() => {});
        return;
      }

      if (data === "\r") {
        const command = inputRef.current.trim();
        inputRef.current = "";
        term.write("\r\n");
        if (!command) {
          promptRef.current();
          return;
        }
        void submitRef.current(command);
        return;
      }
      if (data === "\u007f") {
        if (inputRef.current.length > 0) {
          inputRef.current = inputRef.current.slice(0, -1);
          term.write("\b \b");
        }
        return;
      }
      if (data === "\u0003") {
        inputRef.current = "";
        term.write("^C");
        promptRef.current();
        return;
      }
      if (data === "\u000c") {
        term.clear();
        promptRef.current();
        return;
      }
      if (data.startsWith("\u001b")) return;
      if (data.includes("\r") || data.includes("\n")) return;
      inputRef.current += data;
      term.write(data);
    });

    if (PTY_CAPABLE) {
      void startPty();
    } else {
      startMock();
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(fitFrame);
      fitFrame = 0;
      if (fitTimer !== undefined) window.clearTimeout(fitTimer);
      fitTimer = undefined;
      observer.disconnect();
      window.removeEventListener("resize", scheduleFitAfterLayout);
      document.removeEventListener("transitionend", onLayoutTransitionEnd);
      fitNowRef.current = () => {};
      dataSub.dispose();
      titleSub.dispose();
      bellSub.dispose();
      selectionSub.dispose();
      window.clearTimeout(selectionTimer);
      clearAutoTimers();
      window.clearTimeout(stableTimer);
      cancelReconnectRef.current = () => {};
      container.removeEventListener("paste", onNativePaste, true);
      searchAddonRef.current = null;
      unlisteners.forEach((unlisten) => unlisten());
      unlisteners = [];
      retryOpenRef.current = () => {};
      if (cancelRequestRef.current) {
        void api.ptyCancel(cancelRequestRef.current).catch(() => {});
        cancelRequestRef.current = null;
      }
      if (sessionId) void api.ptyClose(sessionId).catch(() => {});
      sessionRef.current = null;
      sizeRef.current = null;
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      container.innerHTML = "";
    };
    // `attempt` is a manual reconnect counter; a new value rebuilds the session.
  }, [connection.id, attempt]);

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => {
      // 切回标签时统一走合并后的 fit 路径，同时把新的行列数告知 PTY。
      fitNowRef.current?.();
      if (focused) terminalRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [focused, visible]);

  const toggleAgentMode = () => {
    const next = !agentMode;
    setAgentMode(next);
    agentModeRef.current = next;
    const term = terminalRef.current;
    if (!term) return;
    term.writeln("");
    term.writeln(
      next
        ? "\x1b[33m已切换为 AI Agent 模式：命令将按该连接的 MCP 授权与策略引擎判定。\x1b[0m"
        : "\x1b[38;5;114m已切换为手动模式。\x1b[0m",
    );
    promptRef.current();
  };

  const reconnect = () => {
    cancelReconnectRef.current(true);
    setApproval(null);
    setPendingHostKey(null);
    setHostKeyIssue(null);
    setErrorText(null);
    setAttempt((value) => value + 1);
  };

  const cancelConnect = () => {
    cancelledRef.current = true;
    const requestId = cancelRequestRef.current;
    if (requestId) {
      void api.ptyCancel(requestId).catch(() => {});
    }
    setStatus("idle");
    terminalRef.current?.writeln("\r\n\x1b[33m已请求取消连接…\x1b[0m");
  };

  const trustPendingHostKey = () => {
    const prompt = pendingHostKey;
    if (!prompt) return;
    const sameHost = (entry: HostKeyTrust) =>
      entry.host.toLowerCase() === prompt.host.toLowerCase() && entry.port === prompt.port;
    trustedHostKeysRef.current = [
      ...trustedHostKeysRef.current.filter((entry) => !sameHost(entry)),
      { host: prompt.host, port: prompt.port, fingerprint: prompt.fingerprint },
    ];
    setPendingHostKey(null);
    retryOpenRef.current();
  };

  const dismissPendingHostKey = () => {
    setPendingHostKey(null);
    setStatus("idle");
    terminalRef.current?.writeln("\r\n\x1b[33m已取消连接（未信任该主机密钥）\x1b[0m");
  };

  const forgetHostKeyAndRetry = async () => {
    const issue = hostKeyIssue;
    if (!issue) return;
    try {
      await api.forgetHostKey(issue.host, issue.port);
      trustedHostKeysRef.current = trustedHostKeysRef.current.filter(
        (entry) =>
          !(
            entry.host.toLowerCase() === issue.host.toLowerCase() &&
            entry.port === issue.port
          ),
      );
      setHostKeyIssue(null);
      setErrorText(null);
      retryOpenRef.current();
    } catch (err) {
      setErrorText(String(err));
    }
  };

  const copySelection = () => {
    const selection = terminalRef.current?.getSelection();
    if (selection) void writeClipboardText(selection);
    setContextMenu(null);
  };

  const pasteFromClipboard = () => {
    setContextMenu(null);
    void readClipboardText().then((text) => {
      if (text) requestPaste(text);
    });
  };

  const selectAllTerminal = () => {
    terminalRef.current?.selectAll();
    setContextMenu(null);
  };

  const clearTerminal = () => {
    terminalRef.current?.clear();
    setContextMenu(null);
  };

  const openSearchFromMenu = () => {
    setContextMenu(null);
    setSearchOpen(true);
  };

  // 所有终端操作集中定义一次：单窗格时注入终端区上方的上下文工具条，
  // 分屏时每个窗格各自保留一条紧凑的窗格工具条。标签栏只承载工作区标签，
  // 不再被终端操作挤占，应用页面标签因此始终可见。
  const paneActions = (
    <>
      {onOpenSftp && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={status !== "live"}
          title="打开 SFTP（复用当前 SSH 会话）"
          aria-label="打开 SFTP"
          className="pane-tool-secondary"
          onClick={() => onOpenSftp(connection.id)}
        >
          <FolderClosed className="size-3.5" />
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        title={`搜索终端输出（${formatCombo("ctrl+shift+f")}）`}
        aria-label="搜索终端输出"
        className="pane-tool-secondary"
        onClick={() => setSearchOpen(true)}
      >
        <Search className="size-3.5" />
      </Button>
      {onSplitRow && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={!canSplit}
          title={`左右分屏（${formatCombo(shortcut("splitColumn"))}）`}
          aria-label="左右分屏"
          className="pane-tool-secondary"
          onClick={onSplitRow}
        >
          <Columns2 className="size-3.5" />
        </Button>
      )}
      {onSplitColumn && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={!canSplit}
          title={`上下分屏（${formatCombo(shortcut("splitRow"))}）`}
          aria-label="上下分屏"
          className="pane-tool-secondary"
          onClick={onSplitColumn}
        >
          <Rows2 className="size-3.5" />
        </Button>
      )}
      {!singlePane && onClosePane && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title={`关闭窗格（${formatCombo(shortcut("closePane"))}）`}
          aria-label="关闭窗格"
          onClick={onClosePane}
        >
          <X className="size-3.5" />
        </Button>
      )}

      {PTY_CAPABLE && (
        <span
          className={cn(
            "pane-status ml-1.5 flex shrink-0 items-center gap-1.5 text-[12px]",
            STATUS_TEXT[status],
          )}
          title={STATUS_LABELS[status]}
        >
          {status === "live" && (
            <span aria-hidden className="status-dot size-1.5 rounded-full bg-success" />
          )}
          <span className="pane-status-label">{reconnectInfo ? "等待重连" : STATUS_LABELS[status]}</span>
        </span>
      )}
      {PTY_CAPABLE && hostKey && (
        <span
          className="pane-hostkey ml-1.5 max-w-40 truncate font-mono text-[12px] text-muted-foreground"
          title={`${hostKey.algorithm} ${hostKey.fingerprint}`}
        >
          {hostKey.known ? "密钥已信任" : "首次记录"} ·{" "}
          {hostKey.fingerprint.slice(0, 16)}…
        </span>
      )}
      {PTY_CAPABLE && status === "connecting" && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={cancelConnect}
          className="pane-connecting-action ml-1 font-normal"
        >
          取消
        </Button>
      )}
      {PTY_CAPABLE && reconnectInfo && (
        <span className="pane-reconnect-detail ml-1.5 shrink-0 font-mono text-[12px] text-warning">
          重连 {reconnectInfo.attempt}/{reconnectInfo.max} · {reconnectInfo.seconds}s
        </span>
      )}
      {PTY_CAPABLE && reconnectInfo && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => cancelReconnectRef.current(false)}
          className="pane-reconnect-cancel ml-1 font-normal"
        >
          取消重连
        </Button>
      )}
      {PTY_CAPABLE && !reconnectInfo && (status === "error" || status === "closed") && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={reconnect}
          className="pane-retry-action ml-1 font-normal"
        >
          重新连接
        </Button>
      )}
      {!PTY_CAPABLE && (
        <span className="pane-mcp ml-1.5 shrink-0 text-[12px] text-muted-foreground">
          MCP · {MCP_ACCESS_LABELS[connection.mcpAccess]}
        </span>
      )}
      {!PTY_CAPABLE && (
        <button
          type="button"
          aria-pressed={agentMode}
          aria-label={`命令来源：${agentMode ? "AI Agent" : "手动"}，点击切换`}
          className={cn(
            "pane-agent-toggle ml-1 flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] outline-none transition-colors duration-130 focus-visible:ring-2 focus-visible:ring-ring/60",
            agentMode
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
          onClick={toggleAgentMode}
          title="切换命令来源身份，用于演示 MCP 授权与审批策略"
        >
          <span
            aria-hidden
            className={cn(
              "pane-agent-dot size-1.5 rounded-full",
              agentMode ? "bg-primary" : "bg-muted-foreground/50",
            )}
          />
          <span className="pane-agent-label">{agentMode ? "AI Agent" : "手动"}</span>
        </button>
      )}
    </>
  );

  const toolbarSlot =
    singlePane && visible && typeof document !== "undefined"
      ? document.getElementById("terminal-context-toolbar")
      : null;

  return (
    <div
      className={cn("terminal-pane relative flex min-h-0 min-w-0 flex-col", focused && "is-focused")}
      style={style}
      onMouseDownCapture={() => onFocus?.()}
    >
      {toolbarSlot && createPortal(paneActions, toolbarSlot)}

      {!singlePane && (
        <div className="pane-toolbar flex h-9 shrink-0 items-center gap-1 border-b border-border bg-card pl-3 pr-2">
          <div className="pane-identity flex min-w-0 items-center gap-2">
            <strong className="pane-alias truncate text-[12px] font-medium text-foreground" title={connection.alias}>
              {connection.alias}
            </strong>
            <span
              className={cn(
                "pane-env shrink-0 text-[12px]",
                ENV_TEXT[connection.environment],
              )}
            >
              {ENV_LABELS[connection.environment]}
            </span>
            <span className="pane-host truncate font-mono text-[12px] text-muted-foreground">
              {connection.username}@{connection.host}:{connection.port}
            </span>
            {connection.jumpHost && (
              <span className="pane-jump shrink-0 text-[12px] text-muted-foreground">经跳板机</span>
            )}
          </div>
          <div className="pane-tools ml-auto flex shrink-0 items-center gap-0.5">
            {paneActions}
          </div>
        </div>
      )}

      {searchOpen && (
        <div className="rx-reveal flex h-10 shrink-0 items-center gap-1 border-b border-border bg-card px-3">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={searchInputRef}
            className="h-7 min-w-0 flex-1 border-0 bg-transparent px-1.5 font-mono text-[12px] text-foreground outline-none placeholder:text-muted-foreground"
            value={searchQuery}
            placeholder="搜索终端输出…"
            spellCheck={false}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              findInTerminal("next", event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                findInTerminal(event.shiftKey ? "previous" : "next");
              } else if (event.key === "Escape") {
                event.preventDefault();
                closeSearch();
              }
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title="上一个（Shift+Enter）"
            aria-label="上一个匹配"
            onClick={() => findInTerminal("previous")}
            className="text-muted-foreground hover:text-foreground"
          >
            <ChevronUp className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title="下一个（Enter）"
            aria-label="下一个匹配"
            onClick={() => findInTerminal("next")}
            className="text-muted-foreground hover:text-foreground"
          >
            <ChevronDown className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title="关闭搜索（Esc）"
            aria-label="关闭搜索"
            onClick={closeSearch}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      {errorText && PTY_CAPABLE && (
        <div className="pty-error-banner" title={errorText}>
          <span>{errorText}</span>
          {hostKeyIssue && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void forgetHostKeyAndRetry()}
            >
              移除该主机密钥并重试
            </Button>
          )}
        </div>
      )}

      <div
        className="xterm-host"
        ref={containerRef}
        onContextMenu={(event) => {
          event.preventDefault();
          setContextMenu({
            x: Math.min(event.clientX, window.innerWidth - 200),
            y: Math.min(event.clientY, window.innerHeight - 230),
          });
        }}
      />

      {contextMenu && (
        <div
          className="terminal-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            disabled={!hasSelection}
            onClick={copySelection}
          >
            复制
          </button>
          <button type="button" onClick={pasteFromClipboard}>
            粘贴
          </button>
          <button type="button" onClick={selectAllTerminal}>
            全选
          </button>
          <button type="button" onClick={openSearchFromMenu}>
            搜索
          </button>
          <button type="button" onClick={clearTerminal}>
            清屏
          </button>
        </div>
      )}

      {pendingPaste !== null && (
        <PasteConfirmDialog
          text={pendingPaste}
          onCancel={() => {
            setPendingPaste(null);
            terminalRef.current?.focus();
          }}
          onConfirm={() => {
            const text = pendingPaste;
            setPendingPaste(null);
            pasteText(text);
            terminalRef.current?.focus();
          }}
        />
      )}

      {pendingHostKey && (
        <HostKeyDialog
          hostKey={pendingHostKey}
          onTrust={trustPendingHostKey}
          onCancel={dismissPendingHostKey}
        />
      )}

      {approval && (
        <ApprovalDialog
          key={approval.id}
          approval={approval}
          onResolved={(outcome) => {
            setApproval(null);
            writeOutcome(outcome);
          }}
        />
      )}
    </div>
  );
}