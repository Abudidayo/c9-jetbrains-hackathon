/* global window, document */
// Only render the fixed set of text elements. Never fetch a game, run markup, or save the notes.
function renderNotes() {
  const page = document.querySelector("article");
  const hash = window.location.hash;
  try {
    if (!hash.startsWith("#v1.") || hash.length > 32000) throw new Error();
    const lines = JSON.parse(decodeURIComponent(hash.slice(4)));
    // The link's length is its only limit: an evaluation can hold more than 500 notes for a moment, while two edits
    // are put together, and its link must still open.
    if (!Array.isArray(lines) || !lines.length) throw new Error();
    const elements = lines.map((line, index) => {
      if (!Array.isArray(line) || line.length !== 2 || typeof line[1] !== "string"
        || !(index === 0 ? line[0] === "h1" : ["h2", "p"].includes(line[0]))) throw new Error();
      const el = document.createElement(line[0]);
      el.textContent = line[1];
      return el;
    });
    page.replaceChildren(...elements);
  } catch {
    const error = document.createElement("p");
    error.className = "error";
    error.textContent = "Open the complete link from your coach to read their notes.";
    page.replaceChildren(error);
  }
}
renderNotes();
window.addEventListener("hashchange", renderNotes);
