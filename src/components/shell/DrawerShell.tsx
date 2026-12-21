import { Children, type ComponentProps, type ReactNode } from "react";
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
  contentClassName?: string;
  onEscapeKeyDown?: ComponentProps<typeof SheetContent>["onEscapeKeyDown"];
  onInteractOutside?: ComponentProps<typeof SheetContent>["onInteractOutside"];
  children: ReactNode;
}

/**
 * One drawer anatomy for the whole app: a quiet fixed header, one scrolling
 * region and an optional pinned footer. Radix owns open/close presence, so the
 * exit animation is never truncated by an outer unmount timer.
 */
export default function DrawerShell({
  open,
  onClose,
  label,
  size = "sm",
  footer,
  contentClassName,
  onEscapeKeyDown,
  onInteractOutside,
  children,
}: Props) {
  const [header, ...body] = Children.toArray(children);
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
        tabIndex={-1}
        onOpenAutoFocus={(event) => {
          // Focus the panel itself, not its first button. Pointer users should
          // not land on a loud focus ring; Tab still walks every control.
          event.preventDefault();
          (event.currentTarget as HTMLDivElement | null)?.focus({ preventScroll: true });
        }}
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
        <div className="drawer-content flex h-full min-h-0 flex-col">
          {header}
          <div className={`drawer-scroll rx-scroll min-h-0 flex-1 ${contentClassName ?? ""}`}>
            {body}
          </div>
          {footer ? <div className="drawer-foot">{footer}</div> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
