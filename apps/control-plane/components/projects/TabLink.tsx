"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

/** A link to another tab of the same project. It takes the place of this one in the history, so Back leads to where the project was opened. What leads to another page is a plain Link. */
export const TabLink = (props: ComponentProps<typeof Link>) => <Link {...props} replace scroll={false} prefetch={false} />;
