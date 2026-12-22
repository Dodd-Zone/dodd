"use client";

import { useRouter } from "next/navigation";
import { useRef } from "react";
import { Button } from "@dodd/ui";

/** Reads the record's page again, as a live page does by itself on a change. `asOf` is new each time. */
export function ReadAgain({ asOf }: { asOf: number }) {
  const router = useRouter();
  const seen = useRef(new Set<number>());
  seen.current.add(asOf);
  return (
    <p>
      <Button onClick={() => router.refresh()}>Read again</Button> <span>{`Read ${seen.current.size} times`}</span>
    </p>
  );
}
