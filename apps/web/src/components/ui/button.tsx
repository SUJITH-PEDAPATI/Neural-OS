import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const variants = {
  default: "border border-primary/40 bg-gradient-to-br from-primary to-primary/85 text-on-primary shadow-sm hover:brightness-110",
  secondary: "border border-border bg-muted text-foreground hover:border-border-strong",
  outline: "border border-border bg-surface text-foreground hover:border-border-strong hover:bg-elevated",
  ghost: "border border-transparent text-subtle hover:bg-muted hover:text-foreground",
  destructive: "border border-danger/25 bg-danger/10 text-danger hover:bg-danger/15",
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants; size?: "default" | "sm" | "icon" };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ className, variant = "default", size = "default", ...props }, ref) {
  return <button ref={ref} className={cn("inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-semibold transition-[background-color,border-color,box-shadow,filter,transform] duration-150 active:scale-[.97] disabled:pointer-events-none disabled:opacity-50", variants[variant], size === "default" && "h-11 px-4 text-sm", size === "sm" && "h-9 px-3 text-[13px]", size === "icon" && "size-10", className)} {...props} />;
});
