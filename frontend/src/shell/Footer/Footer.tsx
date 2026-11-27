import styles from "./Footer.module.css";

export const LEGAL_NOTICE =
  'Motif Scout was created under Riot Games\' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.';

export function Footer() {
  return (
    <footer className={styles.footer}>
      <p className={styles.text}>{LEGAL_NOTICE}</p>
    </footer>
  );
}
