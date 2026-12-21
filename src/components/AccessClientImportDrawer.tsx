import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { api, isTauri } from "../lib/api";
import type { AccessClientImport } from "../lib/types";
import { Button } from "./ui/button";
import DrawerShell from "./shell/DrawerShell";

interface Props {
  open: boolean;
  onClose: () => void;
  onImported: (result: AccessClientImport) => void | Promise<void>;
}

/**
 * Import a QiZhi AccessClient launcher link. The link contains a one-time
 * password, so this component only forwards it to the Rust command and clears
 * it immediately after the import.
 */
export default function AccessClientImportDrawer({
  open,
  onClose,
  onImported,
}: Props) {
  const [link, setLink] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) return;
    setLink("");
    setError(null);
    setImporting(false);
  }, [open]);

  const submit = async () => {
    const value = link.trim();
    if (!value || importing) return;
    setImporting(true);
    setError(null);
    try {
      const result = await api.importAccessClientLink(value);
      setLink("");
      await onImported(result);
    } catch (err) {
      setError(String(err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <DrawerShell
      open={open}
      onClose={onClose}
      label="导入 AccessClient 链接"
      size="md"
      footer={
        <>
          <div className="muted small">
            导入后自动打开终端或 SFTP；首次连接会确认网关主机密钥。
          </div>
          <div className="drawer-foot-actions">
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button
              type="button"
              disabled={!link.trim() || importing || !isTauri()}
              onClick={() => void submit()}
            >
              {importing ? "导入中…" : "导入并连接"}
            </Button>
          </div>
        </>
      }
    >
      <div className="drawer-head">
        <div>
          <h2>导入 AccessClient 链接</h2>
          <p className="muted">
            粘贴齐治 AccessClient 的 <code>accessclient://</code> 链接。
            ShellX 会直接连接堡垒机网关，不再启动 LoaderShell / WinSCP。
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="关闭">
            <X className="size-4" aria-hidden="true" />
          </Button>
      </div>

      <div className="import-body">
        <textarea
          className="settings-textarea"
          value={link}
          onChange={(event) => setLink(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
          placeholder="accessclient://eJx9..."
          spellCheck={false}
          autoFocus
          aria-label="AccessClient 链接"
        />

        <div className="import-warnings">
          链接包含一次性口令，仅用于本次导入并写入系统凭据存储；ShellX
          不会把它写进连接文件、审计日志或会话输出。口令过期后重新从齐治门户复制链接导入即可。
        </div>

        <div className="muted small">
          不想每次手动复制？到「设置 → AccessClient
          自动接管」开启后，齐治门户的「访问」会直接唤起 ShellX。
        </div>

        <div className="muted small">
          支持 <code>winscp</code> / <code>xftp</code>（SFTP）和{" "}
          <code>putty</code>（终端）。网关地址、账号和口令都从链接中读取，
          不需要在 ShellX 里另配跳板机。环境会按目标名称推断，无法判断时按生产处理，
          导入后可在连接编辑器中调整。
        </div>

        {!isTauri() && (
          <div className="form-error">
            浏览器 Mock 模式不支持真实 SSH，请使用桌面版导入。
          </div>
        )}
        {error && <div className="form-error">{error}</div>}
      </div>
    </DrawerShell>
  );
}
