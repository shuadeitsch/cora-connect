"use client";

import { summerHiddenUntil } from "@/lib/summer";
import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { Logo } from "@/components/logo";
import { Shell } from "@/components/shell";
import { HouseholdsView } from "@/components/households-view";
import { DashboardHome } from "@/components/dashboard-home";
import { RoutesView } from "@/components/routes-view";
import { RouteDetail } from "@/components/route-detail";
import { PlannerView } from "@/components/planner-view";
import { PreplannerHome } from "@/components/preplanner-home";
import { MapView } from "@/components/map-view";
import { mergePendingVisits } from "@/lib/offline/core";
import { isOffline, loadSnapshot, refreshSnapshot, savedCopyWasCleared, useOffline, type OfflineSnapshot } from "@/lib/offline/client";
import { labeledVisitNotes } from "@/lib/visit-notes";
import { formatMedium } from "@/lib/format";
import type { AppData } from "@/lib/types";

/** Only same-site app paths; never loops back to this page. */
function safeTarget(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/households";
  const url = new URL(raw, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname === "/offline" || url.pathname.startsWith("/auth") || url.pathname === "/login") return "/households";
  return `${url.pathname}${url.search}`;
}

class NeedsInternet extends Component<{ children: ReactNode; resetKey: string }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey };
  static getDerivedStateFromProps(props: { resetKey: string }, state: { failed: boolean; key: string }) {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    // Server calls (texting, saving most edits) can't work offline; show a short note instead of crashing.
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-lg p-6">
        <h1 className="font-heading text-xl font-semibold text-foreground">That needs internet</h1>
        <p className="mt-2 text-sm text-muted-foreground">You&apos;re offline. Your saved contacts, routes and visits still work, and visits you log sync when you&apos;re back online.</p>
        <button type="button" className="mt-4 h-10 rounded-full border px-4 text-sm" onClick={() => this.setState({ failed: false })}>
          Back
        </button>
      </div>
    );
  }
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mx-3 mt-2 rounded-xl border border-amber-600/40 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">{children}</p>;
}

function contactsView(data: AppData, params: URLSearchParams) {
  const flag = (key: string) => params.get(key) === "1" || params.get(key) === "true";
  return (
    <HouseholdsView
      data={data}
      openNew={false}
      openImport={false}
      initialDue={flag("due")}
      initialFound={flag("found")}
      initialProject={params.get("project") ?? ""}
      initialState={params.get("state") ?? ""}
      initialList={params.get("list") ?? ""}
      initialMode={params.get("mode") ?? ""}
      focusId={params.get("focus") ?? ""}
      visitId={params.get("visit") ?? ""}
      twilioConnected={false}
    />
  );
}

function pageFor(target: string, data: AppData, snapshot: OfflineSnapshot): ReactNode {
  const url = new URL(target, window.location.origin);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const params = url.searchParams;
  const viewer = data.viewer;
  if (path === "/dashboard") return <DashboardHome data={data} />;
  if (path === "/saved-routes") return <RoutesView data={data} />;
  if (path.startsWith("/saved-routes/")) {
    const id = decodeURIComponent(path.slice("/saved-routes/".length));
    const route = data.routes.find((item) => item.id === id);
    if (route) return <RouteDetail data={data} route={route} />;
    return (
      <>
        <Note>That page needs internet. Here are your saved routes.</Note>
        <RoutesView data={data} />
      </>
    );
  }
  if (path === "/planner" && !(viewer.role === "bochur" && viewer.canSeePlanner === false)) {
    return <PlannerView data={data} days={snapshot.plannerDays} loadError="" adminPanel={null} />;
  }
  if (path === "/pre-planner" && viewer.canPreplanner !== false) return <PreplannerHome data={data} tasks={snapshot.preplannerTasks} />;
  if (path === "/map") {
    return (
      <>
        <Note>The map background needs internet. Pins for saved contacts still show if the map loads.</Note>
        <MapView data={data} />
      </>
    );
  }
  if (path === "/households" || path === "/") return contactsView(data, params);
  return (
    <>
      <Note>That page needs internet. Here are your saved contacts.</Note>
      {contactsView(data, new URLSearchParams())}
    </>
  );
}

