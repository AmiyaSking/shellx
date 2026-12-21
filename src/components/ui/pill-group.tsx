import * as React from "react"
import { RadioGroup as RadioGroupPrimitive } from "radix-ui"
import { cn } from "@/lib/utils"

export interface PillOption<T> {
  value: T
  label: React.ReactNode
  /** Shorter label used by the compact (xs) size. */
  shortLabel?: React.ReactNode
  /** Native tooltip, useful when shortLabel abbreviates the option. */
  title?: string
  /** Extra classes for the leading swatch; include its size. */
  dotClassName?: string
  dotStyle?: React.CSSProperties
}

export interface PillGroupProps<T> {
  value: T
  options: readonly PillOption<T>[]
  onChange: (value: T) => void
  "aria-label": string
  className?: string
  size?: "xs" | "sm"
  disabled?: boolean
}

interface ThumbRect {
  x: number
  y: number
  width: number
  height: number
  ready: boolean
}

/**
 * Single-choice segmented control built on Radix RadioGroup. A shared copper
 * indicator slides between options, so selection reads as movement in space
 * rather than a colour swap. Arrow keys, roving focus and wrapping are native.
 */
export function PillGroup<T>({
  value,
  options,
  onChange,
  "aria-label": ariaLabel,
  className,
  size = "sm",
  disabled = false,
}: PillGroupProps<T>) {
  const selectedIndex = options.findIndex((option) => option.value === value)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const itemRefs = React.useRef<(HTMLButtonElement | null)[]>([])
  const [thumb, setThumb] = React.useState<ThumbRect>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    ready: false,
  })

  React.useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const measure = () => {
      const item = itemRefs.current[selectedIndex]
      if (!item) {
        setThumb((prev) => (prev.ready ? { ...prev, ready: false } : prev))
        return
      }
      const next: ThumbRect = {
        x: item.offsetLeft,
        y: item.offsetTop,
        width: item.offsetWidth,
        height: item.offsetHeight,
        ready: true,
      }
      setThumb((prev) =>
        prev.x === next.x &&
        prev.y === next.y &&
        prev.width === next.width &&
        prev.height === next.height &&
        prev.ready === next.ready
          ? prev
          : next
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [selectedIndex, options.length, size])

  return (
    <RadioGroupPrimitive.Root
      ref={rootRef}
      aria-label={ariaLabel}
      value={selectedIndex >= 0 ? String(selectedIndex) : undefined}
      onValueChange={(next) => {
        const option = options[Number(next)]
        if (option) onChange(option.value)
      }}
      disabled={disabled}
      orientation="horizontal"
      className={cn(
        "relative inline-flex max-w-full flex-wrap items-center rounded-full border border-border bg-secondary p-[3px]",
        size === "xs" ? "gap-0.5" : "gap-0.5",
        className
      )}
    >
      {selectedIndex >= 0 && (
        <span
          aria-hidden="true"
          data-slot="segmented-thumb"
          className="pointer-events-none absolute top-0 left-0 rounded-full bg-card shadow-[0_1px_2px_rgba(0,0,0,0.28),inset_0_0_0_1px_var(--border)] transition-[transform,opacity] duration-[220ms] ease-[var(--rx-ease-out)]"
          style={{
            width: thumb.width,
            height: thumb.height,
            opacity: thumb.ready ? 1 : 0,
            transform: "translate3d(" + thumb.x + "px," + thumb.y + "px,0)",
          }}
        />
      )}
      {options.map((option, index) => {
        const checked = index === selectedIndex
        return (
          <RadioGroupPrimitive.Item
            key={String(option.value)}
            ref={(node) => {
              itemRefs.current[index] = node
            }}
            type="button"
            value={String(index)}
            title={option.title}
            className={cn(
              "relative z-10 inline-flex cursor-pointer select-none items-center whitespace-nowrap rounded-full font-medium transition-[color,background-color] duration-150 ease-[var(--rx-ease-out)]",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-offset-1 focus-visible:ring-offset-secondary",
              size === "xs"
                ? "h-[22px] gap-1 px-2 text-[12px]"
                : "h-7 gap-1.5 px-3 text-[12px]",
              checked
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45",
            )}
          >
            {(option.dotClassName || option.dotStyle) && (
              <span
                aria-hidden="true"
                className={cn("shrink-0 rounded-full", option.dotClassName)}
                style={option.dotStyle}
              />
            )}
            <span>
              {size === "xs" && option.shortLabel
                ? option.shortLabel
                : option.label}
            </span>
          </RadioGroupPrimitive.Item>
        )
      })}
    </RadioGroupPrimitive.Root>
  )
}
