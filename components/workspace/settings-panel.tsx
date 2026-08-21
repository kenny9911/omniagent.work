"use client";

import {
  Bell,
  Check,
  CreditCard,
  DatabaseZap,
  LoaderCircle,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
  X,
  Zap,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type KeyboardEvent } from "react";
import { containDialogFocus } from "@/lib/accessibility";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { isLocale, localeLabels, type Locale } from "@/lib/i18n/config";
import type { ProviderConfigView } from "@/lib/db/repositories";

interface ProfileView {
  id: string;
  email: string;
  name: string;
  locale: string;
  avatarUrl: string | null;
  role: string;
  organization: { id: string; name: string; slug: string; plan: string };
}

type SettingsTab = "profile" | "providers" | "preferences" | "notifications" | "security" | "billing";

export function SettingsPanel({
  dictionary,
  locale,
  initialProfile,
  initialProviders,
}: {
  dictionary: Dictionary;
  locale: Locale;
  initialProfile: ProfileView;
  initialProviders: ProviderConfigView[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<SettingsTab>("providers");
  const [profile, setProfile] = useState(initialProfile);
  const [providers, setProviders] = useState(initialProviders);
  const [modal, setModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [providerForm, setProviderForm] = useState({ provider: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", apiKey: "", defaultModel: "gpt-5.6-terra", isDefault: providers.length === 0 });
  const addProviderButtonRef = useRef<HTMLButtonElement>(null);
  const canManageProviders = initialProfile.role === "owner" || initialProfile.role === "admin";

  const tabs: Array<[SettingsTab, typeof UserRound, string]> = [
    ["profile", UserRound, dictionary.settings.nav.profile],
    ["providers", DatabaseZap, dictionary.providers.header.title],
    ["preferences", SlidersHorizontal, dictionary.settings.nav.preferences],
    ["notifications", Bell, dictionary.settings.nav.notifications],
    ["security", ShieldCheck, dictionary.settings.nav.security],
    ["billing", CreditCard, dictionary.settings.nav.billing],
  ];

  async function saveProfile() {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/settings/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: profile.name, locale: profile.locale }) });
      const body = await response.json() as { profile?: ProfileView; error?: string };
      if (!response.ok || !body.profile) throw new Error(body.error ?? dictionary.common.errors.generic);
      setProfile(body.profile); setMessage({ tone: "success", text: dictionary.settings.profile.success });
      if (isLocale(body.profile.locale) && body.profile.locale !== locale) router.push(`/${body.profile.locale}/app/settings`);
    } catch (error) { setMessage({ tone: "error", text: error instanceof Error ? error.message : dictionary.common.errors.generic }); }
    finally { setBusy(false); }
  }

  async function addProvider() {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/settings/providers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...providerForm, enabled: true }) });
      const body = await response.json() as { provider?: ProviderConfigView; error?: string };
      if (!response.ok || !body.provider) throw new Error(body.error ?? dictionary.common.errors.generic);
      setProviders((current) => [body.provider!, ...current.map((item) => providerForm.isDefault ? { ...item, isDefault: false } : item)]);
      setModal(false); setMessage({ tone: "success", text: dictionary.providers.form.testSuccess });
      setProviderForm((current) => ({ ...current, apiKey: "", isDefault: false }));
    } catch (error) { setMessage({ tone: "error", text: error instanceof Error ? error.message : dictionary.common.errors.generic }); }
    finally { setBusy(false); }
  }

  async function toggleProvider(provider: ProviderConfigView) {
    setMessage(null);
    try {
      const response = await fetch("/api/settings/providers", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: provider.id, enabled: !provider.enabled }) });
      const body = await response.json() as { provider?: ProviderConfigView; error?: string };
      if (!response.ok || !body.provider) throw new Error(body.error ?? dictionary.common.errors.generic);
      setProviders((current) => current.map((item) => item.id === provider.id ? body.provider! : item));
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : dictionary.common.errors.generic });
    }
  }

  function closeModal() {
    setModal(false);
    setMessage(null);
    window.requestAnimationFrame(() => addProviderButtonRef.current?.focus());
  }

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, currentTab: SettingsTab) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = tabs.findIndex(([id]) => id === currentTab);
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? tabs.length - 1
        : event.key === "ArrowRight"
          ? (currentIndex + 1) % tabs.length
          : (currentIndex - 1 + tabs.length) % tabs.length;
    const nextTab = tabs[nextIndex][0];
    setTab(nextTab);
    setMessage(null);
    window.requestAnimationFrame(() => document.getElementById(`settings-tab-${nextTab}`)?.focus());
  }

  return (
    <div className="app-content">
      <header className="page-head"><div><p className="eyebrow">{dictionary.shell.nav.admin}</p><h1>{tab === "providers" ? dictionary.providers.header.title : dictionary.settings.nav.title}</h1><p>{tab === "providers" ? dictionary.providers.header.body : dictionary.settings[tab === "profile" ? "profile" : tab === "preferences" ? "preferences" : tab === "notifications" ? "notifications" : tab === "security" ? "security" : "billing"].body}</p></div>{tab === "providers" && canManageProviders ? <button ref={addProviderButtonRef} type="button" className="button button-acid" onClick={() => setModal(true)}><Plus size={16} aria-hidden="true" />{dictionary.providers.header.addProvider}</button> : null}</header>
      <div className="settings-layout">
        <div className="settings-nav" role="tablist" aria-label={dictionary.settings.nav.title}>{tabs.map(([id, Icon, label]) => <button id={`settings-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls={`settings-panel-${id}`} tabIndex={tab === id ? 0 : -1} className={tab === id ? "is-active" : ""} onClick={() => { setTab(id); setMessage(null); }} onKeyDown={(event) => moveTab(event, id)} key={id}><Icon size={15} aria-hidden="true" />{label}</button>)}</div>
        <div className="settings-main" role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`}>
          {message && !modal ? <div className={message.tone === "error" ? "form-error" : "form-success"} role={message.tone === "error" ? "alert" : "status"}>{message.tone === "success" ? <Check size={14} aria-hidden="true" /> : null}{message.text}</div> : null}

          {tab === "providers" ? (
            <>
              <div className="metric-strip" style={{ marginTop: 0 }}><div className="metric-cell"><small>{dictionary.providers.overview.configured}</small><strong>{providers.length}</strong><span>{providers.filter((item) => item.enabled).length} {dictionary.providers.status.healthy}</span></div><div className="metric-cell"><small>{dictionary.providers.overview.healthy}</small><strong>{providers.filter((item) => item.enabled).length}</strong><span>{dictionary.providers.status.healthy}</span></div><div className="metric-cell"><small>{dictionary.providers.overview.requests}</small><strong>1,284</strong><span>+18%</span></div><div className="metric-cell"><small>{dictionary.providers.overview.cost}</small><strong>$42.18</strong><span>{dictionary.providers.usage.period}</span></div></div>
              <section className="settings-section"><div className="settings-section-head"><div><h2>{dictionary.providers.overview.configured}</h2><p>{dictionary.providers.header.body}</p></div></div><div className="settings-section-body">{providers.length ? <div className="provider-grid">{providers.map((provider) => <div className="provider-card" key={provider.id}><div className="provider-card-top"><div className="provider-identity"><span className="provider-logo" aria-hidden="true">{provider.provider.slice(0, 2).toUpperCase()}</span><div><strong>{provider.label}</strong><small>{provider.provider} · {provider.defaultModel}</small></div></div><button type="button" role="switch" aria-checked={provider.enabled} aria-label={`${provider.label}: ${provider.enabled ? dictionary.providers.status.healthy : dictionary.providers.status.unavailable}`} className="toggle" disabled={!canManageProviders} onClick={() => void toggleProvider(provider)} /></div><p>{provider.apiKeyMasked ?? dictionary.common.labels.none}</p><div className="provider-card-actions"><span className={`status-pill ${provider.enabled ? "status-success" : ""}`}><span />{provider.enabled ? dictionary.providers.status.healthy : dictionary.providers.status.unavailable}</span>{provider.isDefault ? <span className="status-pill status-info"><span />{dictionary.providers.routing.defaultPolicy}</span> : null}</div></div>)}</div> : <div className="empty-state"><span className="empty-state-icon" aria-hidden="true"><DatabaseZap size={21} /></span><h3>{dictionary.providers.empty.title}</h3><p>{dictionary.providers.empty.body}</p>{canManageProviders ? <button type="button" className="button button-dark button-small" onClick={() => setModal(true)}>{dictionary.providers.empty.cta}</button> : null}</div>}</div></section>
              <section className="settings-section"><div className="settings-section-head"><div><h2>{dictionary.providers.routing.title}</h2><p>{dictionary.providers.routing.body}</p></div></div><div className="settings-section-body"><div className="data-table-wrap"><table className="data-table"><caption className="sr-only">{dictionary.providers.routing.title}</caption><thead><tr><th>{dictionary.providers.routing.taskClass}</th><th>{dictionary.providers.routing.primary}</th><th>{dictionary.providers.routing.fallbacks}</th><th>{dictionary.providers.routing.budget}</th></tr></thead><tbody><tr><td>{dictionary.builder.stageLabels.plan} / {dictionary.builder.stageLabels.clarify}</td><td>{dictionary.providers.routing.defaultPolicy}</td><td>{dictionary.providers.routing.fallbacks}</td><td>$0.50</td></tr><tr><td>Codex · {dictionary.builder.stageLabels.build}</td><td>{dictionary.providers.routing.primary}</td><td>—</td><td>$5.00</td></tr></tbody></table></div></div></section>
            </>
          ) : null}

          {tab === "profile" ? <section className="settings-section"><div className="settings-section-head"><div><h2>{dictionary.settings.profile.title}</h2><p>{dictionary.settings.profile.body}</p></div></div><div className="settings-section-body"><div className="form-grid"><div className="form-group"><label className="field-label" htmlFor="profile-name">{dictionary.settings.profile.name}</label><input id="profile-name" className="text-field" value={profile.name} onChange={(event) => setProfile((current) => ({ ...current, name: event.target.value }))} /></div><div className="form-group"><label className="field-label" htmlFor="profile-email">{dictionary.settings.profile.email}</label><input id="profile-email" className="text-field" value={profile.email} disabled /></div><div className="form-group"><label className="field-label" htmlFor="profile-locale">{dictionary.settings.preferences.language}</label><select id="profile-locale" className="select-field" value={profile.locale} onChange={(event) => setProfile((current) => ({ ...current, locale: event.target.value }))}>{Object.entries(localeLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></div><div className="form-group"><label className="field-label" htmlFor="profile-organization">{dictionary.settings.organization.name}</label><input id="profile-organization" className="text-field" value={profile.organization.name} disabled /></div></div><div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}><button type="button" className="button button-dark" disabled={busy} aria-busy={busy} onClick={() => void saveProfile()}>{busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}{dictionary.settings.profile.save}</button></div></div></section> : null}

          {tab === "preferences" ? <GenericSettings title={dictionary.settings.preferences.title} body={dictionary.settings.preferences.body} rows={[[dictionary.settings.preferences.language, localeLabels[locale]], [dictionary.settings.preferences.timezone, "Asia/Taipei (UTC+8)"], [dictionary.settings.preferences.theme, dictionary.settings.preferences.light], [dictionary.settings.preferences.density, dictionary.settings.preferences.comfortable]]} /> : null}
          {tab === "notifications" ? <GenericSettings title={dictionary.settings.notifications.title} body={dictionary.settings.notifications.body} rows={[[dictionary.settings.notifications.approvals, dictionary.settings.notifications.instant], [dictionary.settings.notifications.failedRuns, dictionary.settings.notifications.instant], [dictionary.settings.notifications.budget, dictionary.settings.notifications.daily], [dictionary.settings.notifications.digest, dictionary.settings.notifications.weekly]]} /> : null}
          {tab === "security" ? <GenericSettings title={dictionary.settings.security.title} body={dictionary.settings.security.body} rows={[[dictionary.settings.security.password, "••••••••••••"], [dictionary.settings.security.sessions, "1"], [dictionary.settings.security.apiKeys, dictionary.common.labels.none], [dictionary.settings.security.connections, dictionary.common.labels.none]]} /> : null}
          {tab === "billing" ? <GenericSettings title={dictionary.settings.billing.title} body={dictionary.settings.billing.body} rows={[[dictionary.settings.billing.plan, profile.organization.plan], [dictionary.settings.billing.usage, "$42.18 / $500"], [dictionary.settings.billing.budget, "$500"], [dictionary.settings.billing.invoices, dictionary.common.empty.noData]]} /> : null}
        </div>
      </div>

      {modal ? (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal(); }} onKeyDown={(event) => { if (event.key === "Escape") closeModal(); else containDialogFocus(event); }}>
          <form className="modal-card" role="dialog" aria-modal="true" aria-labelledby="provider-modal-title" aria-describedby="provider-modal-description" onSubmit={(event) => { event.preventDefault(); void addProvider(); }}>
            <div className="modal-head"><div><h2 id="provider-modal-title">{dictionary.providers.form.title}</h2><p id="provider-modal-description">{dictionary.providers.form.credentialHint}</p></div><button type="button" className="icon-button" onClick={closeModal} aria-label={dictionary.common.actions.close}><X size={16} aria-hidden="true" /></button></div>
            <div className="modal-body">
              <div className="form-grid">
                <div className="form-group"><label className="field-label" htmlFor="provider-type">{dictionary.providers.form.providerType}</label><select id="provider-type" className="select-field" autoFocus value={providerForm.provider} onChange={(event) => setProviderForm((current) => ({ ...current, provider: event.target.value }))}><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="google">Google</option><option value="openrouter">OpenRouter</option><option value="custom">Custom</option></select></div>
                <div className="form-group"><label className="field-label" htmlFor="provider-name">{dictionary.providers.form.displayName}</label><input id="provider-name" className="text-field" value={providerForm.label} onChange={(event) => setProviderForm((current) => ({ ...current, label: event.target.value }))} /></div>
              </div>
              <div className="form-group"><label className="field-label" htmlFor="provider-endpoint">{dictionary.providers.form.endpoint}</label><input id="provider-endpoint" className="text-field" type="url" value={providerForm.baseUrl} onChange={(event) => setProviderForm((current) => ({ ...current, baseUrl: event.target.value }))} /></div>
              <div className="form-group"><label className="field-label" htmlFor="provider-credential">{dictionary.providers.form.credential}<small id="provider-credential-hint">{dictionary.providers.form.credentialHint}</small></label><input id="provider-credential" className="text-field mono" type="password" required aria-describedby="provider-credential-hint" value={providerForm.apiKey} onChange={(event) => setProviderForm((current) => ({ ...current, apiKey: event.target.value }))} placeholder="sk-••••••••••••" /></div>
              <div className="form-group"><label className="field-label" htmlFor="provider-model">{dictionary.providers.models.modelId}</label><input id="provider-model" className="text-field mono" value={providerForm.defaultModel} onChange={(event) => setProviderForm((current) => ({ ...current, defaultModel: event.target.value }))} /></div>
              <label style={{ display: "flex", alignItems: "center", gap: 9, marginTop: 17, fontSize: ".72rem" }}><input type="checkbox" checked={providerForm.isDefault} onChange={(event) => setProviderForm((current) => ({ ...current, isDefault: event.target.checked }))} />{dictionary.providers.routing.defaultPolicy}</label>
              {message?.tone === "error" ? <div className="form-error" role="alert">{message.text}</div> : null}
            </div>
            <div className="modal-actions"><button type="button" className="button button-ghost" onClick={closeModal}>{dictionary.common.actions.cancel}</button><button type="submit" className="button button-acid" disabled={busy || !providerForm.apiKey} aria-busy={busy}>{busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Zap size={15} aria-hidden="true" />}{dictionary.providers.form.save}</button></div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function GenericSettings({ title, body, rows }: { title: string; body: string; rows: string[][] }) {
  return <section className="settings-section"><div className="settings-section-head"><div><h2>{title}</h2><p>{body}</p></div></div><div className="settings-section-body">{rows.map(([label, value]) => <div className="summary-row" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div></section>;
}
