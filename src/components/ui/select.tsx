import * as React from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

type SelectProps = React.ComponentProps<"select"> & {
  /** Layout classes for the positioning wrapper (for example `flex-1`). */
  wrapperClassName?: string
}

/**
 * Theme-aware wrapper around the native <select>: keeps platform keyboard and
 * option semantics while drawing the same field, radius and chevron everywhere.
 */
function Select({ className, wrapperClassName, children, ...props }: SelectProps) {
  return (
    <span
      data-slot="select-wrapper"
      className={cn("relative block w-full min-w-0", wrapperClassName)}
    >
      <select
        data-slot="select"
        className={cn(
          "h-9 w-full min-w-0 cursor-pointer appearance-none truncate rounded-lg border border-input bg-card py-0 pl-3 pr-9 text-[13px] leading-none text-foreground outline-none transition-[border-color,box-shadow,background-color] duration-[var(--rx-fast)] ease-[var(--rx-ease-out)] hover:border-[color-mix(in_srgb,var(--foreground)_28%,transparent)] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
    </span>
  )
}

export { Select }
