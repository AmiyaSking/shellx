import * as React from "react"
import { RadioGroup as RadioGroupPrimitive } from "radix-ui"
import { cn } from "cn"

export interface PillOption<T> {
  value: T
  label: React.ReactNode
  /** Shorter label used by the compact (`xs`) size. */
  shortLabel?: React.ReactNode
  /** Native tooltip, useful when `shortLabel` abbreviates the option. */
  title?: string
  /** Extra classes for the leading dot; include its size (e.g. `size-1.5`). */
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

/**
 * Single-choice pills built on Radix RadioGroup. Radix keeps roving focus and
 * arrow-key navigation, while buttons avoid inheriting legacy `label` styles
 * used by the hand-written form CSS.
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

  return (
    <RadioGroupPrimitive.Root
      aria-label={ariaLabel}
      value={selectedIndex >= 0 ? String(selectedIndex) : undefined}
      onValueChange={(next) => {
        const option = options[Number(next)]
        if (option) onChange(option.value)
      }}
      disabled={disabled}
      orientation="horizontal"
      className={cn(
        "flex flex-wrap items-center",
        size === "xs" ? "gap-1" : "gap-1.5",
        className
      )}
    >
      {options.map((option, index) => {
        const checked = index === selectedIndex
        return (
          <RadioGroupPrimitive.Item
            key={String(option.value)}
            type="button"
            value={String(index)}
            title={option.title}
            className={cn(
              "relative inline-flex select-none items-center rounded-full border font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out",
              "focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:outline-none",
              size === "xs"
                ? "h-[22px] gap-1 px-2 pt-px text-[10.5px]"
                : "h-7 gap-1.5 px-2.5 pt-px text-[11.5px]",
              checked
                ? "border-primary bg-primary text-primary-foreground shadow-sm"
                : "border-border/80 bg-secondary/40 text-muted-foreground hover:border-input hover:bg-accent hover:text-foreground",
              disabled
                ? "cursor-not-allowed opacity-50"
                : "cursor-pointer active:scale-[0.97]"
            )}
          >
            {(option.dotClassName || option.dotStyle) && (
              <span
                aria-hidden="true"
                className={cn("shrink-0 rounded-full", option.dotClassName)}
                style={option.dotStyle}
              />
            )}
            <span className="whitespace-nowrap">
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
