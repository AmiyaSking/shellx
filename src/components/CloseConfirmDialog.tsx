import { useEffect, useState } from "react";
import type { CloseAction } from "../lib/api";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";

interface Props {
  /** Live PTY sessions at the moment the window close was requested. */
  sessions: number;
  /** `remember` persists the chosen action as the new default close behavior. */
  onChoose: (action: CloseAction, remember: boolean) => void;
}

/**
 * Second confirmation for closing the window. The backend keeps the process
 * alive until this answers, so "取消" leaves everything running untouched.
 */
export default function CloseConfirmDialog({ sessions, onChoose }: Props) {
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onChoose("cancel", false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChoose]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => onChoose("cancel", false)}
    >
      <div
        className="modal exit-modal"
        role="dialog"
        aria-modal="true"
        aria-label="关闭 ShellX"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2>关闭 ShellX 窗口？</h2>
            <p className="muted">
              关闭后不会保留终端输出，请先确认没有正在执行的任务。
            </p>
          </div>
        </div>

        <div className="exit-body">
          {sessions > 0 ? (
            <p className="exit-warning">
              当前有 {sessions} 个活动会话，直接退出会立即断开。
            </p>
          ) : (
            <p className="muted small">当前没有活动会话。</p>
          )}
        </div>

        <div className="modal-foot">
          <label
            className="exit-remember"
            title="勾选后按本次选择执行，可在设置 → 窗口与后台中修改"
          >
            <Checkbox
              checked={remember}
              onCheckedChange={(checked) => setRemember(checked === true)}
            />
            <span>不要再询问</span>
          </label>
          <div className="modal-foot-right">
            <Button onClick={() => onChoose("tray", remember)}>
              最小化到托盘
            </Button>
            <Button
              variant="destructive"
              onClick={() => onChoose("exit", remember)}
            >
              直接退出
            </Button>
            <Button
              variant="outline"
              onClick={() => onChoose("cancel", false)}
              autoFocus
            >
              取消
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
