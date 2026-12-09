const rows = [
  { size: 3, delay: 7, words: ["Scout", "Review", "Prepare", "Adapt"], styles: ["f", "o", "f", "o"] },
  { size: 2, delay: 41, words: ["Review", "Adapt"], styles: ["o", "f"] },
  { size: 1, delay: 19, words: ["Prepare", "Scout"], styles: ["f", "o x"] },
  { size: 2, delay: 53, words: ["Adapt", "Scout"], styles: ["o", "f"] },
  { size: 1, delay: 29, words: ["Scout", "Prepare", "Review"], styles: ["o", "f", "o x"] },
  { size: 2, delay: 12, words: ["Prepare", "Review"], styles: ["o", "f"] },
  { size: 3, delay: 47, words: ["Adapt", "Scout", "Review", "Prepare"], styles: ["f", "o", "f", "o"] },
  { size: 1, delay: 41, words: ["Review", "Adapt"], styles: ["f", "o"] },
];

function Rows() {
  return rows.map(({ size, words, styles, delay }, index) => (
    <div className={`row s${size}`} key={index}>
      <div className={`tr ${index % 2 ? "R" : "L"}`} style={{ animationDelay: `-${delay}s` }}>
        {[0, 1, 2, 3].map((copy) => (
          <span className="u" key={copy}>
            {words.map((word, i) => <span className={styles[i]} key={word}>{word}</span>)}
          </span>
        ))}
      </div>
    </div>
  ));
}

export function KineticType() {
  return (
    <div className="kinetic" aria-hidden="true">
      <div className="rows">
        <Rows />
        <div className="wipe"><div className="cnt"><Rows /></div></div>
      </div>
      <div className="shade" />
    </div>
  );
}
