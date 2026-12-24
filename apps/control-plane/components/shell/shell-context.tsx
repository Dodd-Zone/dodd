"use client";

// Shell-level UI context. The persistent modals (Ctrl-K palette, capture,
// feedback) live in the shell so every page can trigger them, and the
// Library list can re-fetch after a capture. Pages register
// a refresh callback; the modals call it on success.

import { createContext, useContext, useCallback, useRef, useState, type ReactNode } from "react";

interface ShellUI {
  // palette
  paletteOpen: boolean;
  openPalette: () => void;
  closePalette: () => void;
  // capture
  captureOpen: boolean;
  openCapture: () => void;
  closeCapture: () => void;
  // feedback: the address it was opened from, null while closed
  feedbackFrom: string | null;
  openFeedback: () => void;
  closeFeedback: () => void;
  // the list of keyboard shortcuts
  shortcutsOpen: boolean;
  openShortcuts: () => void;
  closeShortcuts: () => void;
  // refresh hook — pages register their reload fn; modals fire it after a write
  registerRefresh: (fn: () => void) => void;
  fireRefresh: () => void;
}

const Ctx = createContext<ShellUI | null>(null);

export function useShellUI(): ShellUI {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useShellUI must be used within <ShellUIProvider>");
  return ctx;
}

export function ShellUIProvider({ children }: { children: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [feedbackFrom, setFeedbackFrom] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const refreshRef = useRef<(() => void) | null>(null);

  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  const openCapture = useCallback(() => setCaptureOpen(true), []);
  const closeCapture = useCallback(() => setCaptureOpen(false), []);

  const openFeedback = useCallback(() => setFeedbackFrom(window.location.pathname + window.location.search), []);
  const closeFeedback = useCallback(() => setFeedbackFrom(null), []);

  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  const registerRefresh = useCallback((fn: () => void) => {
    refreshRef.current = fn;
  }, []);
  const fireRefresh = useCallback(() => {
    refreshRef.current?.();
  }, []);

  const value: ShellUI = {
    paletteOpen,
    openPalette,
    closePalette,
    captureOpen,
    openCapture,
    closeCapture,
    feedbackFrom,
    openFeedback,
    closeFeedback,
    shortcutsOpen,
    openShortcuts,
    closeShortcuts,
    registerRefresh,
    fireRefresh,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
