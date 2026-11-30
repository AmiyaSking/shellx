import { useEffect, useState } from "react";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  SETTINGS_EVENT,
  type AppSettings,
  type CloseBehavior,
} from "../lib/settings";
import { THEMES } from "../lib/theme";
import { Button } from "./ui/button";
import DrawerShell from "./shell/DrawerShell";

interface Props {
  open: boolean;
  onClose: () => void;
}

const SCROLLBACK_OPTIONS = [1000, 5000, 10000, 30000, 100000];

export default function SettingsDrawer({ open, onClose }: Props) {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  useEffect(() => {
    const onSettings = (event: Event) => {
      setSettings((event as CustomEvent<AppSettings>).detail);
    };
    window.addEventListener(SETTINGS_EVENT, onSettings);
    return () => window.removeEventListener(SETTINGS_EVENT, onSettings);
  }, []);

  const update = (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveSettings(next);
  };

  return (
    <DrawerShell open={open} onClose={onClose} label="设置">
        <div className="drawer-head">
          <div>
            <h2>设置</h2>
            <p className="muted">终端外观与剪贴板行为，保存在本机。</p>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="关闭">
            ×
          </Button>
        </div>

        <div className="settings-body">
          <section className="settings-section">
            <h3>外观主题</h3>

            <div className="theme-grid" role="radiogroup" aria-label="界面主题">
              {THEMES.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  role="radio"
                  aria-checked={settings.theme === theme.id}
                  className={`theme-card${settings.theme === theme.id ? " is-active" : ""}`}
                  onClick={() => update({ theme: theme.id })}
                >
                  <span
                    className={`theme-swatch theme-swatch-${theme.id}`}
                    aria-hidden="true"
                  />
                  <span className="settings-copy">
                    <strong>{theme.label}</strong>
                    <span className="muted small">{theme.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="settings-section">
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
              <span className="settings-value">{settings.fontSize}</span>
            </label>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>回滚缓冲</strong>
                <span className="muted small">保留的历史输出行数</span>
              </span>
              <select
                value={settings.scrollback}
                onChange={(event) =>
                  update({ scrollback: Number(event.target.value) })
                }
              >
                {SCROLLBACK_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value.toLocaleString()} 行
                  </option>
                ))}
              </select>
            </label>

            <label className="settings-row settings-check">
              <span className="settings-copy">
                <strong>光标闪烁</strong>
                <span className="muted small">关闭可减少远程桌面下的重绘</span>
              </span>
              <input
                type="checkbox"
                checked={settings.cursorBlink}
                onChange={(event) => update({ cursorBlink: event.target.checked })}
              />
            </label>
          </section>

          <section className="settings-section">
            <h3>剪贴板与安全</h3>

            <label className="settings-row settings-check">
              <span className="settings-copy">
                <strong>多行粘贴确认</strong>
                <span className="muted small">
                  粘贴包含换行或超长文本时先预览确认
                </span>
              </span>
              <input
                type="checkbox"
                checked={settings.pasteWarning}
                onChange={(event) => update({ pasteWarning: event.target.checked })}
              />
            </label>

            <label className="settings-row settings-check">
              <span className="settings-copy">
                <strong>选中即复制</strong>
                <span className="muted small">选中终端文本后自动写入剪贴板</span>
              </span>
              <input
                type="checkbox"
                checked={settings.copyOnSelect}
                onChange={(event) => update({ copyOnSelect: event.target.checked })}
              />
            </label>
          </section>

          <section className="settings-section">
            <h3>窗口与后台</h3>

            <label className="settings-row">
              <span className="settings-copy">
                <strong>关闭窗口时</strong>
                <span className="muted small">
                  点 × 或 Alt+F4 后的行为，关闭确认里的「不要再询问」也会改这里
                </span>
              </span>
              <select
                value={settings.closeBehavior}
                onChange={(event) =>
                  update({
                    closeBehavior: event.target.value as CloseBehavior,
                  })
                }
              >
                <option value="ask">每次询问</option>
                <option value="tray">最小化到托盘</option>
                <option value="exit">直接退出</option>
              </select>
            </label>

            <label className="settings-row settings-check">
              <span className="settings-copy">
                <strong>启动时最小化到托盘</strong>
                <span className="muted small">
                  启动后不显示窗口，仅保留托盘图标与后台服务
                </span>
              </span>
              <input
                type="checkbox"
                checked={settings.startMinimized}
                onChange={(event) =>
                  update({ startMinimized: event.target.checked })
                }
              />
            </label>
          </section>

          <section className="settings-section">
            <h3>会话与日志</h3>

            <label className="settings-row settings-check">
              <span className="settings-copy">
                <strong>启动时恢复工作区</strong>
                <span className="muted small">
                  记住标签、分屏与自定义标题，启动后自动重连
                </span>
              </span>
              <input
                type="checkbox"
                checked={settings.restoreWorkspace}
                onChange={(event) =>
                  update({ restoreWorkspace: event.target.checked })
                }
              />
            </label>

            <label className="settings-row settings-check">
              <span className="settings-copy">
                <strong>记录终端输出</strong>
                <span className="muted small">
                  原始 PTY 输出写入应用数据目录 sessions/日期/会话ID.log
                </span>
              </span>
              <input
                type="checkbox"
                checked={settings.sessionLogging}
                onChange={(event) =>
                  update({ sessionLogging: event.target.checked })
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
            设置立即生效并应用到所有终端标签。会话日志可能包含敏感输出，请谨慎开启。主题会应用到界面与终端；图标与快捷键自定义将在后续版本加入。
          </p>

          <div className="settings-foot">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSettings(DEFAULT_SETTINGS);
                saveSettings(DEFAULT_SETTINGS);
              }}
            >
              恢复默认
            </Button>
          </div>
        </div>
    </DrawerShell>
  );
}
