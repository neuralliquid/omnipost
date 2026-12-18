import type { Metadata } from 'next';
import Link from 'next/link';
import { SUPPORT_EMAIL } from '@/lib/config/support';
import styles from '@/styles/Privacy.module.css';

export const metadata: Metadata = {
  title: 'Terms of Service | OmniPost',
  description: 'The terms that apply when you use OmniPost.',
  alternates: { canonical: '/terms' },
};

const EFFECTIVE_DATE = '18 December 2026';

/*
 * DRAFT: written as a reasonable starting point, not reviewed by a lawyer. Before OmniPost leaves
 * private preview, have counsel confirm the operating entity, governing law and liability terms.
 */
export default function TermsPage() {
  return (
    <article className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <p className={styles.eyebrow}>Legal</p>
          <h1>Terms of Service</h1>
          <p className={styles.updated}>Effective {EFFECTIVE_DATE}</p>
          <p className={styles.intro}>
            These terms apply when you use the OmniPost website and publishing service. By creating
            an account or using the service you agree to them. If you do not agree, please do not
            use OmniPost.
          </p>
        </header>

        <section>
          <h2>Private preview</h2>
          <p>
            OmniPost is currently in private preview. Features may change, be limited or be removed,
            and the service may be unavailable from time to time. We do not promise that any
            platform integration will remain available, because that depends on each platform&apos;s
            own rules and approvals.
          </p>
        </section>

        <section>
          <h2>Your account</h2>
          <ul>
            <li>You must provide accurate information and keep your sign-in details secure.</li>
            <li>You are responsible for activity under your account.</li>
            <li>
              Tell us promptly if you think your account has been accessed without permission.
            </li>
            <li>
              You must be old enough to form a binding agreement where you live, and at least 13.
            </li>
          </ul>
        </section>

        <section>
          <h2>Your content</h2>
          <p>
            You keep ownership of the content you create, upload or publish through OmniPost. You
            give us a limited licence to store, process, adapt and transmit that content only as
            needed to run the service for you, including sending it to the platforms you choose.
          </p>
          <p>
            You are responsible for your content and for having the rights to publish it. Content
            adapted with AI assistance is a draft: you must review it before it is published, and
            you remain responsible for what you approve.
          </p>
        </section>

        <section>
          <h2>Connected platforms</h2>
          <p>
            When you connect a social platform you authorise OmniPost to act on your behalf within
            the permissions you grant. You must follow each platform&apos;s own terms and policies.
            Platforms may rate-limit, reject or remove posts, and we are not responsible for their
            decisions. You can disconnect a platform at any time from your settings.
          </p>
        </section>

        <section>
          <h2>Acceptable use</h2>
          <p>You agree not to use OmniPost to:</p>
          <ul>
            <li>break the law or infringe anyone else&apos;s rights;</li>
            <li>
              send spam, deceptive or misleading content, or coordinated inauthentic activity;
            </li>
            <li>publish content that is harmful, harassing or hateful;</li>
            <li>
              attempt to disrupt, probe or gain unauthorised access to the service or other
              accounts;
            </li>
            <li>circumvent platform limits or our usage controls.</li>
          </ul>
          <p>
            We may suspend or remove access, or content, that breaks these terms or puts the service
            or other users at risk.
          </p>
        </section>

        <section>
          <h2>Availability and changes</h2>
          <p>
            We aim to keep OmniPost running but do not guarantee uninterrupted or error-free
            operation. We may update, suspend or discontinue features. If we make a material change
            to these terms we will post the new version here and update the effective date;
            continuing to use the service afterwards means you accept the change.
          </p>
        </section>

        <section>
          <h2>Fees</h2>
          <p>
            Paid plans, where offered, are described on our{' '}
            <Link href="/pricing">pricing page</Link>. During the private preview, the plan you are
            given may change before general availability, and we will tell you before any charge
            applies.
          </p>
        </section>

        <section>
          <h2>Disclaimers and liability</h2>
          <p>
            The service is provided &quot;as is&quot; and &quot;as available&quot;. To the extent
            the law allows, we exclude warranties of any kind, and we are not liable for indirect or
            consequential loss, lost profits, or loss caused by a platform&apos;s actions. Our total
            liability for any claim relating to the service is limited to the amount you paid us in
            the 12 months before the claim, or R1,000 if you paid nothing. Nothing in these terms
            limits liability that cannot be limited by law, including your rights as a consumer.
          </p>
        </section>

        <section>
          <h2>Ending your account</h2>
          <p>
            You can stop using OmniPost at any time and ask us to delete your account. We may end or
            suspend your access if you break these terms. Sections that by their nature should
            continue (such as liability and governing law) will continue after your account ends.
          </p>
        </section>

        <section>
          <h2>Privacy</h2>
          <p>
            How we handle personal information is described in our{' '}
            <Link href="/privacy">Privacy Policy</Link>.
          </p>
        </section>

        <section>
          <h2>Governing law</h2>
          <p>
            These terms are governed by the laws of the Republic of South Africa, and its courts
            have jurisdiction over disputes, without limiting any mandatory consumer protections
            that apply where you live.
          </p>
        </section>

        <section>
          <h2>Contact</h2>
          <p>
            Questions about these terms:{' '}
            {SUPPORT_EMAIL ? (
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
            ) : (
              <Link href="/contact">see our contact page</Link>
            )}
            .
          </p>
        </section>
      </div>
    </article>
  );
}
