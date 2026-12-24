import { Pencil } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/utils";

export const primaryAction = "bg-primary text-background hover:bg-primary/90";
const VARIANTS = {
  primary: primaryAction,
  secondary: "border border-border-strong bg-elevated text-foreground hover:bg-card-hover",
  ghost: "text-muted-foreground hover:bg-white/5 hover:text-foreground",
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANTS };

export function Button({ variant = "secondary", className, ...props }: Props) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition duration-200 disabled:pointer-events-none disabled:opacity-50 md:min-h-9",
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}

/** A pencil that opens a record for editing; `label` names the record for screen readers. */
export function EditButton({
  label,
  onClick,
  iconClassName = "size-4",
}: {
  label: string;
  onClick: () => void;
  iconClassName?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/5 hover:text-foreground md:size-9"
    >
      <Pencil className={iconClassName} aria-hidden />
    </button>
  );
}
