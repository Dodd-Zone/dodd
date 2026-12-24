"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button, Field, TextField } from "@dodd/ui";
import { LOGO_MAX_KIB, LOGO_TYPES } from "./form";

interface LogoFieldProps {
  label: ReactNode;
  error?: string;
  /** The path in the project's folder, a picked picture as a data: address, or "" for none. */
  value: string;
  /** Where the saved picture is. */
  href: string | null;
  /** Why the saved one can't be shown. */
  unread?: string;
  onChange: (value: string) => void;
  onRefuse: (why: string) => void;
}

/** The project's logo: Browse takes a picture of this device, which goes into the project's folder with the next save. */
export function LogoField({ label, error, value, href, unread, onChange, onRefuse }: LogoFieldProps) {
  /** Kept, or the browser may drop it while its window is open. */
  const chooser = useRef<HTMLInputElement | null>(null);
  /** The name of its file, which is not kept with it. */
  const [picked, setPicked] = useState("");
  const again = useRef<HTMLButtonElement>(null);
  const isNew = value.startsWith("data:");

  async function take(file: File | undefined) {
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) return onRefuse(`${file.name} is not a PNG, JPEG, WebP, GIF or SVG picture`);
    if (file.size > LOGO_MAX_KIB * 1024) return onRefuse(`${file.name} has ${Math.ceil(file.size / 1024)} KiB, and a logo may have ${LOGO_MAX_KIB}`);
    const reader = new FileReader();
    reader.onerror = () => onRefuse(`${file.name} can't be read`);
    reader.onload = () => {
      setPicked(file.name);
      onChange(String(reader.result));
    };
    reader.readAsDataURL(file);
  }
  function browse() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = LOGO_TYPES.join();
    input.onchange = () => void take(input.files?.[0]);
    chooser.current = input;
    input.click();
  }

  const src = isNew ? value : value && href;
  return (
    <div data-part="logo">
      <Field label={label} error={error ?? (value && !isNew ? unread : undefined)} help={`A picture of up to ${LOGO_MAX_KIB} KiB`}>
        <TextField value={isNew ? picked || "New picture" : value} placeholder="No logo" readOnly mono title={value && !isNew ? value : undefined} />
      </Field>
      <div data-part="logo-actions">
        {src ? <img src={src} alt="" /> : null}
        <Button ref={again} variant="secondary" onClick={browse}>Browse<span className="sr-only"> for a logo</span></Button>
        {/* It goes away with the logo: the focus goes to the button that brings another one. */}
        {value ? <Button variant="quiet" onClick={() => { again.current?.focus(); onChange(""); }}>Remove<span className="sr-only"> the logo</span></Button> : null}
      </div>
    </div>
  );
}
