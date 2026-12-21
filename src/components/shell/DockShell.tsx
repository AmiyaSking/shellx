import {
  Children,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

/** Non-modal side panels live beside the workspace, never over it. */
const DEFAULT_WIDTHS = { sm: 420, md: 500, lg: 560, xl: 680 } as const;
const STORAGE_KEY = "shellx.dock.width.v1";
const MIN_WIDTH = 360;
const MAX_WIDTH = 780;

interface Props {
  open: boolean;
  onClose: () => void;
  label: string;
  size?: keyof typeof DEFAULT_WIDTHS;
  footer?: ReactNode;
  onEscapeKeyDown?: (event: { preventDefault: () => void }) => void;
  onInteractOutside?: (event: Event) => void;
  children: ReactNode;
}

const clamp = (value: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));

function readWidth(fallback: number) {
  try {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(stored) && stored >= MIN_WIDTH ? clamp(stored) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * A docked tool panel. Unlike the modal DrawerShell it has no scrim and no
 * focus trap: the terminal, other tabs and the rail stay usable while it is
 * open. Closing keeps the panel mounted so an SFTP session or forwarding form
 * survives a trip back to the terminal.
 */
export default function DockShell({
  open,
  onClose,
  label,
  size = "md",
  footer,
  onEscapeKeyDown,
  children,
}: Props) {
  const [width, setWidth] = useState(() => readWidth(DEFAULT_WIDTHS[size]));
  const [resizing, setResizing] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const detachDragRef = useRef<(() => void) | null>(null);
  const [header, ...body] = Children.toArray(children);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(Math.round(width)));
    } catch {
      // Width persistence is a convenience; the dock still works without it.
    }
  }, [width]);

  // A drag must not outlive its handle (for example, when Escape closes the
  // dock while the pointer is still held).
  useEffect(() => () => detachDragRef.current?.(), []);

  const beginResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    // Suppressing text selection also suppresses focus, so focus the handle
    // explicitly and keep arrow-key resizing available right after a drag.
    event.currentTarget.focus({ preventScroll: true });
    const startX = event.clientX;
    const startWidth = width;
    detachDragRef.current?.();
    const onMove = (moveEvent: PointerEvent) => {
      setWidth(clamp(startWidth + startX - moveEvent.clientX));
    };
    const detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (detachDragRef.current === detach) detachDragRef.current = null;
    };
    const onUp = () => {
      detach();
      setResizing(false);
    };
    detachDragRef.current = detach;
    setResizing(true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const onHandleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") setWidth((value) => clamp(value + 24));
    else if (event.key === "ArrowRight") setWidth((value) => clamp(value - 24));
    else if (event.key === "Home") setWidth(MIN_WIDTH);
    else if (event.key === "End") setWidth(MAX_WIDTH);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    let prevented = false;
    onEscapeKeyDown?.({ preventDefault: () => { prevented = true; event.preventDefault(); } });
    if (prevented) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  const style = { "--dock-width": width + "px" } as CSSProperties;

  return (
    <aside
      ref={asideRef}
      className="dock-shell"
      data-open={open || undefined}
      data-resizing={resizing || undefined}
      aria-label={label}
      aria-hidden={!open}
      inert={!open}
      style={style}
      onKeyDown={onKeyDown}
    >
      <div
        className="dock-resizer"
        role="separator"
        aria-label={"调整" + label + "宽度"}
        aria-orientation="vertical"
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        aria-valuenow={Math.round(width)}
        tabIndex={open ? 0 : -1}
        onPointerDown={beginResize}
        onKeyDown={onHandleKeyDown}
        title="拖动调整宽度，双击恢复默认"
        onDoubleClick={() => setWidth(DEFAULT_WIDTHS[size])}
      />
      <div className="drawer-content dock-frame flex h-full min-h-0 flex-col">
        {header}
        <div className="drawer-scroll dock-scroll rx-scroll min-h-0 flex-1">{body}</div>
        {footer ? <div className="drawer-foot">{footer}</div> : null}
      </div>
    </aside>
  );
}
