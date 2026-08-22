"use client";

import { Check, Copy, LoaderCircle, Plus, ShieldCheck, UserPlus, Users, X } from "lucide-react";
import { useRef, useState } from "react";
import { containDialogFocus } from "@/lib/accessibility";
import type { OrgRole } from "@/lib/domain";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";

interface MemberView {
  id: string;
  email: string;
  name: string;
  locale: string;
  avatarUrl: string | null;
  role: OrgRole;
  status: string;
  joinedAt: string;
}

interface InvitationView {
  id: string;
  email: string;
  role: OrgRole;
  expiresAt: string;
  createdAt: string;
}

export function TeamPanel({
  dictionary,
  locale,
  initialMembers,
  initialInvitations,
  canManage,
}: {
  dictionary: Dictionary;
  locale: Locale;
  initialMembers: MemberView[];
  initialInvitations: InvitationView[];
  canManage: boolean;
}) {
  const [members, setMembers] = useState(initialMembers);
  const [invitations, setInvitations] = useState(initialInvitations);
  const [modal, setModal] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<OrgRole, "owner">>("viewer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invitationUrl, setInvitationUrl] = useState("");
  const openButtonRef = useRef<HTMLButtonElement>(null);

  function openModal() {
    setEmail("");
    setError("");
    setInvitationUrl("");
    setModal(true);
  }

  function closeModal() {
    setModal(false);
    setError("");
    setInvitationUrl("");
    window.requestAnimationFrame(() => openButtonRef.current?.focus());
  }

  async function invite() {
    setBusy(true);
    setError("");
    setInvitationUrl("");
    try {
      const response = await fetch("/api/team/members", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, role, locale }),
      });
      const body = await response.json() as {
        result?: { kind: string; member?: MemberView; invitation?: InvitationView; invitationUrl?: string };
        error?: string;
      };
      if (!response.ok || !body.result) throw new Error(body.error ?? dictionary.common.errors.generic);
      if (body.result.kind === "member" && body.result.member) {
        setMembers((current) => [...current, body.result!.member!]);
        setEmail("");
        closeModal();
      }
      if (body.result.kind === "invitation" && body.result.invitation) {
        setInvitations((current) => [body.result!.invitation!, ...current]);
        setInvitationUrl(body.result.invitationUrl ?? "");
        setEmail("");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dictionary.common.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  async function updateRole(member: MemberView, nextRole: OrgRole) {
    setError("");
    try {
      const response = await fetch("/api/team/members", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: member.id, role: nextRole }),
      });
      const body = await response.json() as { member?: MemberView; error?: string };
      if (!response.ok || !body.member) throw new Error(body.error ?? dictionary.common.errors.generic);
      setMembers((current) => current.map((item) => item.id === member.id ? body.member! : item));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dictionary.common.errors.generic);
    }
  }

  return (
    <div className="app-content">
      <header className="page-head">
        <div><p className="eyebrow">{dictionary.shell.nav.admin}</p><h1>{dictionary.team.header.title}</h1><p>{dictionary.team.header.body}</p></div>
        {canManage ? <button ref={openButtonRef} type="button" className="button button-acid" onClick={openModal}><UserPlus size={16} aria-hidden="true" />{dictionary.team.header.invite}</button> : null}
      </header>

      {error && !modal ? <div className="form-error" role="alert">{error}</div> : null}

      <div className="metric-strip">
        <div className="metric-cell"><small>{dictionary.team.table.member}</small><strong>{members.length}</strong><span>{members.filter((member) => member.status === "active").length} {dictionary.team.table.active}</span></div>
        <div className="metric-cell"><small>{dictionary.team.table.pending}</small><strong>{invitations.length}</strong><span>{dictionary.team.invite.sent}</span></div>
        <div className="metric-cell"><small>{dictionary.team.access.groups}</small><strong>—</strong><span>{dictionary.settings.states.notAvailable}</span></div>
        <div className="metric-cell"><small>{dictionary.team.access.sso}</small><strong>—</strong><span>{dictionary.settings.states.notAvailable}</span></div>
      </div>

      <section className="settings-section">
        <div className="settings-section-head"><div><h2>{dictionary.team.header.title}</h2><p>{dictionary.team.header.body}</p></div></div>
        <div className="settings-section-body" style={{ padding: 0 }}><div className="data-table-wrap" style={{ border: 0, borderRadius: 0 }}>
          <table className="data-table">
            <caption className="sr-only">{dictionary.team.header.title}</caption>
            <thead><tr><th>{dictionary.team.table.member}</th><th>{dictionary.team.table.role}</th><th>{dictionary.team.table.status}</th><th>{dictionary.team.table.joined}</th><th>{dictionary.team.table.actions}</th></tr></thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id}>
                  <td><div className="member-cell"><span className="user-avatar" aria-hidden="true">{member.name.slice(0, 2).toUpperCase()}</span><div><strong>{member.name}</strong><small>{member.email}</small></div></div></td>
                  <td><select className="role-select" value={member.role} disabled={!canManage || member.role === "owner"} aria-label={`${dictionary.team.table.role}: ${member.name}`} onChange={(event) => void updateRole(member, event.target.value as OrgRole)}>{member.role === "owner" ? <option value="owner">{dictionary.team.roles.owner}</option> : null}<option value="admin">{dictionary.team.roles.admin}</option><option value="builder">{dictionary.team.roles.builder}</option><option value="viewer">{dictionary.team.roles.viewer}</option></select></td>
                  <td><span className={`status-pill ${member.status === "active" ? "status-success" : ""}`}><span />{member.status === "active" ? dictionary.team.table.active : dictionary.common.status.paused}</span></td>
                  <td className="mono"><time dateTime={member.joinedAt}>{formatDate(member.joinedAt, locale)}</time></td>
                  <td aria-label={dictionary.team.table.actions}>—</td>
                </tr>
              ))}
              {invitations.map((invite) => (
                <tr key={invite.id}>
                  <td><div className="member-cell"><span className="user-avatar" aria-hidden="true">?</span><div><strong>{invite.email}</strong><small>{dictionary.team.table.pending}</small></div></div></td>
                  <td>{dictionary.team.roles[invite.role]}</td>
                  <td><span className="status-pill status-warning"><span />{dictionary.team.table.pending}</span></td>
                  <td className="mono"><time dateTime={invite.createdAt}>{formatDate(invite.createdAt, locale)}</time></td>
                  <td aria-label={dictionary.team.table.actions}>—</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      </section>

      <section className="settings-section">
        <div className="settings-section-head"><div><h2>{dictionary.team.access.title}</h2><p>{dictionary.team.access.body}</p></div></div>
        <div className="settings-section-body"><div className="provider-grid">
          <div className="provider-card"><div className="provider-identity"><span className="provider-logo" aria-hidden="true"><ShieldCheck size={15} /></span><div><strong>{dictionary.team.access.sso}</strong><small>SAML / OIDC</small></div></div><p>{dictionary.team.access.body}</p><span className="status-pill"><span />{dictionary.settings.states.notAvailable}</span></div>
          <div className="provider-card"><div className="provider-identity"><span className="provider-logo" aria-hidden="true"><Users size={15} /></span><div><strong>{dictionary.team.access.scim}</strong><small>{dictionary.team.access.groups}</small></div></div><p>{dictionary.team.access.body}</p><span className="status-pill"><span />{dictionary.settings.states.notAvailable}</span></div>
        </div></div>
      </section>

      {modal ? (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal(); }} onKeyDown={(event) => { if (event.key === "Escape") closeModal(); else containDialogFocus(event); }}>
          <form className="modal-card" role="dialog" aria-modal="true" aria-labelledby="invite-modal-title" aria-describedby="invite-modal-description" onSubmit={(event) => { event.preventDefault(); void invite(); }}>
            <div className="modal-head"><div><h2 id="invite-modal-title">{dictionary.team.invite.title}</h2><p id="invite-modal-description">{dictionary.team.invite.body}</p></div><button type="button" className="icon-button" onClick={closeModal} aria-label={dictionary.common.actions.close}><X size={15} aria-hidden="true" /></button></div>
            <div className="modal-body">
              <div className="form-group"><label className="field-label" htmlFor="invite-email">{dictionary.team.invite.email}</label><input id="invite-email" className="text-field" type="email" autoComplete="email" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} placeholder="teammate@company.com" /></div>
              <div className="form-group"><label className="field-label" htmlFor="invite-role">{dictionary.team.invite.role}</label><select id="invite-role" className="select-field" value={role} onChange={(event) => setRole(event.target.value as Exclude<OrgRole, "owner">)}><option value="viewer">{dictionary.team.roles.viewer} — {dictionary.team.roles.viewerBody}</option><option value="builder">{dictionary.team.roles.builder} — {dictionary.team.roles.builderBody}</option><option value="admin">{dictionary.team.roles.admin} — {dictionary.team.roles.adminBody}</option></select></div>
              {error ? <div className="form-error" role="alert">{error}</div> : null}
              {invitationUrl ? <div className="form-success" role="status"><Check size={14} aria-hidden="true" />{dictionary.team.invite.sent}<button type="button" className="button button-ghost button-small" onClick={() => void navigator.clipboard.writeText(invitationUrl)}><Copy size={13} aria-hidden="true" />{dictionary.team.invite.copyLink}</button></div> : null}
            </div>
            <div className="modal-actions"><button type="button" className="button button-ghost" onClick={closeModal}>{dictionary.common.actions.cancel}</button><button type="submit" className="button button-acid" disabled={busy || !email} aria-busy={busy}>{busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}{dictionary.team.invite.send}</button></div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function formatDate(value: string, locale: Locale) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
}
