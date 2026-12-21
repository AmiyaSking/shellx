export type WorkspacePageId = "settings" | "mcp" | "audit";

export interface WorkspacePageMeta {
  id: WorkspacePageId;
  title: string;
}

export const WORKSPACE_PAGE_META: Record<WorkspacePageId, WorkspacePageMeta> = {
  settings: { id: "settings", title: "设置" },
  mcp: { id: "mcp", title: "MCP" },
  audit: { id: "audit", title: "审计与活动" },
};
