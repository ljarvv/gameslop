const CONTACT_EMAIL = 'admin@gameslop.io'
const EFFECTIVE_DATE = 'June 12, 2026'

export function PrivacyPolicy() {
  return (
    <article className="legal">
      <h1>Privacy Policy</h1>
      <p className="legal__date">Effective {EFFECTIVE_DATE}</p>

      <p>
        GAMESLOP (<a href="https://gameslop.io">gameslop.io</a>) is a platform where people post
        small vibecoded browser games and others play and vote on them. This policy explains what
        information we collect and what we do with it. The short version: we collect the minimum
        needed to run the site, we don't run ads, and we never sell your data.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Browsing and playing (no account):</strong> you can browse and play games without
          an account. We record anonymous play sessions (which game was played and for how long) to
          compute game and creator statistics. These are not linked to you.
        </li>
        <li>
          <strong>Account information:</strong> if you sign up, we store your email address and —
          when you sign in with Discord or Google — the basic profile your provider shares with us
          (name, username, avatar image). We never see your passwords for those services.
        </li>
        <li>
          <strong>Things you post:</strong> your profile (handle, display name, bio), the games you
          submit, and your votes, reactions, and comments are stored and shown publicly — that's
          the point of the site.
        </li>
      </ul>

      <h2>What we use it for</h2>
      <ul>
        <li>Operating the site: accounts, profiles, game pages, rankings, and statistics.</li>
        <li>Login emails (magic links) when you request them.</li>
        <li>Moderation: keeping spam and abuse off the platform.</li>
      </ul>
      <p>
        We do not sell or rent your personal information, and we do not use it for advertising.
      </p>

      <h2>Cookies and local storage</h2>
      <p>
        We use browser local storage to keep you signed in. We don't use advertising or
        cross-site tracking cookies.
      </p>

      <h2>Who else touches the data</h2>
      <ul>
        <li>
          <strong>Supabase</strong> — our database, authentication, and file storage provider.
        </li>
        <li>
          <strong>Netlify</strong> — hosts the website.
        </li>
        <li>
          <strong>Discord / Google</strong> — only if you choose to sign in with them; they share
          your basic profile with us, governed by their own privacy policies.
        </li>
      </ul>

      <h2>Retention and deletion</h2>
      <p>
        Your data is kept while your account exists. To delete your account and associated personal
        data, email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> from the address linked
        to your account. Public content you posted (games, comments) may be removed or anonymized.
      </p>

      <h2>Your rights</h2>
      <p>
        You can request a copy of your data, correct it (most of it is editable on your profile),
        or delete it. Email us and we'll sort it out.
      </p>

      <h2>Children</h2>
      <p>
        GAMESLOP is a general-audience service and is not directed at children under 13, and we
        don't knowingly collect personal information from anyone under 13. If we become aware that an
        account belongs to a child under 13, we'll remove it and delete the associated data.
      </p>

      <h2>Changes</h2>
      <p>
        If this policy changes materially, we'll note it on this page with a new effective date.
      </p>

      <h2>Contact</h2>
      <p>
        Questions: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>
    </article>
  )
}

export function TermsOfService() {
  return (
    <article className="legal">
      <h1>Terms of Service</h1>
      <p className="legal__date">Effective {EFFECTIVE_DATE}</p>

      <p>
        Welcome to GAMESLOP. By using <a href="https://gameslop.io">gameslop.io</a> you agree to
        these terms. They're short — please actually read them.
      </p>

      <h2>What GAMESLOP is</h2>
      <p>
        GAMESLOP is a platform for sharing, playing, and ranking small vibecoded browser games,
        built with AI tools elsewhere. GAMESLOP does not generate games and is not responsible for
        what third-party AI tools produce. Games are user submissions.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>
          <strong>You must be at least 13</strong> to use GAMESLOP — or the minimum age of digital
          consent in your country, if that's higher. GAMESLOP is a general-audience service, not a
          children's app.
        </li>
        <li>You're responsible for activity on your account.</li>
        <li>One person per account; don't impersonate others or squat handles in bad faith.</li>
        <li>We may suspend accounts that break these terms.</li>
      </ul>

      <h2>Your content</h2>
      <ul>
        <li>
          You keep ownership of games and other content you post. By posting, you grant GAMESLOP a
          non-exclusive license to host, display, and distribute it on the platform so the site can
          function.
        </li>
        <li>
          Only post games you have the right to share. You're responsible for making sure your
          submission doesn't infringe anyone's rights.
        </li>
        <li>
          No malware, phishing, or code that abuses players' browsers; no illegal content; no hate
          or harassment; nothing sexualizing minors. We remove content and ban accounts at our
          discretion.
        </li>
      </ul>

      <h2>Playing games</h2>
      <p>
        Games are user-submitted and run in your browser. We apply technical sandboxing and
        moderation, but we can't guarantee every game is flawless or appropriate. Play at your own
        discretion; vote accordingly — that's the whole idea.
      </p>

      <h2>The service</h2>
      <ul>
        <li>
          GAMESLOP is provided "as is", without warranties. We may change, pause, or discontinue
          features at any time.
        </li>
        <li>
          To the maximum extent permitted by law, GAMESLOP's liability for any claim related to the
          service is limited to the amount you paid us to use it (currently: nothing).
        </li>
      </ul>

      <h2>Changes to these terms</h2>
      <p>
        We may update these terms; material changes will be noted on this page with a new effective
        date. Continuing to use the site after changes means you accept them.
      </p>

      <h2>Contact</h2>
      <p>
        Questions: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>
    </article>
  )
}
