import type { AuditEntry } from "./types";

type AuditViewInput = Pick<AuditEntry, "action"> &
  Partial<Pick<AuditEntry, "operation" | "outcome" | "approval" | "command" | "detail" | "exitCode">>;

export interface AuditView {
  operation: string;
  outcome: string;
}

/**
 * Audit rows persisted by older backends may omit derived fields even though the
 * facets count them. Resolve the same meaning on the client so the ledger never
 * labels a blocked or rejected command as allowed.
 */
export function deriveAuditView(entry: AuditViewInput): AuditView {
  const detail = entry.detail ?? "";
  const operation =
    entry.operation ||
    (entry.command
      ? "command.exec"
      : detail.includes("SFTP")
        ? "sftp"
        : detail.includes("转发")
          ? "forward"
          : detail.includes("终端")
            ? "terminal"
            : "system");
  const outcome =
    entry.outcome ||
    (entry.action === "block"
      ? entry.approval === "rejected"
        ? "rejected"
        : "blocked"
      : entry.action === "require_approval" && !entry.approval
        ? "pending"
        : entry.exitCode != null
          ? entry.exitCode === 0
            ? "success"
            : "failed"
          : "allowed");
  return { operation, outcome };
}
