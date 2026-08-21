import type { LucideIcon } from "lucide-react";
import Link from "next/link";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  href,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: string;
  href?: string;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon" aria-hidden="true"><Icon size={22} /></span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action && href ? <Link className="button button-dark button-small" href={href}>{action}</Link> : null}
    </div>
  );
}
