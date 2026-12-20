import type { LucideIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { getSettingsSectionIconNode } from "../settings-navigation-meta.js";

export function SettingsSectionHeader({ action, bodyClassName, children, eyebrow, icon: Icon, title }: {
  action?: ReactNode;
  bodyClassName?: string;
  children: ReactNode;
  eyebrow: string;
  icon?: LucideIcon;
  title: string;
}): ReactElement {
  return <section className="settings-section" aria-labelledby={`settings-${title}`}>
    <header className="settings-section__header">
      <div className="settings-section__title-row">
        <div className="settings-section__heading">
          {Icon ? (
            <Icon aria-hidden="true" className="settings-section__title-icon" size={19} strokeWidth={2} />
          ) : (
            getSettingsSectionIconNode(title)
          )}
          <h2 id={`settings-${title}`}>{title}</h2>
        </div>
        <p className="settings-section__description">{eyebrow}</p>
      </div>
      {action ?? null}
    </header>
    <div className={`settings-section__body${bodyClassName ? ` ${bodyClassName}` : ""}`}>{children}</div>
  </section>;
}
