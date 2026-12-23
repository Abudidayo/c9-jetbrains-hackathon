/**
 * The hosted site's two notices. "Temporary" is said where a visitor makes changes. The Riot Games notice is a
 * condition of the "Legal Jibber Jabber" policy, which asks for it to be shown conspicuously, so every page shows it.
 */
export function SiteNotices() {
  return (
    <div className="site-notices" role="note" aria-label="Demo notices">
      <p className="site-notices-temporary">Changes you make here are temporary.</p>
      <p>
        Team Scouter was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot
        Games does not endorse or sponsor this project.
      </p>
    </div>
  );
}