function savedLabel(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The app with no connection: shows the data saved on this device, and logs visits to sync later. */
export function OfflineApp() {
  const offline = useOffline();
  const [loaded, setLoaded] = useState<{ snapshot: OfflineSnapshot | null; target: string } | null>(null);

  useEffect(() => {
    const target = safeTarget(new URLSearchParams(window.location.search).get("to"));
    void (async () => {
      let snapshot = await loadSnapshot();
      // Signal but nothing saved yet (first open of a Home Screen app, or a slow page): try to save a copy now.
      if (!snapshot && !isOffline()) {
        await refreshSnapshot(true);
        snapshot = await loadSnapshot();
      }
      return snapshot;
    })().then((snapshot) => {
      if (snapshot) {
        // Show the page's own address, so a reload once back online opens the real page.
        try {
          window.history.replaceState(window.history.state, "", target);
        } catch {
          // Address stays /offline; everything still works.
        }
      }
      setLoaded({ snapshot: snapshot ?? null, target });
    });
  }, []);

  const data = useMemo(() => {
    if (!loaded?.snapshot) return null;
    const merged = mergePendingVisits(loaded.snapshot.data, offline.queue);
    // No tutorial and no preview chrome offline.
    return { ...merged, viewer: { ...merged.viewer, tutorialDone: true } };
  }, [loaded, offline.queue]);

  if (!loaded) {
    return <div className="safe-page min-app-frame flex items-center justify-center p-8 text-sm text-muted-foreground">Opening saved data…</div>;
  }

  if (!loaded.snapshot || !data) {
    const cleared = savedCopyWasCleared();
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
    return (
      <div className="safe-page min-app-frame flex items-center justify-center px-4 py-12">
        <div className="glass w-full max-w-md rounded-3xl p-6 sm:p-8">
          <Logo />
          <h1 className="mt-6 font-heading text-3xl font-semibold text-foreground">You&apos;re offline</h1>
          {cleared ? (
            <p className="mt-2 text-sm text-muted-foreground">
              The contacts saved on this device were cleared by the {apple ? "iPhone" : "browser"} (this can happen when storage is low or the app hasn&apos;t been opened for a while). Visits waiting to sync are still kept. Open Cora Connect once with internet to save your contacts again.
            </p>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">
              Nothing is saved on this device yet. Open Cora Connect once while you have internet and it saves your contacts here for next time.
              {apple ? " On iPhone, open it from the Home Screen icon once with internet too, since the icon keeps its own copy." : ""}
            </p>
          )}
          <button type="button" onClick={() => window.location.reload()} className="mt-6 inline-flex h-11 items-center rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground">
            Try again
          </button>
        </div>
      </div>
    );
  }

  const households = data.households.map((household) => ({
    id: household.id,
    name: household.name,
    city: household.city,
    state: household.state,
    tags: household.tags,
    notes: data.viewer.canViewHistory ? labeledVisitNotes(household.notes, household.contactVisits ?? [], formatMedium) : [],
  }));

  return (
    <NeedsInternet resetKey="shell">
      <Shell viewer={data.viewer} households={households} summerMode={summerHiddenUntil() ? "hide" : "all"} summerHiddenUntil={summerHiddenUntil()} offlineView>
        {offline.online ? (
          <div className="mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-emerald-600/40 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
            <span className="flex-1">Back online.{offline.needsSignIn ? " Reload and sign in to sync your visits." : offline.queue.some((entry) => entry.userId === data.viewer.id) ? " Syncing your visits…" : ""}</span>
            <button type="button" className="h-8 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        ) : (
          <p className="sr-only">Offline. Showing data saved {savedLabel(loaded.snapshot.savedAt)}.</p>
        )}
        <NeedsInternet resetKey={loaded.target}>{pageFor(loaded.target, data, loaded.snapshot)}</NeedsInternet>
      </Shell>
    </NeedsInternet>
  );
}
