import type { Environment } from "@/lib/types";

export const ENV_DOT: Record<Environment, string> = {
  dev: "bg-success",
  staging: "bg-warning",
  prod: "bg-destructive",
};

export const ENV_BADGE: Record<Environment, string> = {
  dev: "bg-success/10 text-success",
  staging: "bg-warning/10 text-warning",
  prod: "bg-destructive/10 text-destructive",
};
