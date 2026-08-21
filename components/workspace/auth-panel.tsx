"use client";

import { ArrowRight, LoaderCircle, ShieldCheck, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Logo } from "@/components/ui/logo";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import type { OrgRole } from "@/lib/domain";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";

interface AuthInvitation {
  token: string;
  email: string;
  organizationName: string;
  role: OrgRole;
}

export function AuthPanel({
  locale,
  dictionary,
  invitation,
  invalidInvitation = false,
}: {
  locale: Locale;
  dictionary: Dictionary;
  invitation?: AuthInvitation;
  invalidInvitation?: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">(invitation ? "signup" : "signin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "",
    organizationName: "",
    email: invitation?.email ?? "",
    password: "",
    locale,
  });

  function destinationAfterAuth() {
    if (invitation) return `/${locale}/app`;
    try {
      const pendingGoal = window.localStorage.getItem("omniagent.pendingGoal")?.trim();
      const pendingAt = Number(window.localStorage.getItem("omniagent.pendingGoalAt"));
      window.localStorage.removeItem("omniagent.pendingGoal");
      window.localStorage.removeItem("omniagent.pendingGoalAt");
      const isRecent = Number.isFinite(pendingAt) && Date.now() - pendingAt < 24 * 60 * 60 * 1000;
      if (pendingGoal && isRecent) return `/${locale}/app/build?goal=${encodeURIComponent(pendingGoal)}`;
    } catch {
      // Continue to the dashboard when browser storage is unavailable.
    }
    return `/${locale}/app`;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const endpoint = mode === "signin" ? "/api/auth/sign-in" : "/api/auth/sign-up";
      const payload = mode === "signin"
        ? { email: form.email, password: form.password }
        : invitation
          ? {
              name: form.name,
              email: form.email,
              password: form.password,
              locale: form.locale,
              invitationToken: invitation.token,
            }
          : form;
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json() as { error?: string; code?: string };
      if (!response.ok) {
        const invitationError = body.code?.startsWith("INVITATION_")
          ? dictionary.auth.invitation.invalid
          : undefined;
        throw new Error(invitationError ?? body.error ?? dictionary.common.errors.generic);
      }
      router.push(destinationAfterAuth()); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : dictionary.common.errors.generic); }
    finally { setBusy(false); }
  }

  async function enterDemo() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/demo", { method: "POST" });
      if (!response.ok) { const body = await response.json() as { error?: string }; throw new Error(body.error ?? dictionary.common.errors.generic); }
      router.push(destinationAfterAuth()); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : dictionary.common.errors.generic); }
    finally { setBusy(false); }
  }

  const auth = mode === "signin" ? dictionary.auth.signIn : dictionary.auth.signUp;
  return (
    <main className="auth-page">
      <section className="auth-story">
        <Logo locale={locale} />
        <div className="auth-story-main"><p className="eyebrow">{dictionary.marketing.hero.eyebrow}</p><h1>{dictionary.auth.shared.subtitle}</h1><p>{dictionary.marketing.hero.body}</p><div className="auth-stage-list">{[dictionary.builder.stageLabels.describe, dictionary.builder.stageLabels.clarify, dictionary.builder.stageLabels.brief, dictionary.builder.stageLabels.plan, dictionary.builder.stageLabels.build, dictionary.builder.stageLabels.deploy, dictionary.builder.stageLabels.approve].map((stage) => <span key={stage}>{stage}</span>)}</div></div>
        <p className="mono" style={{ fontSize: ".62rem", color: "rgba(255,255,255,.4)" }}>OMNIAGENT.WORK / CODEX / {dictionary.marketing.governance.eyebrow}</p>
      </section>
      <section className="auth-form-side">
        <div className="auth-card">
          <div className="auth-card-head"><span className="status-pill status-success"><span />{dictionary.common.status.live}</span><LanguageSwitcher locale={locale} compact /></div>
          <h2>{invitation ? dictionary.auth.invitation.title : auth.title}</h2><p>{invitation ? dictionary.auth.invitation.body : auth.body}</p>
          {invalidInvitation ? <div className="form-error" role="alert">{dictionary.auth.invitation.invalid}</div> : null}
          {invitation ? (
            <div className="form-success" role="status">
              <ShieldCheck size={18} aria-hidden="true" />
              <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: ".25rem .75rem", margin: 0 }}>
                <dt>{dictionary.auth.invitation.organization}</dt><dd style={{ margin: 0 }}>{invitation.organizationName}</dd>
                <dt>{dictionary.auth.invitation.role}</dt><dd style={{ margin: 0 }}>{dictionary.team.roles[invitation.role]}</dd>
              </dl>
            </div>
          ) : null}
          <form className="auth-form" onSubmit={(event) => void submit(event)}>
            {mode === "signup" ? <div className="form-grid"><div className="form-group" style={invitation ? { gridColumn: "1 / -1" } : undefined}><label className="field-label" htmlFor="auth-name">{dictionary.auth.shared.name}</label><input id="auth-name" className="text-field" autoComplete="name" required value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} /></div>{!invitation ? <div className="form-group"><label className="field-label" htmlFor="auth-org">{dictionary.auth.shared.organizationName}</label><input id="auth-org" className="text-field" autoComplete="organization" required value={form.organizationName} onChange={(event) => setForm((current) => ({ ...current, organizationName: event.target.value }))} /></div> : null}</div> : null}
            <div className="form-group"><label className="field-label" htmlFor="auth-email">{dictionary.auth.shared.email}</label><input id="auth-email" className="text-field" type="email" autoComplete="email" required readOnly={Boolean(invitation)} aria-describedby={invitation ? "invitation-email-note" : undefined} value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} placeholder="you@company.com" />{invitation ? <small id="invitation-email-note">{dictionary.auth.invitation.emailNotice}</small> : null}</div>
            <div className="form-group"><label className="field-label" htmlFor="auth-password">{dictionary.auth.shared.password}{mode === "signup" ? <small>{dictionary.auth.signUp.passwordHint}</small> : null}</label><input id="auth-password" className="text-field" type="password" minLength={mode === "signup" ? 12 : 1} autoComplete={mode === "signin" ? "current-password" : "new-password"} required value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} /></div>
            {error ? <div className="form-error" role="alert">{error}</div> : null}
            <button type="submit" className="button button-dark" disabled={busy} aria-busy={busy}>{busy ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <ArrowRight size={16} aria-hidden="true" />}{invitation ? dictionary.auth.invitation.submit : auth.submit}</button>
          </form>
          {!invitation ? <><div className="auth-divider">{dictionary.auth.shared.or}</div>
            <button type="button" className="button button-ghost demo-button" onClick={() => void enterDemo()} disabled={busy} aria-busy={busy}><Sparkles size={16} aria-hidden="true" />{dictionary.auth.demo.submit}</button>
            <p style={{ color: "#777b72", fontSize: ".65rem", textAlign: "center" }}>{dictionary.auth.demo.body}</p>
            <div className="auth-switch">{mode === "signin" ? dictionary.auth.signIn.noAccount : dictionary.auth.signUp.hasAccount} <button type="button" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); }}>{mode === "signin" ? dictionary.auth.signIn.signUp : dictionary.auth.signUp.signIn}</button></div></> : null}
        </div>
      </section>
    </main>
  );
}
