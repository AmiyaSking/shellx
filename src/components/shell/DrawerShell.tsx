import type { ComponentProps, ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";

/** Drawer width tiers. Pick from this list so side panels stay comparable. */
const WIDTHS = { sm: 500, md: 600, lg: 880, xl: 1120 } as const;

export type DrawerSize = keyof typeof WIDTHS;

interface Props {
  open: boolean;
  onClose: () => void;
  label: string;
  size?: DrawerSize;
  /** Pinned above the bottom edge, outside the scrollable body. */
  footer?: ReactNode;
  onEscapeKeyDown?: ComponentProps<typeof SheetContent>["onEscapeKeyDown"];
  onInteractOutside?: ComponentProps<typeof SheetContent>["onInteractOutside"];
  children: ReactNode;
}

export default function DrawerShell({
  open,
  onClose,
  label,
  size = "sm",
  footer,
  onEscapeKeyDown,
  onInteractOutside,
  children,
}: Props) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        onEscapeKeyDown={onEscapeKeyDown}
        onInteractOutside={onInteractOutside}
        style={{
          width: `min(${WIDTHS[size]}px, 100vw)`,
          maxWidth: "none",
        }}
        className="w-full gap-0 border-l border-border bg-sidebar p-0"
      >
        <SheetTitle className="sr-only">{label}</SheetTitle>
        <SheetDescription className="sr-only">{label}</SheetDescription>
        <div className="drawer-content flex h-full min-h-0 flex-col gap-3 p-4">
          {children}
          {footer ? <div className="drawer-foot">{footer}</div> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
