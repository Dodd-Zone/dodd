"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

/** A link to another tab of the same project. Back returns to the tab before it, and from the first one to where the project was opened. */
export const TabLink = (props: ComponentProps<typeof Link>) => <Link {...props} scroll={false} prefetch={false} />;
