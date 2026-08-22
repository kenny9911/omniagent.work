"use client";

import { clsx } from "clsx";
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Cable,
  ChevronRight,
  ChevronsUpDown,
  CircleCheckBig,
  CreditCard,
  FileClock,
  FlaskConical,
  FolderKanban,
  Home,
  LayoutTemplate,
  Network,
  Plus,
  Server,
  Settings,
  Shield,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { StatusDot } from "@/components/ui/status-dot";
import { CODEX_RUNTIME_VERSION } from "@/lib/codex/runtime-version";
import type { SessionUser } from "@/lib/domain";
import { localeAccessibilityLabels, type Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

function initials(value: string) {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? `${parts[0][0]}${parts.at(-1)?.[0] ?? ""}` : value.slice(0, 2)).toUpperCase();
}

export function AppShell({
  children,
  dictionary,
  locale,
  pendingApprovalCount,
  user,
}: {
  children: ReactNode;
  dictionary: Dictionary;
  locale: Locale;
  pendingApprovalCount: number;
  user: SessionUser;
}) {
  const pathname = usePathname();
  const appRoot = `/${locale}/app`;

  const primary: NavItem[] = [
    { href: appRoot, label: dictionary.shell.nav.home, icon: Home },
    { href: `${appRoot}/projects`, label: dictionary.shell.nav.projects, icon: FolderKanban },
    {
      href: `${appRoot}/approvals`,
      label: dictionary.shell.nav.approvals,
      icon: CircleCheckBig,
      badge: pendingApprovalCount,
    },
    { href: `${appRoot}/runs`, label: dictionary.shell.nav.runs, icon: Activity },
    { href: `${appRoot}/agents`, label: dictionary.shell.nav.agents, icon: Bot },
  ];

  const library: NavItem[] = [
    { href: `${appRoot}/workflows`, label: dictionary.shell.nav.workflows, icon: Workflow },
    { href: `${appRoot}/templates`, label: dictionary.shell.nav.templates, icon: LayoutTemplate },
  ];

  const context: NavItem[] = [
    { href: `${appRoot}/connections`, label: dictionary.shell.nav.connections, icon: Cable },
    { href: `${appRoot}/knowledge`, label: dictionary.shell.nav.knowledge, icon: BookOpen },
  ];

  const observe: NavItem[] = [
    { href: `${appRoot}/evaluations`, label: dictionary.shell.nav.evaluations, icon: FlaskConical },
    { href: `${appRoot}/analytics`, label: dictionary.shell.nav.analytics, icon: BarChart3 },
  ];

  const admin: NavItem[] = [
    { href: `${appRoot}/gateway`, label: dictionary.shell.nav.gateway, icon: Network },
    { href: `${appRoot}/environments`, label: dictionary.shell.nav.environments, icon: Server },
    { href: `${appRoot}/policies`, label: dictionary.shell.nav.policies, icon: Shield },
    { href: `${appRoot}/team`, label: dictionary.shell.nav.team, icon: Users },
    { href: `${appRoot}/audit`, label: dictionary.shell.nav.audit, icon: FileClock },
    { href: `${appRoot}/billing`, label: dictionary.shell.nav.billing, icon: CreditCard },
    { href: `${appRoot}/settings`, label: dictionary.shell.nav.settings, icon: Settings },
  ];

  const allItems = [...primary, ...library, ...context, ...observe, ...admin];
  const isActive = (href: string) =>
    href === appRoot ? pathname === appRoot : pathname === href || pathname.startsWith(`${href}/`);
  const currentItem = [...allItems].reverse().find((item) => isActive(item.href));
  const currentLabel = pathname.startsWith(`${appRoot}/build`)
    ? dictionary.shell.header.newProject
    : currentItem?.label ?? dictionary.shell.nav.home;

  function navLink(item: NavItem) {
    const Icon = item.icon;
    const active = isActive(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        className={clsx(active && "is-active")}
        aria-current={active ? "page" : undefined}
        title={item.label}
      >
        <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
        <span>{item.label}</span>
        {item.badge ? <span className="nav-badge">{item.badge > 99 ? "99+" : item.badge}</span> : null}
      </Link>
    );
  }

  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content">{localeAccessibilityLabels[locale].skipToContent}</a>
      <aside className="app-sidebar">
        <div className="sidebar-head">
          <Link href={appRoot} className="brand" aria-label="OmniAgent.Work">
            <span className="brand-mark" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="brand-word">OmniAgent<span>.Work</span></span>
          </Link>
        </div>

        <Link
          href={`${appRoot}/settings`}
          className="workspace-switcher"
          aria-label={dictionary.shell.workspace.switch}
          title={dictionary.shell.workspace.settings}
        >
          <span className="workspace-switcher-main">
            <span className="workspace-avatar" aria-hidden="true">{initials(user.organizationName)}</span>
            <span>
              <strong>{user.organizationName}</strong>
              <small>{dictionary.team.roles[user.role]}</small>
            </span>
          </span>
          <ChevronsUpDown size={14} aria-hidden="true" />
        </Link>

        <Link className="button button-dark button-small sidebar-new" href={`${appRoot}/build`}>
          <Plus size={15} aria-hidden="true" />
          {dictionary.shell.header.newProject}
        </Link>

        <nav className="sidebar-nav" aria-label={localeAccessibilityLabels[locale].mainNavigation}>
          {primary.map(navLink)}
          <span className="sidebar-section-label">{dictionary.shell.nav.library}</span>
          {library.map(navLink)}
          <span className="sidebar-section-label">{dictionary.shell.nav.context}</span>
          {context.map(navLink)}
          <span className="sidebar-section-label">{dictionary.shell.nav.observe}</span>
          {observe.map(navLink)}
          <span className="sidebar-section-label">{dictionary.shell.nav.admin}</span>
          {admin.map(navLink)}
        </nav>

        <div className="sidebar-spacer" />
        <div className="sidebar-runtime">
          <div className="sidebar-runtime-top">
            <span>Codex</span>
            <StatusDot label={dictionary.common.labels.version} tone="neutral" />
          </div>
          <p>Runtime v{CODEX_RUNTIME_VERSION}</p>
        </div>
        <Link className="sidebar-user" href={`${appRoot}/settings`} title={dictionary.shell.userMenu.profile}>
          <span className="user-avatar" aria-hidden="true">{initials(user.name)}</span>
          <div>
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </div>
        </Link>
      </aside>

      <div className="app-body">
        <header className="app-topbar">
          <div className="breadcrumbs">
            <span title={user.organizationName}>{user.organizationName}</span>
            <ChevronRight size={13} aria-hidden="true" />
            <strong>{currentLabel}</strong>
          </div>
          <div className="topbar-actions">
            <Link
              className="icon-button"
              href={`${appRoot}/projects`}
              aria-label={dictionary.shell.nav.projects}
              title={dictionary.shell.nav.projects}
            >
              <FolderKanban size={16} aria-hidden="true" />
            </Link>
            <Link
              className="icon-button"
              href={`${appRoot}/approvals`}
              aria-label={dictionary.shell.header.notifications}
              title={dictionary.shell.header.notifications}
            >
              <Bell size={16} aria-hidden="true" />
            </Link>
            <LanguageSwitcher locale={locale} compact />
            <Link className="button button-dark button-small" href={`${appRoot}/build`}>
              <Plus size={15} aria-hidden="true" />
              <span>{dictionary.shell.header.newProject}</span>
            </Link>
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}
