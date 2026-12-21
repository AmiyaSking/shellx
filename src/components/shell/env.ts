import type { Environment } from "@/lib/types";

/** 环境身份用文字表达；颜色只承担语义强调（生产更醒目），不再用彩色圆点铺满列表。 */
export const ENV_TEXT: Record<Environment, string> = {
  dev: "text-muted-foreground",
  staging: "text-warning",
  prod: "text-destructive",
};

/** 仅用于终端标签/状态栏等表示「会话存活」的位置。 */
export const ENV_DOT: Record<Environment, string> = {
  dev: "bg-success",
  staging: "bg-warning",
  prod: "bg-destructive",
};

/** 旧组件兼容保留，新界面优先使用 ENV_TEXT。 */
export const ENV_BADGE: Record<Environment, string> = {
  dev: "text-muted-foreground",
  staging: "text-warning",
  prod: "text-destructive",
};
