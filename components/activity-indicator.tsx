"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

/**
 * App-wide "something is happening" feedback:
 * - a thin bar across the top while a page is loading (link taps, back/forward) or a save is running;
 * - the button that started a save gets a small spinner and can't be tapped twice.
 * Saves are detected from Next.js server-action requests (the "Next-Action" header), so every button
 * that saves gets this without its own code. Nothing about the request itself changes.
 */

type Listener = (active: number) => void;
let active = 0;
const listeners = new Set<Listener>();
function bump(delta: number) {
  active = Math.max(0, active + delta);
  for (const listener of listeners) listener(active);
}

let navToken = 0;
let navTimer: number | undefined;
function startNav() {
  if (navToken) return;
  navToken = 1;
  bump(1);
  window.clearTimeout(navTimer);
  // Never leave the bar stuck (e.g. a navigation the router cancelled, or an offline fallback page).
  navTimer = window.setTimeout(endNav, 15000);
}
function endNav() {
  if (!navToken) return;
  navToken = 0;
  window.clearTimeout(navTimer);
  bump(-1);
}

let renderedKey = "";
let lastPress: { el: HTMLElement; at: number } | null = null;
let fetchPatched = false;

function isActionRequest(input: RequestInfo | URL, init?: RequestInit) {
  const headers = init?.headers ?? (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
  if (!headers) return false;
  if (headers instanceof Headers) return headers.has("next-action");
  if (Array.isArray(headers)) return headers.some(([key]) => key.toLowerCase() === "next-action");
  return Object.keys(headers).some((key) => key.toLowerCase() === "next-action");
}

function markBusy(el: HTMLElement) {
  const count = Number(el.dataset.busyCount || "0") + 1;
  el.dataset.busyCount = String(count);
  if (count === 1) {
    el.style.setProperty("--busy-color", getComputedStyle(el).color);
    el.setAttribute("data-busy", "true");
    el.setAttribute("aria-busy", "true");
  }
}
function clearBusy(el: HTMLElement) {
  const count = Math.max(0, Number(el.dataset.busyCount || "0") - 1);
  el.dataset.busyCount = String(count);
  if (count === 0) {
    el.removeAttribute("data-busy");
    el.removeAttribute("aria-busy");
    delete el.dataset.busyCount;
  }
}

function patchFetch() {
  if (fetchPatched || typeof window === "undefined") return;
  fetchPatched = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let action = false;
    try {
      action = isActionRequest(input, init);
    } catch {
      action = false;
    }
    if (!action) return original(input, init);
    const pressed = lastPress && Date.now() - lastPress.at < 1500 && lastPress.el.isConnected ? lastPress.el : null;
    lastPress = null;
    bump(1);
    if (pressed) markBusy(pressed);
    const done = () => {
      bump(-1);
      if (pressed) clearBusy(pressed);
    };
    return original(input, init).then(
      (response) => {
        done();
        return response;
      },
      (error) => {
        done();
        throw error;
      },
    );
  };
}

function sameDocumentTarget(anchor: HTMLAnchorElement) {
  if (anchor.target && anchor.target !== "_self") return false;
  if (anchor.hasAttribute("download")) return false;
  const href = anchor.getAttribute("href");
  if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("sms:")) return false;
  let url: URL;
  try {
    url = new URL(anchor.href, window.location.href);
  } catch {
    return false;
  }
  if (url.origin !== window.location.origin) return false;
  if (url.pathname.startsWith("/api/")) return false;
  return url.pathname !== window.location.pathname || url.search !== window.location.search;
}

function RouteWatcher() {
  const pathname = usePathname();
  const search = useSearchParams();
  const key = `${pathname}?${search?.toString() ?? ""}`;
  const first = useRef(true);
  useEffect(() => {
    renderedKey = `${window.location.pathname}${window.location.search}`;
    if (first.current) {
      first.current = false;
      return;
    }
    endNav();
  }, [key]);
  return null;
}

export function ActivityIndicator() {
  const [count, setCount] = useState(0);
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    patchFetch();
    const listener: Listener = (value) => setCount(value);
    listeners.add(listener);
    const onPointer = (event: Event) => {
      const target = event.target as Element | null;
      const button = target?.closest?.("button, [role='menuitem'], [role='option']") as HTMLElement | null;
      if (button) lastPress = { el: button, at: Date.now() };
    };
    const onClick = (event: MouseEvent) => {
      onPointer(event);
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (anchor && sameDocumentTarget(anchor)) startNav();
    };
    const onSubmit = (event: Event) => {
      const submitter = (event as SubmitEvent).submitter as HTMLElement | null;
      if (submitter) lastPress = { el: submitter, at: Date.now() };
    };
    const onPop = () => {
      // Back/forward to a different page only (not a hash change or a dialog closing via history).
      if (`${window.location.pathname}${window.location.search}` !== renderedKey) startNav();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    window.addEventListener("popstate", onPop);
    return () => {
      listeners.delete(listener);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  // Bar: jumps in, creeps toward 90% while busy, finishes to 100% and fades out.
  useEffect(() => {
    if (count > 0) {
      setVisible(true);
      setWidth((current) => (current > 0 && current < 90 ? current : 12));
      const timer = window.setInterval(() => {
        setWidth((current) => (current >= 90 ? current : current + Math.max(0.5, (90 - current) * 0.08)));
      }, 250);
      return () => window.clearInterval(timer);
    }
    if (!visible) return;
    setWidth(100);
    const timer = window.setTimeout(() => {
      setVisible(false);
      setWidth(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [count, visible]);

  return (
    <>
      <Suspense fallback={null}>
        <RouteWatcher />
      </Suspense>
      <div className="cora-progress" data-visible={visible ? "true" : "false"} role="progressbar" aria-hidden={!visible} aria-label="Loading">
        <div className="cora-progress-bar" style={{ width: `${width}%` }} />
      </div>
    </>
  );
}
