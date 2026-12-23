"use client";

// Shell-level UI context. The persistent modals (Ctrl-K palette, capture,
// feedback, process-inbox) live in the shell so every page can trigger them, and the
// Library list can re-fetch after a capture/process/move write. Pages register
// a refresh callback; the modals call it on success.

import { createContext, useContext, useCallback, useRef, useState, type ReactNode } from "react";

export interface CapturePreset {
  presetKind?: string;
  presetSlug?: string;
}

interface ShellUI {
  // palette
  paletteOpen: boolean;
  openPalette: () => void;
  closePalette: () => void;
  // capture
  captureOpen: boolean;
  capturePreset: CapturePreset;
  openCapture: (preset?: CapturePreset) => void;
  closeCapture: () => void;
  // process inbox
  processOpen: boolean;
  processId: string | null;
  openProcess: (id: string) => void;
  closeProcess: () => void;
  // feedback: the address it was opened from, null while closed
  feedbackFrom: string | null;
  openFeedback: () => void;
  closeFeedback: () => void;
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
  const [capturePreset, setCapturePreset] = useState<CapturePreset>({});
  const [processOpen, setProcessOpen] = useState(false);
  const [processId, setProcessId] = useState<string | null>(null);
  const [feedbackFrom, setFeedbackFrom] = useState<string | null>(null);

  const refreshRef = useRef<(() => void) | null>(null);

  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  const openCapture = useCallback((preset: CapturePreset = {}) => {
    setCapturePreset(preset);
    setCaptureOpen(true);
  }, []);
  const closeCapture = useCallback(() => setCaptureOpen(false), []);

  const openProcess = useCallback((id: string) => {
    setProcessId(id);
    setProcessOpen(true);
  }, []);
  const closeProcess = useCallback(() => {
    setProcessOpen(false);
    setProcessId(null);
  }, []);

  const openFeedback = useCallback(() => setFeedbackFrom(window.location.pathname + window.location.search), []);
  const closeFeedback = useCallback(() => setFeedbackFrom(null), []);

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
    capturePreset,
    openCapture,
    closeCapture,
    processOpen,
    processId,
    openProcess,
    closeProcess,
    feedbackFrom,
    openFeedback,
    closeFeedback,
    registerRefresh,
    fireRefresh,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
