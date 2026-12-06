"use client";

import { InboxWatcher, UnreadBadge } from "@/components/inbox-unread";
import { BulkSendTracker } from "@/components/bulk-send-tracker";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import type { SummerMode } from "@/lib/contact-tags";
import { SUMMER_SHOW_FOR_NOW_MINUTES } from "@/lib/summer";
import { deferredUntilLabel } from "@/lib/defer-state";
import { SortableNav, NavHandle } from "@/components/sortable-nav";
import { saveSidebarOrderAction } from "@/lib/nav-actions";
import {
  DEFAULT_NAV_HREFS,
  MORE_NAV_HREFS,
  normalizeNavOrder,
  orderNavItems,
  readStoredNavOrder,
  sameNavOrder,
  writeStoredNavOrder,
} from "@/lib/nav-order";
import {
  BookOpen,
  CalendarClock,
  CalendarDays,
  ChevronDown,
  FlaskConical,
  House,
  LayoutGrid,
  LogOut,
  Map,
  Menu,
  Route,
  Search,
  Check,
  Settings,
  Users,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { CommandPalette, type PaletteHousehold } from "@/components/command-palette";
import { FeedbackButton } from "@/components/feedback-button";
import { PreviewBanner, SandboxBanner } from "@/components/preview-banner";
import { useGmailSyncPolling } from "@/components/gmail-inbox-sync";
import { CallProvider } from "@/components/call-provider";
import { PracticeProvider } from "@/components/practice-provider";
import { TutorialProvider } from "@/components/tutorial-tour";
import { ReloadButton } from "@/components/reload-button";
import { OfflineStatus, OfflineSync } from "@/components/offline-status";
import { clearOfflineData, isOffline } from "@/lib/offline/client";
import { VersionBadge } from "@/components/version-badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { applyTheme, isThemeId, THEME_KEY } from "@/lib/themes";
import { applyPhotoTheme, clearPhotoTheme, isPhotoThemeColors } from "@/lib/photo-theme";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { logoutAction, setSummerModeAction } from "@/lib/actions";
import { scopeLabel } from "@/lib/constants";
import { useViewingState } from "@/lib/viewing-state";
import { formatMedium } from "@/lib/format";
import type { AppNotificationView, Viewer } from "@/lib/types";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; short?: string; icon: typeof House; adminOnly?: boolean; desktopOnly?: boolean };

/** Full sidebar order (Home first). Mobile More sheet uses the same order. */
const PRIMARY: NavItem[] = [
  { href: "/dashboard", label: "Home", short: "Home", icon: LayoutGrid },
  { href: "/households", label: "Contacts", icon: House },
  { href: "/pre-planner", label: "Pre-planner", icon: CalendarClock },
  { href: "/saved-routes", label: "Routes", icon: Route },
  { href: "/map", label: "Map", icon: Map },
  { href: "/planner", label: "Daily planner", short: "Planner", icon: CalendarDays },
];

const SIDEBAR_EXTRA: NavItem[] = [
  { href: "/team", label: "My Team", icon: Users },
  { href: "/settings", label: "Settings", icon: Settings },
];

/** Beta and Tutorial sit under More at the bottom of the desktop sidebar. */
const MORE_ITEMS: NavItem[] = [
  { href: "/beta", label: "Beta", icon: FlaskConical, adminOnly: true },
  { href: "/tutorials", label: "Tutorial", icon: BookOpen },
];

/** A bochur only works with contacts shared with him. */
const BOCHUR_HIDDEN = new Set(["/team", "/beta"]);

/** Bottom bar slots (phones / Chromebooks). Everything else opens from More. */
const PHONE_BAR_HREFS = new Set(["/dashboard", "/households", "/saved-routes", "/planner"]);

function visibleItems(items: NavItem[], canManage: boolean, bochur: boolean, shliach = false, admin = false) {
  return items.filter((item) => {
    // Beta (and any adminOnly item) stays off shliach/bochur nav until launch.
    if (item.adminOnly && !admin) return false;
    if (bochur && BOCHUR_HIDDEN.has(item.href)) return false;
    // Shliach (and Beta View as shliach): My Team is under Settings, not the sidebar.
    if (shliach && item.href === "/team") return false;
    return true;
  });
}

