import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import {
  comboFromEvent,
  defaultShortcut,
  defaultShortcuts,
  formatCombo,
  isCombinationTaken,
  isShortcutCombo,
  RESERVED_SHORTCUTS,
  SHORTCUT_ACTIONS,
  SHORTCUT_LABELS,
  type ShortcutAction,
} from "../lib/hotkeys";
import {
  defaultSettings,
  loadSettings,
  saveSettings,
  SETTINGS_EVENT,
  type AppSettings,
} from "../lib/settings";
import { THEMES, type ThemeId } from "../lib/theme";
import type { AccessClientHandlerStatus } from "../lib/types";
import { Button } from "./ui/button";
import { PillGroup } from "./ui/pill-group";
import { Switch } from "./ui/switch";
import ConfirmDialog from "./ConfirmDialog";
interface Props {
  active: boolean;
}

const SETTINGS_SECTIONS = [
  { id: "appearance", label: "外观主题" },
  { id: "terminal", label: "终端" },
  { id: "clipboard", label: "剪贴板与安全" },
  { id: "access-client", label: "AccessClient" },
  { id: "redaction", label: "输出脱敏" },
  { id: "window", label: "窗口与后台" },
  { id: "shortcuts", label: "快捷键" },
  { id: "sessions", label: "会话与日志" },
] as const;

type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

const SCROLLBACK_OPTIONS = [1000, 5000, 10000, 30000, 100000];

const THEME_PREVIEW: Record<ThemeId, { bg: string; chrome: string; fg: string; muted: string; accent: string; line: string }> = {
  midnight: { bg: "#0d0d0f", chrome: "#19191c", fg: "#f4f1ea", muted: "#6d685f", accent: "#e8a274", line: "rgba(244,241,234,0.12)" },
  graphite: { bg: "#131312", chrome: "#22221f", fg: "#f2efe8", muted: "#797369", accent: "#e8b468", line: "rgba(242,239,232,0.13)" },
  nord: { bg: "#262c38", chrome: "#323b4b", fg: "#edf1f7", muted: "#7f8da5", accent: "#92cbd9", line: "rgba(218,228,243,0.16)" },
  daylight: { bg: "#fbf9f4", chrome: "#ece7dd", fg: "#211d18", muted: "#a39a8c", accent: "#96502a", line: "rgba(33,29,24,0.14)" },
};

