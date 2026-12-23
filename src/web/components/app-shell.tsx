import {
  CalendarDays,
  ChartLine,
  MessageCircleQuestionMark,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  PawPrint,
  Pill,
  Settings,
  Stethoscope,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useMe } from "../lib/queries";
import { cn } from "../lib/utils";
import { ChatPanel } from "./chat-panel";
import { DosePanel } from "./dose-panel";
import { Logo } from "./logo";

const NAV = [
  { href: "/", label: "Pets", icon: PawPrint, section: /^\/(pets(\/|$)|$)/ },
  { href: "/calendar", label: "Calendar", icon: CalendarDays, section: /^\/calendar(\/|$)/ },
  { href: "/vets", label: "Vets", icon: Stethoscope, section: /^\/vets(\/|$)/ },
  { href: "/compare", label: "Compare", icon: ChartLine, section: /^\/compare(\/|$)/ },
  { href: "/chat", label: "Chat", icon: MessagesSquare, section: /^\/chat$/ },
  { href: "/settings", label: "Settings", icon: Settings, section: /^\/settings(\/|$)/ },
];

const RAIL_KEY = "whiskerfile.sidebar.rail";

function readRail() {
  try {
    return localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

/** Sidebar on desktop, top bar plus bottom tabs on phones. */
export function AppShell({ children }: { children: ReactNode }) {
  const [rail, setRail] = useState(readRail);
  const [logging, setLogging] = useState(false);
  const [asking, setAsking] = useState(false);
  const me = useMe();
  const [location] = useLocation();
  const fullChat = location === "/chat";

  const toggleRail = () => {
    setRail((value) => {
      try {
        localStorage.setItem(RAIL_KEY, value ? "0" : "1");
      } catch {
        // Storage can be unavailable; the preference just won't persist.
      }
      return !value;
    });
  };

  return (
    <div className="flex min-h-dvh">
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 flex-col overflow-y-auto border-r border-border bg-background-secondary p-3 transition-[width] duration-200 md:flex",
          rail ? "w-[68px]" : "w-60",
        )}
      >
        <div className="flex h-14 shrink-0 items-center gap-2.5 px-1.5">
          <Logo className="size-8 shrink-0" />
          {!rail && <span className="text-xl font-bold tracking-tight">Whiskerfile</span>}
        </div>
        <nav className="mt-5 flex flex-col gap-1">
          {NAV.map(({ href, label, icon: Icon, section }) => (
            <Link
              key={href}
              href={href}
              aria-label={label}
              title={rail ? label : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg border border-transparent px-3 font-medium text-muted-foreground transition duration-200 hover:bg-white/5 hover:text-foreground",
                section.test(location) &&
                  "border-primary/15 bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary",
              )}
              aria-current={section.test(location) ? "page" : undefined}
            >
              <Icon className="size-[18px] shrink-0" aria-hidden />
              {!rail && label}
            </Link>
          ))}
        </nav>
        <div className="mt-5 flex flex-1 flex-col gap-2 border-t border-border pt-5">
          {!rail && <p className="mb-1 px-3 text-xs font-medium text-muted-foreground">Quick actions</p>}
          <button
            type="button"
            onClick={() => setLogging(true)}
            aria-label="Log a dose"
            title={rail ? "Log a dose" : undefined}
            className="flex min-h-11 items-center gap-3 rounded-lg border border-border-strong bg-elevated px-3 font-medium transition duration-200 hover:bg-card-hover"
          >
            <Pill className="size-[18px] shrink-0 text-info" aria-hidden />
            {!rail && "Log a dose"}
          </button>
          {!fullChat && (
            <button
              type="button"
              onClick={() => setAsking(true)}
              aria-label="Ask about a pet"
              title={rail ? "Ask about a pet" : undefined}
              className="flex min-h-11 items-center gap-3 rounded-lg border border-border-strong bg-elevated px-3 font-medium transition duration-200 hover:bg-card-hover"
            >
              <MessageCircleQuestionMark className="size-[18px] shrink-0 text-primary" aria-hidden />
              {!rail && "Ask about a pet"}
            </button>
          )}
        </div>
        {!rail && me.data && (
          <p className="truncate border-t border-border px-3 pt-4 pb-2 text-xs text-muted-foreground">
            {me.data.email}
          </p>
        )}
        <button
          type="button"
          onClick={toggleRail}
          aria-label={rail ? "Expand sidebar" : "Collapse sidebar"}
          className="flex min-h-9 items-center gap-3 rounded-lg px-3 text-muted-foreground transition duration-200 hover:bg-white/5 hover:text-foreground"
        >
          {rail ? <PanelLeftOpen className="size-4" aria-hidden /> : <PanelLeftClose className="size-4" aria-hidden />}
          {!rail && <span className="text-xs">Collapse</span>}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-background px-4 md:hidden">
          <Logo className="size-6 shrink-0" />
          <span className="mr-auto truncate text-base font-bold tracking-tight">Whiskerfile</span>
          {/* Its icon alone: both actions in words don't fit beside the name on a phone. */}
          {!fullChat && (
            <button
              type="button"
              onClick={() => setAsking(true)}
              aria-label="Ask about a pet"
              className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-elevated"
            >
              <MessageCircleQuestionMark className="size-5 text-primary" aria-hidden />
            </button>
          )}
          <button
            type="button"
            onClick={() => setLogging(true)}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-border-strong bg-elevated px-3 text-sm font-medium max-[360px]:px-2"
          >
            <Pill className="size-4 text-info max-[360px]:hidden" aria-hidden />
            Log a dose
          </button>
        </header>
        <main className={cn("@container/main min-w-0 flex-1", !fullChat && "p-4 pb-24 md:p-6 md:pb-6 lg:p-8")}>
          {/* Keep the stream and draft mounted across the panel, the chat page and other routes. */}
          {!me.isPending && (
            <ChatPanel key={me.data?.id} full={fullChat} open={asking} onClose={() => setAsking(false)} />
          )}
          {!fullChat && children}
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-border bg-background-secondary pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.map(({ href, label, icon: Icon, section }) => (
          <Link
            key={href}
            href={href}
            className={cn(
              "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs max-[400px]:text-[10px] font-medium text-muted-foreground",
              section.test(location) && "text-primary",
            )}
            aria-current={section.test(location) ? "page" : undefined}
          >
            <Icon className="size-5" aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
      <DosePanel open={logging} onClose={() => setLogging(false)} />
    </div>
  );
}
