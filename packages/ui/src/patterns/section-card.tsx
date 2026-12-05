import type { ReactElement, ReactNode } from "react";

import { cn } from "../lib/cn.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../primitives/card.js";

export type SectionCardProps = {
  title: ReactNode;
  description?: ReactNode | undefined;
  icon?: ReactNode | undefined;
  action?: ReactNode | undefined;
  children: ReactNode;
  className?: string | undefined;
  contentClassName?: string | undefined;
};

/** Consistent section container combining a header, optional description/action, and card surface. */
export function SectionCard({
  title,
  description,
  icon,
  action,
  children,
  className,
  contentClassName,
}: SectionCardProps): ReactElement {
  return (
    <Card data-slot="section-card" className={cn(className)}>
      <CardHeader className="items-center">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon !== undefined ? (
            <span aria-hidden="true" className="inline-flex shrink-0 items-center text-[var(--app-muted-foreground)]">
              {icon}
            </span>
          ) : null}
          <div className="grid min-w-0 gap-0.5">
            <CardTitle className="truncate">{title}</CardTitle>
            {description !== undefined ? <CardDescription>{description}</CardDescription> : null}
          </div>
        </div>
        {action !== undefined ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
      </CardHeader>
      <CardContent className={cn(contentClassName)}>{children}</CardContent>
    </Card>
  );
}
