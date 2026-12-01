import * as React from "react"
import { cn } from "cn"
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
        "peer group/switch relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-transparent p-0.5 transition-[background-color,box-shadow,transform] duration-200 ease-out outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
        "data-checked:bg-primary data-unchecked:bg-input data-unchecked:hover:bg-input/80",
        "active:scale-[0.97] data-disabled:cursor-not-allowed data-disabled:opacity-50",
        size === "default" ? "h-5 w-9" : "h-4 w-7",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block rounded-full bg-foreground shadow-sm transition-transform duration-200 ease-out",
          "data-checked:bg-primary-foreground",
          size === "default"
            ? "size-4 data-checked:translate-x-4"
            : "size-3 data-checked:translate-x-3"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
