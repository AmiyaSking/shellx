import * as React from "react"
import { cn } from "@/lib/utils"
import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-input bg-accent p-0.5 outline-none transition-[background-color,border-color,box-shadow] duration-200 ease-[var(--rx-ease-out)] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=unchecked]:hover:border-[color-mix(in_srgb,var(--foreground)_34%,transparent)] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45",
        size === "default" ? "h-5 w-9" : "h-4 w-7",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block rounded-full bg-foreground shadow-[0_1px_2px_rgba(0,0,0,0.35)] transition-[transform,background-color] duration-[240ms] ease-[var(--rx-ease-out)] data-[state=checked]:bg-primary-foreground",
          size === "default"
            ? "size-4 data-[state=checked]:translate-x-4"
            : "size-3 data-[state=checked]:translate-x-3"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
