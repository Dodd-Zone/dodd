// The quiet button with an icon, for the parts that are not from @dodd/ui yet: 32px high, 44px on a phone.
// Styles: app/styles/components.css.

import type { ButtonHTMLAttributes } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";

export function Button({ icon, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName }) {
  return (
    <button type="button" {...rest} className="c-btn c-btn--quiet">
      <Icon name={icon} />
      <span>{children}</span>
    </button>
  );
}