export default function SettingsDrawer({ active }: Props) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>("appearance");
  const scrollRef = useRef<HTMLDivElement>(null);
  // While a nav click drives the smooth scroll, the scroll listener must not
  // second-guess the highlight: sections passed on the way would flash the old
  // tab before the new one arrives.
  const scrollLock = useRef<SettingsSectionId | null>(null);
  const settleTimer = useRef<number | null>(null);
  // Pending switch to the AccessClient protocol handler confirmation.
  const [pendingAccessClient, setPendingAccessClient] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [redactionText, setRedactionText] = useState("");
  const [redactionBusy, setRedactionBusy] = useState(false);
  const [redactionError, setRedactionError] = useState<string | null>(null);
  const [redactionNotice, setRedactionNotice] = useState<string | null>(null);
  const [accessClientHandler, setAccessClientHandler] =
    useState<AccessClientHandlerStatus | null>(null);
  const [accessClientHandlerBusy, setAccessClientHandlerBusy] = useState(false);
  const [accessClientHandlerError, setAccessClientHandlerError] = useState<
    string | null
  >(null);
  const [accessClientHandlerNotice, setAccessClientHandlerNotice] = useState<
    string | null
  >(null);
  const [recordingShortcut, setRecordingShortcut] = useState<ShortcutAction | null>(null);
  const [shortcutError, setShortcutError] = useState<string | null>(null);

  useEffect(() => {
    const onSettings = (event: Event) => {
      setSettings((event as CustomEvent<AppSettings>).detail);
    };
    window.addEventListener(SETTINGS_EVENT, onSettings);
    return () => window.removeEventListener(SETTINGS_EVENT, onSettings);
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void api
      .getRedactionRules()
      .then((rules) => {
        if (!cancelled) setRedactionText(rules.join("\n"));
      })
      .catch((err) => {
        if (!cancelled) setRedactionError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setAccessClientHandlerError(null);
    void api
      .getAccessClientHandler()
      .then((status) => {
        if (!cancelled) setAccessClientHandler(status);
      })
      .catch((err) => {
        if (!cancelled) setAccessClientHandlerError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  // Leaving the page abandons shortcut capture; no listener outlives the page.
  useEffect(() => {
    if (!active) {
      setRecordingShortcut(null);
      setShortcutError(null);
    }
  }, [active]);

  useEffect(() => {
    if (!recordingShortcut || !active) return;
    const root = document.documentElement;
    root.dataset.shortcutRecording = "true";
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecordingShortcut(null);
        setShortcutError(null);
        return;
      }
      const combo = comboFromEvent(event);
      if (!combo || !isShortcutCombo(combo)) {
        setShortcutError("请按下包含 Ctrl / Alt / Cmd 的组合键（不能只用 Shift）");
        return;
      }
      if (isCombinationTaken(combo)) {
        setShortcutError(
          RESERVED_SHORTCUTS[combo]
            ? `「${formatCombo(combo)}」被终端保留，请换一个组合`
            : `「${formatCombo(combo)}」是 macOS 系统快捷键，无法绑定`,
        );
        return;
      }
      const conflict = SHORTCUT_ACTIONS.find(
        (action) =>
          action !== recordingShortcut && settings.shortcuts[action] === combo,
      );
      if (conflict) {
        setShortcutError(
          `「${formatCombo(combo)}」已用于「${SHORTCUT_LABELS[conflict]}」`,
        );
        return;
      }
      const next = {
        ...settings,
        shortcuts: { ...settings.shortcuts, [recordingShortcut]: combo },
      };
      setSettings(next);
      saveSettings(next);
      setRecordingShortcut(null);
      setShortcutError(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      delete root.dataset.shortcutRecording;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [recordingShortcut, settings, active]);

  const resetShortcuts = () => {
    const next = { ...settings, shortcuts: defaultShortcuts() };
    setSettings(next);
    saveSettings(next);
    setRecordingShortcut(null);
    setShortcutError(null);
  };

  const saveRedaction = async () => {
    const patterns = redactionText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    setRedactionBusy(true);
    setRedactionError(null);
    setRedactionNotice(null);
    try {
      await api.setRedactionRules(patterns);
      setRedactionNotice(
        patterns.length > 0
          ? `已生效：${patterns.length} 条自定义规则`
          : "已清空自定义规则，内置规则仍然生效",
      );
    } catch (err) {
      setRedactionError(String(err));
    } finally {
      setRedactionBusy(false);
    }
  };

  const changeAccessClientHandler = async (enabled: boolean) => {
    setAccessClientHandlerBusy(true);
    setAccessClientHandlerError(null);
    setAccessClientHandlerNotice(null);
    try {
      const status = await api.setAccessClientHandler(enabled);
      setAccessClientHandler(status);
      setAccessClientHandlerNotice(
        enabled
          ? "已接管 accessclient://；从齐治门户点击访问会直接唤起 ShellX。"
          : "已取消接管，恢复系统原有的 AccessClient 处理器。",
      );
    } catch (err) {
      setAccessClientHandlerError(String(err));
    } finally {
      setAccessClientHandlerBusy(false);
    }
  };

  const update = (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveSettings(next);
  };

  const finishScrollLock = useCallback(() => {
    if (settleTimer.current !== null) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
    scrollLock.current = null;
  }, []);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    // Chromium (WebView2) reports the true end of a programmatic smooth scroll.
    container.addEventListener("scrollend", finishScrollLock);
    return () => {
      container.removeEventListener("scrollend", finishScrollLock);
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    };
  }, [finishScrollLock]);

  // Any direct input from the user takes the scroll back immediately.
  const takeOverScroll = () => {
    if (scrollLock.current === null) return;
    finishScrollLock();
  };

  const jumpToSection = (id: SettingsSectionId) => {
    const container = scrollRef.current;
    const target = document.getElementById("settings-" + id);
    // The highlight follows the intent immediately.
    setActiveSection(id);
    if (!container || !target) return;
    if (settleTimer.current !== null) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
    const containerTop = container.getBoundingClientRect().top;
    const delta = target.getBoundingClientRect().top - containerTop;
    if (Math.abs(delta) <= 2) {
      scrollLock.current = null;
      return;
    }
    // Lock the scroll spy for the duration of the journey so sections passed
    // on the way cannot pull the highlight back to where we came from.
    scrollLock.current = id;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    const destinationTop = Math.min(
      maxScroll,
      Math.max(0, container.scrollTop + delta - (parseFloat(getComputedStyle(target).scrollMarginTop) || 0)),
    );
    const distance = Math.abs(destinationTop - container.scrollTop);
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    // Fallback for engines without `scrollend`: a generous estimate of the
    // smooth-scroll duration for this distance.
    const settleMs = reduced ? 50 : Math.min(1400, 380 + distance * 0.45);
    settleTimer.current = window.setTimeout(finishScrollLock, settleMs);
  };

  const trackSettingsScroll = () => {
    const container = scrollRef.current;
    if (!container) return;
    // While a nav click drives the scroll, the highlight belongs to that click.
    if (scrollLock.current !== null) return;
    const top = container.getBoundingClientRect().top;
    let current: SettingsSectionId = SETTINGS_SECTIONS[0].id;
    for (const item of SETTINGS_SECTIONS) {
      const section = document.getElementById("settings-" + item.id);
      if (section && section.getBoundingClientRect().top - top <= 96) {
        current = item.id;
      }
    }
    const atBottom =
      container.scrollTop + container.clientHeight >= container.scrollHeight - 4;
    if (atBottom && container.scrollHeight > container.clientHeight + 8) {
      current = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id;
    }
    setActiveSection((previous) => (previous === current ? previous : current));
  };

  return (
    <section
      className="settings-page workspace-panel"
      aria-label="设置"
      hidden={!active}
      data-active={active || undefined}
    >
      <header className="workspace-page-head settings-page-head">
        <div className="workspace-page-heading">
          <span className="workspace-kicker">ShellX · 本机偏好</span>
          <h2>设置</h2>
          <p>终端外观、剪贴板与安全策略。修改立即生效，仅保存在这台设备。</p>
        </div>
        <span className="settings-local-note">自动保存 · 仅本机</span>
      </header>

      <div className="settings-shell">
        <nav className="settings-nav" aria-label="设置分区">
          <span className="settings-nav-title">偏好分类</span>
          {SETTINGS_SECTIONS.map((item, index) => {
            const selected = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="settings-nav-item"
                data-active={selected || undefined}
                aria-current={selected ? "location" : undefined}
                onClick={() => jumpToSection(item.id)}
              >
                <span className="settings-nav-index" aria-hidden>
                  {String(index + 1).padStart(2, "0")}
                </span>
                {item.label}
              </button>
            );
          })}
        </nav>

        <div
          ref={scrollRef}
          className="settings-scroll rx-scroll"
          onScroll={trackSettingsScroll}
          onWheel={takeOverScroll}
          onTouchStart={takeOverScroll}
          onKeyDown={takeOverScroll}
          onMouseDown={takeOverScroll}
        >
        <div className="settings-body">
          <section id="settings-appearance" data-settings-section="appearance" className="settings-section">
            <h3>外观主题</h3>

            <div className="theme-grid" role="radiogroup" aria-label="界面主题">
              {THEMES.map((theme) => {
                const preview = THEME_PREVIEW[theme.id];
                const selected = settings.theme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-selected={selected || undefined}
                    className="theme-card"
                    title={theme.description}
                    onClick={() => update({ theme: theme.id })}
                  >
                    <span
                      className="theme-preview"
                      aria-hidden
                      style={{ background: preview.bg, borderColor: preview.line }}
                    >
                      <span className="theme-preview-rail" style={{ background: preview.chrome, borderColor: preview.line }}>
                        <i style={{ background: preview.accent }} />
                        <i style={{ background: preview.muted }} />
                        <i style={{ background: preview.muted }} />
                      </span>
                      <span className="theme-preview-main">
                        <span className="theme-preview-bar" style={{ background: preview.chrome, borderColor: preview.line }}>
                          <i style={{ background: preview.fg }} />
                          <i style={{ background: preview.muted }} />
                        </span>
                        <span className="theme-preview-lines">
                          <i style={{ background: preview.fg, width: "44%" }} />
                          <i style={{ background: preview.muted, width: "70%" }} />
                          <i style={{ background: preview.accent, width: "30%" }} />
                          <i style={{ background: preview.muted, width: "56%" }} />
                        </span>
                      </span>
                    </span>
                    <span className="theme-card-copy">
                      <strong>{theme.label}</strong>
                      <span>{theme.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section id="settings-terminal" data-settings-section="terminal" className="settings-section">
            <h3>终端</h3>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>字号</strong>
                <span className="muted small">终端文字的像素大小</span>
              </span>
              <input
                type="range"
                min={10}
                max={24}
                step={1}
                value={settings.fontSize}
                onChange={(event) => update({ fontSize: Number(event.target.value) })}
              />
              <span className="settings-value">{settings.fontSize} px</span>
            </label>

            <div className="settings-row settings-row-stacked">
              <span className="settings-copy">
                <strong>回滚缓冲</strong>
                <span className="muted small">保留的历史输出行数</span>
              </span>
              <PillGroup
                aria-label="回滚缓冲"
                value={settings.scrollback}
                onChange={(scrollback) => update({ scrollback })}
                options={SCROLLBACK_OPTIONS.map((value) => ({
                  value,
                  label: `${value / 1000}K 行`,
                  title: `${value.toLocaleString()} 行`,
                }))}
              />
            </div>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>光标闪烁</strong>
                <span className="muted small">关闭可减少远程桌面下的重绘</span>
              </span>
              <Switch
                aria-label="光标闪烁"
                checked={settings.cursorBlink}
                onCheckedChange={(cursorBlink) => update({ cursorBlink })}
              />
            </label>
          </section>

          <section id="settings-clipboard" data-settings-section="clipboard" className="settings-section">
            <h3>剪贴板与安全</h3>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>多行粘贴确认</strong>
                <span className="muted small">
                  粘贴包含换行或超长文本时先预览确认
                </span>
              </span>
              <Switch
                aria-label="多行粘贴确认"
                checked={settings.pasteWarning}
                onCheckedChange={(pasteWarning) => update({ pasteWarning })}
              />
            </label>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>选中即复制</strong>
                <span className="muted small">选中终端文本后自动写入剪贴板</span>
              </span>
              <Switch
                aria-label="选中即复制"
                checked={settings.copyOnSelect}
                onCheckedChange={(copyOnSelect) => update({ copyOnSelect })}
              />
            </label>
          </section>

          <section id="settings-access-client" data-settings-section="access-client" className="settings-section">
            <h3>AccessClient 自动接管</h3>
            <p className="muted small">
              开启后，齐治门户的「访问」会直接唤起 ShellX，不需要再从网页请求里复制
              accessclient:// 链接。仅注册到当前 Windows 用户；RDP
              等非 SFTP/终端链接会转交原 AccessClient，首次接管时浏览器可能弹一次系统确认。
            </p>

            {!accessClientHandler && !accessClientHandlerError && (
              <p className="muted small">读取协议状态中…</p>
            )}

            {accessClientHandler?.supported && (
              <label className="settings-row">
                <span className="settings-copy">
                  <strong>接管 accessclient:// 链接</strong>
                  <span className="muted small">
                    取消后恢复系统原有的 AccessClient 处理器
                  </span>
                </span>
                <Switch
                  aria-label="接管 accessclient:// 链接"
                  checked={accessClientHandler.registered}
                  disabled={accessClientHandlerBusy}
                  onCheckedChange={(registered) => {
                    if (registered) {
                      setPendingAccessClient(true);
                    } else {
                      void changeAccessClientHandler(false);
                    }
                  }}
                />
              </label>
            )}

            {accessClientHandler && !accessClientHandler.supported && (
              <p className="muted small">
                当前平台不支持自动接管；仍可从 SFTP 面板或命令面板手动粘贴链接。
              </p>
            )}

            {accessClientHandler?.supported &&
              !accessClientHandler.originalCommand && (
                <p className="muted small">
                  未找到原 AccessClient 处理器；非 SFTP/终端链接将无法转交。
                </p>
              )}

            {accessClientHandlerError && (
              <div className="form-error">{accessClientHandlerError}</div>
            )}
            {accessClientHandlerNotice && (
              <p className="muted small">{accessClientHandlerNotice}</p>
            )}
          </section>

          <section id="settings-redaction" data-settings-section="redaction" className="settings-section">
            <h3>输出脱敏</h3>
            <p className="muted small">
              命令输出交给 Agent 或写入审计前会先脱敏；内置规则始终生效，自定义规则每行一条正则，命中内容替换为
              [REDACTED]。
            </p>
            <textarea
              className="settings-textarea"
              rows={4}
              spellCheck={false}
              placeholder={"例如：\\bdeploy-[0-9]{6}\\b"}
              value={redactionText}
              onChange={(event) => setRedactionText(event.target.value)}
            />
            {redactionError && <div className="form-error">{redactionError}</div>}
            {redactionNotice && <p className="muted small">{redactionNotice}</p>}
            <div className="flex justify-end">
              <Button
                size="sm"
                disabled={redactionBusy}
                onClick={() => void saveRedaction()}
              >
                {redactionBusy ? "保存中…" : "保存脱敏规则"}
              </Button>
            </div>
          </section>

          <section id="settings-window" data-settings-section="window" className="settings-section">
            <h3>窗口与后台</h3>

            <div className="settings-row settings-row-stacked">
              <span className="settings-copy">
                <strong>关闭窗口时</strong>
                <span className="muted small">
                  点 × 或 Alt+F4 后的行为，关闭确认里的「不要再询问」也会改这里
                </span>
              </span>
              <PillGroup
                aria-label="关闭窗口时"
                value={settings.closeBehavior}
                onChange={(closeBehavior) => update({ closeBehavior })}
                options={[
                  { value: "ask" as const, label: "每次询问" },
                  { value: "tray" as const, label: "最小化到托盘" },
                  { value: "exit" as const, label: "直接退出" },
                ]}
              />
            </div>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>启动时最小化到托盘</strong>
                <span className="muted small">
                  启动后不显示窗口，仅保留托盘图标与后台服务
                </span>
              </span>
              <Switch
                aria-label="启动时最小化到托盘"
                checked={settings.startMinimized}
                onCheckedChange={(startMinimized) =>
                  update({ startMinimized })
                }
              />
            </label>
          </section>

          <section id="settings-shortcuts" data-settings-section="shortcuts" className="settings-section">
            <h3>快捷键</h3>
            <p className="muted small">
              点击「修改」后按下组合键，需包含 Ctrl / Alt / Cmd；终端内的搜索与字号快捷键保持固定。
            </p>
            {SHORTCUT_ACTIONS.map((action) => {
              const combo = settings.shortcuts[action];
              const recording = recordingShortcut === action;
              return (
                <div className="settings-row" key={action}>
                  <span className="settings-copy">
                    <strong>{SHORTCUT_LABELS[action]}</strong>
                    <span className="muted small">
                      {combo === defaultShortcut(action)
                        ? "默认"
                        : combo
                          ? "自定义"
                          : "未绑定"}
                    </span>
                  </span>
                  <kbd
                    className={`rx-kbd h-auto min-h-5 py-1 ${
                      recording
                        ? "bg-primary/10 text-primary"
                        : "bg-accent text-muted-foreground"
                    }`}
                  >
                    {recording ? "按下组合键…" : formatCombo(combo)}
                  </kbd>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setShortcutError(null);
                      setRecordingShortcut(recording ? null : action);
                    }}
                  >
                    {recording ? "取消" : "修改"}
                  </Button>
                </div>
              );
            })}
            {shortcutError && <div className="form-error">{shortcutError}</div>}
            <div className="flex justify-end">
              <Button size="sm" variant="ghost" onClick={resetShortcuts}>
                恢复默认
              </Button>
            </div>
          </section>

          <section id="settings-sessions" data-settings-section="sessions" className="settings-section">
            <h3>会话与日志</h3>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>启动时恢复工作区</strong>
                <span className="muted small">
                  记住标签、分屏与自定义标题，启动后自动重连
                </span>
              </span>
              <Switch
                aria-label="启动时恢复工作区"
                checked={settings.restoreWorkspace}
                onCheckedChange={(restoreWorkspace) =>
                  update({ restoreWorkspace })
                }
              />
            </label>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>记录终端输出</strong>
                <span className="muted small">
                  原始 PTY 输出写入应用数据目录 sessions/日期/会话ID.log
                </span>
              </span>
              <Switch
                aria-label="记录终端输出"
                checked={settings.sessionLogging}
                onCheckedChange={(sessionLogging) =>
                  update({ sessionLogging })
                }
              />
            </label>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>审计日志保留</strong>
                <span className="muted small">
                  超过天数的 audit-日期.jsonl 会在启动时清理，0 表示永久保留
                </span>
              </span>
              <input
                type="number"
                min={0}
                max={3650}
                step={1}
                value={settings.auditRetentionDays}
                onChange={(event) =>
                  update({ auditRetentionDays: Number(event.target.value) })
                }
              />
              <span className="settings-value">天</span>
            </label>
          </section>

          <p className="settings-note">
            设置立即生效并应用到所有终端标签。会话日志可能包含敏感输出，请谨慎开启。主题会应用到界面与终端；图标自定义将在后续版本加入。
          </p>

          <div className="settings-foot">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSettings(defaultSettings());
                saveSettings(defaultSettings());
              }}
            >
              恢复默认
            </Button>
          </div>
        </div>
        </div>
      </div>

      {pendingAccessClient && (
        <ConfirmDialog
          title="接管 accessclient:// 链接？"
          description="当前用户的 accessclient:// 链接将交给 ShellX 打开；RDP 等非 SFTP/终端链接会转交原 AccessClient。"
          confirmLabel="接管"
          onCancel={() => setPendingAccessClient(false)}
          onConfirm={() => {
            setPendingAccessClient(false);
            void changeAccessClientHandler(true);
          }}
        />
      )}
    </section>
  );
}
