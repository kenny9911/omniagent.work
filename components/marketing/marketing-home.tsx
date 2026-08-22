import {
  ArrowDownRight,
  ArrowRight,
  BadgeCheck,
  Braces,
  Check,
  CircleDollarSign,
  ClipboardCheck,
  Code2,
  GitBranch,
  Headphones,
  KeyRound,
  MessagesSquare,
  Radar,
  RotateCcw,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
  Zap,
} from "lucide-react";
import Link from "next/link";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { localeAccessibilityLabels, type Locale } from "@/lib/i18n/config";
import { stripLocalizedExamplePrefix } from "@/lib/i18n/text";
import { CODEX_RUNTIME_VERSION } from "@/lib/codex/runtime-version";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { Logo } from "@/components/ui/logo";
import { HeroComposer } from "@/components/marketing/hero-composer";

export function MarketingHome({ locale, dictionary }: { locale: Locale; dictionary: Dictionary }) {
  const nav = dictionary.marketing.nav;
  const marketing = dictionary.marketing;
  const transform = [
    [marketing.transformation.idea, "01"],
    [marketing.transformation.brief, "02"],
    [marketing.transformation.plan, "03"],
    [marketing.transformation.sandbox, "04"],
    [marketing.transformation.approval, "05"],
  ];
  const useCases = [
    [Users, marketing.useCases.salesTitle, marketing.useCases.salesBody, dictionary.builder.brief.triggerInputs, dictionary.builder.shared.sources, dictionary.common.actions.approve],
    [Headphones, marketing.useCases.supportTitle, marketing.useCases.supportBody, dictionary.builder.brief.triggerInputs, dictionary.builder.shared.sources, dictionary.builder.brief.outputs],
    [Workflow, marketing.useCases.operationsTitle, marketing.useCases.operationsBody, "SOP", dictionary.builder.stageLabels.build, dictionary.builder.brief.exceptions],
    [Code2, marketing.useCases.engineeringTitle, marketing.useCases.engineeringBody, dictionary.builder.brief.requirements, dictionary.builder.stageLabels.build, dictionary.project.versions.changes],
  ] as const;
  const controls = [
    [KeyRound, marketing.governance.permissionsTitle, marketing.governance.permissionsBody],
    [BadgeCheck, marketing.governance.approvalsTitle, marketing.governance.approvalsBody],
    [ScrollText, marketing.governance.auditTitle, marketing.governance.auditBody],
    [RotateCcw, marketing.governance.rollbackTitle, marketing.governance.rollbackBody],
  ] as const;
  const faqs = [
    [marketing.faq.skillQuestion, marketing.faq.skillAnswer],
    [marketing.faq.safetyQuestion, marketing.faq.safetyAnswer],
    [marketing.faq.modelsQuestion, marketing.faq.modelsAnswer],
    [marketing.faq.dataQuestion, marketing.faq.dataAnswer],
    [marketing.faq.failureQuestion, marketing.faq.failureAnswer],
    [marketing.faq.languagesQuestion, marketing.faq.languagesAnswer],
  ];

  return (
    <main className="marketing-page">
      <a className="skip-link" href="#main-content">{localeAccessibilityLabels[locale].skipToContent}</a>
      <nav className="marketing-nav" aria-label={localeAccessibilityLabels[locale].mainNavigation}>
        <Logo locale={locale} />
        <div className="marketing-nav-links">
          <a href="#product">{nav.product}</a>
          <a href="#solutions">{nav.solutions}</a>
          <a href="#control">{nav.security}</a>
          <a href="#foundation">{nav.developers}</a>
        </div>
        <div className="marketing-nav-actions">
          <LanguageSwitcher locale={locale} />
          <Link className="nav-sign-in" href={`/${locale}/auth`}>{nav.signIn}</Link>
          <Link className="button button-dark button-small" href={`/${locale}/app/build`}>
            {marketing.hero.primaryCta}<ArrowDownRight size={15} />
          </Link>
        </div>
      </nav>

      <section className="marketing-hero" id="main-content" tabIndex={-1}>
        <div className="hero-copy">
          <p className="eyebrow hero-kicker">{marketing.hero.eyebrow}</p>
          <h1>{heroTitle(marketing.hero.title)}</h1>
          <p className="hero-subtitle">{marketing.hero.body}</p>
          <HeroComposer locale={locale} dictionary={dictionary} />
        </div>
        <div className="hero-visual" role="img" aria-label={marketing.transformation.title}>
          <div className="foundry-board">
            <div className="board-topline"><span>OMNI / LEAD-OPS / v0.3</span><span>● {dictionary.common.status.readyForReview}</span></div>
            <div className="board-canvas">
              <svg className="board-paths" viewBox="0 0 520 560" preserveAspectRatio="none" aria-hidden="true">
                <path d="M160 90 C320 80 300 210 390 215" />
                <path d="M390 225 C350 320 210 285 160 355" />
                <path d="M170 360 C330 375 300 475 415 475" />
              </svg>
              <div className="board-node node-intent"><small>{marketing.transformation.idea}</small><strong>{marketing.useCases.salesTitle}</strong><p>{marketing.problem.pointOne}</p></div>
              <div className="board-node node-research"><small>ATLAS · 02</small><strong>{marketing.models.routing}</strong><p>{marketing.useCases.salesBody}</p></div>
              <div className="board-node node-score"><small>RUNE · 03</small><strong>{marketing.transformation.plan}</strong><p>{marketing.governance.auditBody}</p></div>
              <div className="board-node node-approval"><small>{marketing.governance.approvalsTitle}</small><strong>{marketing.transformation.approval}</strong><p>{marketing.governance.approvalsBody}</p></div>
            </div>
          </div>
          <div className="approval-float">
            <div className="approval-float-header"><span>{dictionary.common.status.waitingApproval}</span><ShieldCheck size={16} /></div>
            <h3>{marketing.useCases.salesTitle}</h3>
            <p>{marketing.hero.support}</p>
            <div className="approval-mini-actions"><span>{dictionary.common.actions.reject}</span><span>{dictionary.common.actions.approve}</span></div>
          </div>
        </div>
      </section>

      <section className="proof-rail" aria-label={marketing.governance.eyebrow}>
        <div className="proof-rail-inner">
          <div className="proof-item"><ShieldCheck size={23} /><div><strong>{marketing.trust.sandbox}</strong><span>{marketing.transformation.sandbox}</span></div></div>
          <div className="proof-item"><ClipboardCheck size={23} /><div><strong>{marketing.trust.approvals}</strong><span>{marketing.transformation.approval}</span></div></div>
          <div className="proof-item"><Braces size={23} /><div><strong>{marketing.trust.openHarness}</strong><span>Apache-2.0</span></div></div>
          <div className="proof-item"><CircleDollarSign size={23} /><div><strong>{marketing.models.visibility}</strong><span>{marketing.models.routing}</span></div></div>
        </div>
      </section>

      <section className="marketing-section" id="product">
        <div className="section-heading">
          <div><p className="eyebrow">{marketing.transformation.title}</p></div>
          <div><h2>{marketing.howItWorks.title}</h2><p>{marketing.howItWorks.body}</p></div>
        </div>
        <div className="transformation-track">
          {transform.map(([label, number], index) => (
            <div className={`transform-step ${index === 4 ? "is-highlighted" : ""}`} key={label}>
              <small>{number} / 05</small><h3>{label}</h3><p>{index === 4 ? marketing.hero.support : marketing.howItWorks.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="problem-panel">
        <div className="problem-panel-inner">
          <div className="problem-copy">
            <p className="eyebrow">{marketing.problem.eyebrow}</p>
            <h2>{problemTitle(marketing.problem.title)}</h2>
            <p>{marketing.problem.body}</p>
          </div>
          <div className="assumption-stack">
            <div className="assumption-card"><small>01 · {dictionary.builder.brief.outcome}</small><h3>{marketing.problem.pointOne}</h3><p>{marketing.hero.composerPlaceholder}</p></div>
            <div className="assumption-card"><small>02 · {dictionary.builder.brief.title}</small><h3>{marketing.problem.pointTwo}</h3><p>{marketing.howItWorks.stepOneBody}</p></div>
            <div className="assumption-card"><small>03 · {marketing.governance.eyebrow}</small><h3>{marketing.problem.pointThree}</h3><p>{marketing.governance.approvalsBody}</p></div>
          </div>
        </div>
      </section>

      <section className="marketing-section" id="faq">
        <div className="section-heading">
          <div><p className="eyebrow">{dictionary.builder.clarify.eyebrow}</p></div>
          <div><h2>{dictionary.builder.clarify.title}</h2><p>{dictionary.builder.clarify.body}</p></div>
        </div>
        <div className="workflow-demo">
          <div className="demo-questions">
            <div className="demo-questions-header"><span>{dictionary.builder.clarify.eyebrow} / 03</span><span>2 {dictionary.builder.shared.decisions}</span></div>
            <div className="question-card"><small>{dictionary.builder.clarify.known}</small><p>{marketing.useCases.salesTitle}</p></div>
            <div className="question-card is-active"><small>{dictionary.builder.clarify.open}</small><p>{dictionary.builder.clarify.readyBody}</p></div>
            <div className="question-card"><small>{dictionary.builder.clarify.assumed}</small><p>{marketing.governance.approvalsTitle}: {marketing.governance.approvalsBody}</p></div>
          </div>
          <div className="brief-preview">
            <div className="brief-preview-top"><strong>{dictionary.builder.brief.title}</strong><span className="status-pill status-success"><span />{dictionary.common.status.readyForReview}</span></div>
            <h3>{marketing.useCases.salesTitle}</h3>
            <p className="brief-user-story">{stripLocalizedExamplePrefix(marketing.hero.composerPlaceholder)}</p>
            <div className="brief-grid">
              <div className="brief-block"><small>{dictionary.builder.brief.outcome}</small><p>{marketing.useCases.salesBody}</p></div>
              <div className="brief-block"><small>{dictionary.builder.brief.successMetrics}</small><p>{marketing.models.visibility}</p></div>
              <div className="brief-block"><small>{dictionary.builder.brief.integrations}</small><p>HubSpot · {dictionary.common.actions.search} · {dictionary.auth.shared.email}</p></div>
              <div className="brief-block"><small>{dictionary.builder.brief.nonGoals}</small><p>{marketing.hero.support}</p></div>
              <div className="brief-block is-wide"><small>{dictionary.builder.brief.autonomy}</small><p>{marketing.governance.approvalsBody}</p></div>
            </div>
          </div>
        </div>
      </section>

      <section className="marketing-section">
        <div className="section-heading">
          <div><p className="eyebrow">{marketing.howItWorks.eyebrow}</p></div>
          <div><h2>{marketing.howItWorks.title}</h2><p>{marketing.howItWorks.body}</p></div>
        </div>
        <div className="how-grid">
          <div className="how-card"><span className="how-number">01 / {marketing.howItWorks.stepOneTitle}</span><MessagesSquare className="how-glyph" strokeWidth={1} /><h3>{marketing.howItWorks.stepOneTitle}</h3><p>{marketing.howItWorks.stepOneBody}</p></div>
          <div className="how-card"><span className="how-number">02 / {marketing.howItWorks.stepTwoTitle}</span><GitBranch className="how-glyph" strokeWidth={1} /><h3>{marketing.howItWorks.stepTwoTitle}</h3><p>{marketing.howItWorks.stepTwoBody}</p></div>
          <div className="how-card"><span className="how-number">03 / {marketing.howItWorks.stepThreeTitle}</span><Radar className="how-glyph" strokeWidth={1} /><h3>{marketing.howItWorks.stepThreeTitle}</h3><p>{marketing.howItWorks.stepThreeBody}</p></div>
        </div>
      </section>

      <section className="marketing-section" id="solutions">
        <div className="section-heading">
          <div><p className="eyebrow">{marketing.useCases.eyebrow}</p></div>
          <div><h2>{marketing.useCases.title}</h2><p>{marketing.useCases.body}</p></div>
        </div>
        <div className="use-case-grid">
          {useCases.map(([Icon, title, body, input, work, result]) => (
            <article className="use-case" key={title}>
              <span className="use-case-icon"><Icon size={21} strokeWidth={1.6} /></span>
              <h3>{title}</h3><p>{body}</p>
              <div className="use-case-flow"><span>{input}</span><ArrowRight size={12} /><span>{work}</span><ArrowRight size={12} /><span>{result}</span></div>
            </article>
          ))}
        </div>
      </section>

      <section className="control-section" id="control">
        <div className="control-inner">
          <div className="control-copy"><p className="eyebrow">{marketing.governance.eyebrow}</p><h2>{marketing.governance.title}</h2><p>{marketing.governance.body}</p></div>
          <div className="control-ledger">
            {controls.map(([Icon, title, body]) => <div className="control-row" key={title}><span className="control-row-icon"><Icon size={19} /></span><div><h3>{title}</h3><p>{body}</p></div></div>)}
          </div>
        </div>
      </section>

      <section className="marketing-section" id="foundation">
        <div className="section-heading">
          <div><p className="eyebrow">{marketing.openFoundation.eyebrow}</p></div>
          <div><h2>{marketing.openFoundation.title}</h2><p>{marketing.openFoundation.body}</p></div>
        </div>
        <div className="foundation-diagram">
          <div className="foundation-column"><h3>OmniAgent.Work</h3><ul><li><Check size={15} />{marketing.openFoundation.application}</li><li><Check size={15} />{marketing.governance.permissionsBody}</li><li><Check size={15} />{marketing.models.body}</li></ul></div>
          <div className="foundation-bridge"><span>API</span></div>
          <div className="foundation-column"><h3>Codex</h3><ul><li><Check size={15} />{marketing.openFoundation.harness}</li><li><Check size={15} />stdio / JSONL app-server</li><li><Check size={15} />{dictionary.common.labels.version} {CODEX_RUNTIME_VERSION}</li></ul></div>
        </div>
      </section>

      <section className="enterprise-band">
        <div className="enterprise-inner">
          <div className="enterprise-copy"><p className="eyebrow">{marketing.enterprise.eyebrow}</p><h2>{marketing.enterprise.title}</h2><p>{marketing.enterprise.body}</p><div className="page-actions"><Link href={`/${locale}/app/build`} className="button button-acid">{marketing.enterprise.smallCta}<Zap size={16} /></Link><a href="mailto:hello@omniagent.work" className="button button-ghost" style={{ color: "white", borderColor: "rgba(255,255,255,.4)" }}>{marketing.enterprise.enterpriseCta}</a></div></div>
          <div className="enterprise-list">
            <div><strong>{marketing.governance.permissionsTitle}</strong><span>{dictionary.common.labels.permissions}</span></div>
            <div><strong>{marketing.governance.auditTitle}</strong><span>{dictionary.shell.nav.audit}</span></div>
            <div><strong>{marketing.models.title}</strong><span>{marketing.models.routing}</span></div>
            <div><strong>{marketing.governance.rollbackTitle}</strong><span>{dictionary.project.versions.title}</span></div>
            <div><strong>{marketing.trust.sandbox}</strong><span>{marketing.transformation.sandbox}</span></div>
          </div>
        </div>
      </section>

      <section className="marketing-section">
        <div className="section-heading"><div><p className="eyebrow">{marketing.governance.eyebrow}</p></div><div><h2>{marketing.faq.title}</h2></div></div>
        <div className="faq-list">{faqs.map(([question, answer], index) => <details className="faq-item" key={question} open={index === 0}><summary>{question}</summary><p>{answer}</p></details>)}</div>
      </section>

      <section className="final-cta">
        <div className="final-cta-inner"><h2>{marketing.finalCta.title}</h2><p>{marketing.finalCta.body}</p><Link href={`/${locale}/app/build`} className="button button-dark">{marketing.finalCta.primary}<Sparkles size={16} /></Link></div>
      </section>

      <footer className="marketing-footer">
        <div className="footer-inner">
          <div className="footer-brand"><Logo locale={locale} /><p>{marketing.footer.tagline}</p></div>
          <div className="footer-column"><h3>{marketing.footer.product}</h3><a href="#product">{nav.discover}</a><a href="#product">{nav.build}</a><a href="#control">{nav.operate}</a></div>
          <div className="footer-column"><h3>{marketing.footer.solutions}</h3><a href="#solutions">{nav.smallBusiness}</a><a href="#solutions">{nav.enterprise}</a><a href="#solutions">{nav.integrations}</a></div>
          <div className="footer-column"><h3>{marketing.footer.resources}</h3><a href="https://developers.openai.com/blog/codex-as-a-platform">{marketing.openFoundation.sourceCta}</a><a href="https://github.com/openai/codex">{marketing.trust.openHarness}</a><a href="#faq">{nav.docs}</a></div>
        </div>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} {marketing.footer.copyright}</span><span>{marketing.footer.privacy} · {marketing.footer.terms} · {marketing.footer.status}</span></div>
      </footer>
    </main>
  );
}

function heroTitle(title: string) {
  const parts = title.split(/(?<=\.)\s+/);
  if (parts.length < 2) return title;
  return <>{parts[0]}<br />{parts[1]} {parts.length > 2 ? <em>{parts.slice(2).join(" ")}</em> : null}</>;
}

function problemTitle(title: string) {
  const split = title.split(". ");
  if (split.length < 2) return title;
  return <>{split[0]}. <span>{split.slice(1).join(". ")}</span></>;
}
