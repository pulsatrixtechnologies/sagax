import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export function PageStage({ className = "z-[6]", ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("absolute inset-0 flex min-h-0 min-w-0 flex-col bg-app", className)} />;
}
