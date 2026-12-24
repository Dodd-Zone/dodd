"use client";

import { askDiscard } from "@/components/shell/AppDialog";
import { toast } from "@/components/shell/ToastHost";
import { ApiError, saveTaskSettings } from "@/lib/tasks-client";

/** The settings file can't be changed in place: written new it would lose what a person noted in it. */
export const losesComments = (e: unknown): e is ApiError => e instanceof ApiError && e.code === "comments";
export const KEPT = "content/tasks/settings.yaml keeps its comments, so nothing was saved.";

type Save = typeof saveTaskSettings;
/** Saves the task settings. Before comments in the file are lost it asks, and a no saves nothing. */
export const saveSettings: Save = async (settings, ifMtime, remap, ifIdentity) => {
  const from = window.location.pathname;
  try {
    return await saveTaskSettings(settings, ifMtime, remap, ifIdentity);
  } catch (e) {
    if (!losesComments(e)) throw e;
    if (window.location.pathname !== from) {
      // On another page nobody would know what the question is about.
      toast(`Your change of the task settings was not saved: ${KEPT}`, { tone: "error" });
      throw new Error(KEPT);
    }
    const yes = await askDiscard(
      "This change can't be made inside content/tasks/settings.yaml, so the file would be written new. Every value stays, but the comments in it are lost.\n\nTo keep them, cancel and make the change in the file by hand.",
      { title: "Save without the comments?", confirmLabel: "Save without comments", cancelLabel: "Cancel" },
    );
    if (!yes) throw new Error(KEPT);
    return saveTaskSettings(settings, ifMtime, remap, ifIdentity, true);
  }
};
