import { describe, expect, it } from "vitest";
import { deriveAuditView } from "./auditView";

const base = { source: "user", detail: "命令执行完成（浏览器 Mock）" } as const;

describe("deriveAuditView", () => {
  it("treats command entries as command executions and completed ones as successful", () => {
    expect(deriveAuditView({ ...base, command: "ls -la", action: "allow", exitCode: 0 })).toEqual({
      operation: "command.exec",
      outcome: "success",
    });
  });

  it("does not report blocked or rejected commands as allowed", () => {
    expect(deriveAuditView({ ...base, command: "rm -rf /", action: "block" })).toEqual({
      operation: "command.exec",
      outcome: "blocked",
    });
    expect(deriveAuditView({ ...base, command: "docker rm worker-old", action: "block", approval: "rejected" })).toEqual({
      operation: "command.exec",
      outcome: "rejected",
    });
  });

  it("distinguishes pending approvals from executed commands", () => {
    expect(deriveAuditView({ ...base, command: "systemctl restart api", action: "require_approval" })).toEqual({
      operation: "command.exec",
      outcome: "pending",
    });
    expect(deriveAuditView({ ...base, command: "systemctl restart api", action: "allow", approval: "approved", exitCode: 0 })).toEqual({
      operation: "command.exec",
      outcome: "success",
    });
  });

  it("maps non-zero exit codes to failed and allows status-only entries", () => {
    expect(deriveAuditView({ ...base, command: "false", action: "allow", exitCode: 1 }).outcome).toBe("failed");
    expect(deriveAuditView({ ...base, action: "allow" }).outcome).toBe("allowed");
  });

  it("preserves explicit backend fields", () => {
    expect(deriveAuditView({ ...base, operation: "sftp.read", outcome: "failed", command: "cat /etc/hosts", action: "allow", exitCode: 0 })).toEqual({
      operation: "sftp.read",
      outcome: "failed",
    });
  });

  it("derives non-command operations from their audit detail", () => {
    expect(deriveAuditView({ ...base, detail: "SFTP 读取完成", action: "allow", outcome: "success" }).operation).toBe("sftp");
    expect(deriveAuditView({ ...base, detail: "新增端口转发规则", action: "allow" }).operation).toBe("forward");
    expect(deriveAuditView({ ...base, detail: "打开交互终端", action: "allow" }).operation).toBe("terminal");
    expect(deriveAuditView({ ...base, detail: "其他事件", action: "allow" }).operation).toBe("system");
  });
});
