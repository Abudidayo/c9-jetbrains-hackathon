import "./share.css";

/** The round mark of the person who shared a game, with their name beside it on hover. */
export function OwnerBubble({ name }: { name: string }) {
  const shown = name.trim() || "Someone";
  return (
    <span className="share-owner">
      <span className="share-owner-bubble" aria-hidden="true">{shown[0].toUpperCase()}</span>
      <span className="share-owner-name" aria-hidden="true">{shown}</span>
      <span className="sr-only">{`, shared by ${shown}`}</span>
    </span>
  );
}
