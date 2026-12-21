import * as React from "react"
import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "field-sizing-content flex min-h-20 w-full resize-y rounded-lg border border-input bg-card px-3 py-2.5 text-[13px] leading-relaxed text-foreground transition-[border-color,box-shadow] duration-150 ease-[var(--rx-ease-out)] outline-none placeholder:text-muted-foreground hover:border-[color-mix(in_srgb,var(--foreground)_28%,transparent)] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/25",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
