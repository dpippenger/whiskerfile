import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "../../lib/utils";

/**
 * A modal built on the native <dialog>: focus trapping, Escape and the
 * backdrop come from the browser. Full-screen on phones; on wider screens
 * centred, or with `side` a panel down the right edge, "wide" when it holds
 * more to read than a form. A click on the backdrop closes it only when
 * `dismissible`, so a stray click never throws away a half-filled form. The
 * children are mounted only while it is open, so a form in it starts fresh
 * each time.
 */
export function Dialog({
  open,
  onClose,
  title,
  dismissible = false,
  side = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  dismissible?: boolean;
  side?: boolean | "wide";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Its own id: a dialog can be open over another.
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    // Only a click on the backdrop closes it; the keyboard closes a dialog natively (Escape).
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      // React hands a dialog's close event to its React ancestors too: a dialog
      // opened from inside this one (the vet picker's) must not close this one.
      onClose={(e) => e.target === ref.current && onClose()}
      onClick={(e) => dismissible && e.target === ref.current && onClose()}
      aria-labelledby={titleId}
      className={cn(
        "w-full border-border-strong bg-elevated p-0 text-foreground backdrop:bg-black/70 max-md:m-0 max-md:h-dvh max-md:max-h-none max-md:max-w-none max-md:rounded-none max-md:border-0",
        side
          ? cn("my-0 mr-0 ml-auto h-dvh max-h-none border-l", side === "wide" ? "max-w-lg" : "max-w-sm")
          : "m-auto h-fit max-h-[85dvh] max-w-lg rounded-xl border",
      )}
    >
      {open && (
        <div className={cn("flex max-h-[inherit] flex-col max-md:h-full", side && "h-full")}>
          <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 md:px-6">
            <h2 id={titleId} className="text-base font-semibold">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/5 hover:text-foreground md:size-9"
            >
              <X className="size-4" aria-hidden />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto p-4 md:p-6">{children}</div>
        </div>
      )}
    </dialog>
  );
}