function mergeNavOrder(visibleNext: string[], previous: string[]) {
  return normalizeNavOrder([...visibleNext, ...previous.filter((href) => !visibleNext.includes(href))]);
}

function NavLinks({
  items,
  onReorder,
  onNavigate,
  canManage,
  bochur = false,
  shliach = false,
  admin = false,
  unread = 0,
}: {
  items: NavItem[];
  onReorder?: (next: NavItem[]) => void;
  onNavigate?: () => void;
  canManage: boolean;
  bochur?: boolean;
  shliach?: boolean;
  admin?: boolean;
  unread?: number;
}) {
  const pathname = usePathname();
  const visible = visibleItems(items, canManage, bochur, shliach, admin);
  return (
    <SortableNav
      items={visible}
      onReorder={(next) => onReorder?.(next)}
      className="flex flex-col gap-1 px-3"
      render={(item, { listeners }) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        const label = bochur && item.href === "/planner" ? "Daily schedule" : item.label;
        return (
          <div
            className={cn(
              "flex min-h-11 items-center gap-0.5 rounded-2xl pr-0.5 transition active:scale-[0.99]",
              active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Link
              href={item.href}
              onClick={onNavigate}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-2.5 text-sm font-medium"
            >
              <span className={cn("flex size-8 items-center justify-center rounded-xl", active ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {item.href === "/pre-planner" ? <UnreadBadge initial={unread} /> : null}
            </Link>
            {onReorder ? <NavHandle listeners={listeners} /> : null}
          </div>
        );
      }}
    />
  );
}

function MoreGroup({
  items,
  onReorder,
  canManage,
  bochur,
  shliach = false,
  admin = false,
  onReset,
  canReset = false,
}: {
  items: NavItem[];
  onReorder?: (next: NavItem[]) => void;
  canManage: boolean;
  bochur: boolean;
  shliach?: boolean;
  admin?: boolean;
  onReset?: () => void;
  canReset?: boolean;
}) {
  const pathname = usePathname();
  const visible = visibleItems(items, canManage, bochur, shliach, admin);
  const [open, setOpen] = useState(() => visible.some((item) => pathname === item.href || pathname.startsWith(`${item.href}/`)));
  return (
    <div className="mt-auto border-t border-border/60 px-3 pt-2">
      <button
        type="button"
        className="flex min-h-10 w-full items-center justify-between rounded-2xl px-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase hover:bg-muted"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        More
        <ChevronDown className={cn("size-4 transition", open && "rotate-180")} />
      </button>
      {open && visible.length ? (
        <SortableNav
          items={visible}
          onReorder={(next) => onReorder?.(next)}
          className="mt-1 flex flex-col gap-1 pb-1"
          render={(item, { listeners }) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <div
                className={cn(
                  "flex min-h-11 items-center gap-0.5 rounded-2xl pr-0.5 transition",
                  active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Link href={item.href} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-2.5 text-sm font-medium">
                  <span className={cn("flex size-8 items-center justify-center rounded-xl", active ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{bochur && item.href === "/planner" ? "Daily schedule" : item.label}</span>
                </Link>
                {onReorder ? <NavHandle listeners={listeners} /> : null}
              </div>
            );
          }}
        />
      ) : null}
      {onReset ? (
        <button
          type="button"
          className="mt-1 mb-1 flex min-h-10 w-full items-center rounded-2xl px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
          disabled={!canReset}
          onClick={onReset}
        >
          Reset order
        </button>
      ) : null}
    </div>
  );
}

const SUMMER_LABELS: Record<SummerMode, string> = { all: "All contacts", hide: "Hiding summer homes" };

/** Global Summer homes toggle. Saved in a cookie, so every page (contacts, pre-planner, messages, map, reports, search) follows it. */
function SummerToggle({ mode, hiddenUntil = null }: { mode: SummerMode; hiddenUntil?: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const choose = (next: SummerMode) => startTransition(async () => { await setSummerModeAction(next); router.refresh(); });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Summer homes: ${SUMMER_LABELS[mode]}`} className={`mx-0.5 inline-flex h-9 items-center gap-1 rounded-full border px-2 text-[11px] font-medium sm:mx-1 sm:px-3 sm:text-xs whitespace-nowrap hover:bg-muted ${mode !== "all" ? "border-amber-600/50 text-amber-800 dark:text-amber-300" : "border-border text-foreground"}`}>
          Summer homes
          {mode !== "all" ? <span className="size-2 rounded-full bg-amber-600" aria-hidden="true" /> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-1.5">
        <p className="px-2.5 py-1.5 text-xs text-muted-foreground">Summer homes (everywhere in the CRM){pending ? " · saving…" : ""}</p>
        {hiddenUntil ? <p className="px-2.5 pb-1.5 text-xs text-amber-800 dark:text-amber-300">Hidden for everyone until after Chanukah (back {deferredUntilLabel(hiddenUntil)}). All contacts shows them for {SUMMER_SHOW_FOR_NOW_MINUTES} minutes.</p> : null}
        {([["all", hiddenUntil ? `All contacts (${SUMMER_SHOW_FOR_NOW_MINUTES} min)` : "All contacts"], ["hide", "Hide summer homes"]] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={mode === value} onClick={() => choose(value)} className={`flex min-h-11 w-full items-center justify-between rounded-xl px-2.5 text-sm hover:bg-muted ${mode === value ? "font-semibold text-foreground" : "text-foreground"}`}>
            {label}{mode === value ? <Check className="size-4" /> : null}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** Sign-out also removes the account's data saved on this device. Waiting visits stay until the same person signs in. */
function signOutSubmit(event: React.FormEvent<HTMLFormElement>) {
  if (isOffline()) {
    event.preventDefault();
    window.alert("Signing out needs internet. Try again when you're back online.");
    return;
  }
  void clearOfflineData();
}

export function Shell({
  viewer,
  households,
  summerMode = "all",
  summerHiddenUntil = null,
  offlineView = false,
  children,
}: {
  viewer: Viewer;
  /** Rendered from data saved on the device (no connection). */
  offlineView?: boolean;
  summerMode?: SummerMode;
  /** While summer homes are hidden for everyone by default (until after Chanukah), the date they come back. */
  summerHiddenUntil?: string | null;
  /** Still passed by the layout; the bell is gone from the toolbar. */
  notifications?: AppNotificationView[];
  households: PaletteHousehold[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const viewingState = useViewingState();
  const [search, setSearch] = useState(false);
  const [mobileMore, setMobileMore] = useState(false);
  const [order, setOrder] = useState<string[]>(() => normalizeNavOrder(viewer.sidebarOrder));
  const mapPage = pathname.startsWith("/map") || pathname === "/saved-routes/new";
  const preview = viewer.preview ?? null;
  // A theme saved on the account follows the person to a new device.
  useEffect(() => {
    if (viewer.themeMatchPhoto && isPhotoThemeColors(viewer.themeColors)) {
      applyPhotoTheme(viewer.themeColors);
      return;
    }
    clearPhotoTheme();
    const local = window.localStorage.getItem(THEME_KEY);
    if (isThemeId(local)) applyTheme(local);
    else if (isThemeId(viewer.theme)) applyTheme(viewer.theme);
  }, [viewer.theme, viewer.themeMatchPhoto, viewer.themeColors]);
  useEffect(() => {
    const root = document.documentElement;
    const url = viewer.backgroundUrl?.trim();
    if (url) {
      root.style.setProperty("--custom-page-bg", `url("${url.replace(/"/g, "%22")}")`);
      root.setAttribute("data-custom-bg", "1");
    } else {
      root.style.removeProperty("--custom-page-bg");
      root.removeAttribute("data-custom-bg");
    }
    return () => {
      root.style.removeProperty("--custom-page-bg");
      root.removeAttribute("data-custom-bg");
    };
  }, [viewer.backgroundUrl]);
  const bochur = viewer.role === "bochur";
  const shliach = viewer.role === "shliach";
  // Real admins (not in preview) manage; preview uses the role's canManage (false).
  const canManage = viewer.canManage && !preview;
  const showAdminChrome = viewer.role === "admin" && !preview;
  useEffect(() => {
    const stored = readStoredNavOrder();
    const fromDb = viewer.sidebarOrder?.length ? normalizeNavOrder(viewer.sidebarOrder) : null;
    const next = fromDb ?? stored ?? normalizeNavOrder(undefined);
    setOrder(next);
    if (fromDb) writeStoredNavOrder(fromDb);
  }, [viewer.sidebarOrder]);
  const persistOrder = !preview && !viewer.sandbox;
  useGmailSyncPolling(persistOrder);
  function applyOrder(next: string[]) {
    const normalized = normalizeNavOrder(next);
    setOrder(normalized);
    writeStoredNavOrder(normalized);
    if (persistOrder) void saveSidebarOrderAction(normalized);
  }
  function resetOrder() {
    const defaults = [...DEFAULT_NAV_HREFS];
    setOrder(defaults);
    writeStoredNavOrder(null);
    if (persistOrder) void saveSidebarOrderAction(null);
  }
  // Admin switches (Settings → Permissions) hide the Pre-planner and, for a bochur, the Daily planner.
  const catalog = [...PRIMARY, ...SIDEBAR_EXTRA, ...MORE_ITEMS].filter((item) =>
    !(item.href === "/pre-planner" && viewer.canPreplanner === false) && !(item.href === "/planner" && viewer.role === "bochur" && viewer.canSeePlanner === false));
  const orderedAll = orderNavItems(catalog, order);
  const navItems = orderedAll.filter((item) => !MORE_NAV_HREFS.has(item.href));
  const moreItems = orderedAll.filter((item) => MORE_NAV_HREFS.has(item.href));
  const fullSidebar = orderedAll;
  const primary = visibleItems(navItems, canManage || showAdminChrome, bochur, shliach, showAdminChrome).filter((item) => PHONE_BAR_HREFS.has(item.href));
  const moreForPhone = visibleItems(MORE_ITEMS, showAdminChrome || canManage, bochur, shliach, showAdminChrome);
  const mobileMenuItems = visibleItems(fullSidebar, showAdminChrome || canManage, bochur, shliach, showAdminChrome);
  const canReset = !sameNavOrder(normalizeNavOrder(order), [...DEFAULT_NAV_HREFS]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearch((open) => !open);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <PracticeProvider active={Boolean(preview) || Boolean(viewer.sandbox)} sandbox={Boolean(viewer.sandbox)}>
    <TutorialProvider viewer={viewer}>
    <CallProvider enabled={viewer.canMessage && viewer.canViewContact && !preview && !viewer.sandbox}>
      <div className="safe-page app-frame flex flex-col">
      <header className="glass z-30 mx-2 mt-2 flex min-h-14 shrink-0 items-center justify-between gap-2 rounded-2xl px-2 py-1 sm:mx-3 sm:px-3">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5 pl-1">
          <Link href="/dashboard" aria-label="Cora Connect home" className="min-w-0">
            {/* The header mark is the Cora logo file. next/image is not configured for it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/cora-logo.png" alt="Cora" className="h-10 w-auto max-w-[9.5rem] object-contain object-left sm:h-11 sm:max-w-[13rem]" />
          </Link>
          <div className="flex w-fit max-w-full min-w-0 flex-wrap items-center gap-1">
            {showAdminChrome ? <VersionBadge /> : null}
            <ReloadButton />
            <OfflineSync userId={viewer.id} saveSnapshots={!preview && !viewer.sandbox} offlineView={offlineView} />
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSearch(true)}
          aria-label="Search CORA Connect"
          className="mx-3 hidden h-10 min-w-0 flex-1 items-center gap-2 rounded-full border border-border/80 bg-background/50 px-3 text-sm text-muted-foreground transition hover:bg-muted md:flex md:max-w-md"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Search CORA Connect</span>
          <kbd className="rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">⌘K</kbd>
        </button>
        <div className="ml-auto flex items-center">
          <button type="button" aria-label="Search CORA Connect" className="inline-flex size-11 items-center justify-center rounded-full text-foreground hover:bg-muted md:hidden" onClick={() => setSearch(true)}>
            <Search className="size-[18px]" />
          </button>
          <SummerToggle mode={summerMode} hiddenUntil={summerHiddenUntil} />
          <ThemeToggle />
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" aria-label="Your account menu" className="inline-flex size-11 items-center justify-center rounded-full hover:bg-muted lg:hidden">
                <Avatar name={viewer.name} src={viewer.avatarUrl} className="size-8 text-[10px]" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-1.5">
              <p className="truncate px-2.5 py-1.5 text-xs text-muted-foreground">{viewer.name}</p>
              {[
                { href: "/settings?tab=account", label: "Settings", icon: Settings },
                ...(bochur ? [] : shliach ? [{ href: "/settings?tab=team", label: "My Team", icon: Users }] : [{ href: "/team", label: "My Team", icon: Users }]),
              ].map((item) => (
                <Link key={item.href} href={item.href} className="flex min-h-11 items-center gap-2 rounded-xl px-2.5 text-sm text-foreground hover:bg-muted"><item.icon className="size-4" /> {item.label}</Link>
              ))}
              {moreForPhone.length ? (
                <>
                  <p className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">More</p>
                  {moreForPhone.map((item) => (
                    <Link key={item.href} href={item.href} className="flex min-h-11 items-center gap-2 rounded-xl px-2.5 text-sm text-foreground hover:bg-muted"><item.icon className="size-4" /> {item.label}</Link>
                  ))}
                </>
              ) : null}
              <form action={logoutAction} onSubmit={signOutSubmit}>
                <button type="submit" className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 text-sm text-foreground hover:bg-muted"><LogOut className="size-4" /> Log out</button>
              </form>
            </PopoverContent>
          </Popover>
          <FeedbackButton preview={Boolean(preview)} />
          <form action={logoutAction} onSubmit={signOutSubmit} className="hidden lg:block">
            <button type="submit" aria-label="Log out" className="inline-flex size-11 items-center justify-center rounded-full text-foreground hover:bg-muted">
              <LogOut className="size-[18px]" />
            </button>
          </form>
        </div>
      </header>
      <div className="flex justify-center px-3 pt-1.5 empty:hidden lg:justify-start lg:pl-[244px]">
        <OfflineStatus offlineView={offlineView} />
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="glass mx-3 my-3 hidden w-[220px] shrink-0 flex-col rounded-3xl py-4 lg:flex">
          <Link href="/dashboard" className="mb-3 block w-full px-2">
            {/* The side bar mark is the Cora Connect logo with a clear background (old map photo kept at public/crm-logo.jpeg). next/image is not configured for it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/cora-connect-logo.png" alt="Cora Connect" className="block h-auto w-full object-contain dark:brightness-0 dark:invert" />
          </Link>
          <NavLinks
            items={navItems}
            onReorder={(next) => applyOrder(mergeNavOrder(next.map((item) => item.href), order))}
            canManage={canManage || showAdminChrome}
            bochur={bochur}
            shliach={shliach}
            admin={showAdminChrome}
            unread={viewer.unreadMessageCount ?? 0}
          />
          <MoreGroup
            items={moreItems}
            onReorder={(next) => applyOrder(mergeNavOrder(next.map((item) => item.href), order))}
            canManage={showAdminChrome || canManage}
            bochur={bochur}
            shliach={shliach}
            admin={showAdminChrome}
            onReset={resetOrder}
            canReset={canReset}
          />
          <Link href="/settings?tab=account" className="mx-3 mt-2 flex items-center gap-2 rounded-2xl px-2 py-2 hover:bg-muted">
            <Avatar name={viewer.name} src={viewer.avatarUrl} className="size-9" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-foreground">{viewer.name}</span>
              <span className="block text-[11px] text-muted-foreground">{scopeLabel(viewer.role, viewer.territory, viewingState)}</span>
            </span>
          </Link>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {viewer.sandbox ? <SandboxBanner /> : preview ? <PreviewBanner role={preview.role} state={preview.state} /> : null}
          {viewer.expired ? (
            <div className="mx-3 mt-3 rounded-2xl bg-amber-100 px-4 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
              Your access expired{viewer.expiresAt ? ` on ${formatMedium(viewer.expiresAt)}` : ""}. You can review records, and editing is turned off.
            </div>
          ) : null}
          <InboxWatcher enabled={Boolean(viewer.canMessage) && !viewer.preview && !viewer.sandbox} initial={viewer.unreadMessageCount ?? 0} />
          <BulkSendTracker enabled={Boolean(viewer.canMessage) && !viewer.preview && !viewer.sandbox} />
          <main className={cn("min-h-0 flex-1", mapPage ? "overflow-hidden" : "overflow-auto")}>
            {mapPage ? children : (
              // Padding lives on an inner block: some browsers drop a scroll container's own bottom padding.
              // Room = bottom bar (~4.25rem) + its gap above the safe area + a little breathing space.
              <div className="pb-[calc(5.5rem+max(0.75rem,env(safe-area-inset-bottom)))] lg:pb-4">{children}</div>
            )}
          </main>
        </div>
      </div>
      <nav className="glass fixed inset-x-3 z-40 grid rounded-3xl px-1 py-1 bottom-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden" style={{ gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))` }}>
        {primary.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href} className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-medium", active ? "bg-accent text-foreground" : "text-muted-foreground")}>
              <Icon className="size-5" />
              {bochur && item.href === "/planner" ? "Schedule" : (item.short ?? item.label)}
            </Link>
          );
        })}
        <button
          type="button"
          aria-label="More pages"
          className={cn(
            "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-medium",
            mobileMenuItems.some((item) => !PHONE_BAR_HREFS.has(item.href) && (pathname === item.href || pathname.startsWith(`${item.href}/`)))
              ? "bg-accent text-foreground"
              : "text-muted-foreground",
          )}
          onClick={() => setMobileMore(true)}
        >
          <Menu className="size-5" />
          More
        </button>
      </nav>
      <Sheet open={mobileMore} onOpenChange={setMobileMore}>
        <SheetContent side="bottom" className="max-h-[85vh] rounded-t-3xl px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
          <SheetHeader className="pb-2 text-left">
            <SheetTitle className="font-heading text-lg">Menu</SheetTitle>
          </SheetHeader>
          <SortableNav
            items={mobileMenuItems}
            onReorder={(next) => applyOrder(mergeNavOrder(next.map((item) => item.href), order))}
            className="flex flex-col gap-1 overflow-y-auto"
            render={(item, { listeners }) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;
              const label = bochur && item.href === "/planner" ? "Daily schedule" : item.label;
              return (
                <div
                  className={cn(
                    "flex min-h-12 items-center gap-0.5 rounded-2xl pr-0.5",
                    active ? "bg-accent text-foreground" : "text-foreground hover:bg-muted",
                  )}
                >
                  <Link
                    href={item.href}
                    onClick={() => setMobileMore(false)}
                    className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-2.5 text-sm font-medium"
                  >
                    <span className={cn("flex size-9 items-center justify-center rounded-xl", active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    {item.href === "/pre-planner" ? <UnreadBadge initial={viewer.unreadMessageCount ?? 0} /> : null}
                  </Link>
                  <NavHandle listeners={listeners} />
                </div>
              );
            }}
          />
          <button
            type="button"
            className="mt-2 flex min-h-11 w-full items-center justify-center rounded-2xl text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
            disabled={!canReset}
            onClick={resetOrder}
          >
            Reset order
          </button>
          <p className="px-2 pt-1 pb-2 text-center text-[11px] text-muted-foreground">Long-press a page, or drag the handle, to change the order.</p>
        </SheetContent>
      </Sheet>
      <CommandPalette open={search} onOpenChange={setSearch} households={households} canManage={viewer.canManage && !preview} />
    </div>
    </CallProvider>
    </TutorialProvider>
    </PracticeProvider>
  );
}
