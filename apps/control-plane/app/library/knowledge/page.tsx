// /library/knowledge was a tab of its own for the knowledge checks (core 0.11.0 to 0.52).
// They are the second half of one Health page now (v0.53, Q97); the old address and its
// bookmarks keep working.
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function KnowledgePage() {
  redirect("/library/health#health-knowledge");
}
