import * as React from "react"
import { Checkbox as CheckboxPrimitive } from "radix-ui"
import { Check, Minus } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * App-wide checkbox: a copper check on a rounded quiet field. Supports
 * checked / unchecked / indeterminate and keeps native label + keyboard semantics.
 */
function Checkbox({
  className,
  checked,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      checked={checked}
      className={cn(
        "inline-flex size-4 shrink-0 cursor-pointer appearance-none items-center justify-center self-center rounded-[var(--rx-radius-xs)] border border-input bg-card p-0 align-middle text-primary-foreground outline-none transition-[background-color,border-color,box-shadow,transform] duration-[var(--rx-fast)] ease-[var(--rx-ease-out)] hover:border-[color-mix(in_srgb,var(--foreground)_34%,transparent)] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-offset-1 focus-visible:ring-offset-background active:scale-95 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center text-current"
      >
        {checked === "indeterminate" ? (
          <Minus className="size-3" strokeWidth={2.75} aria-hidden="true" />
        ) : (
          <Check className="size-3" strokeWidth={2.75} aria-hidden="true" />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
