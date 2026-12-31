// Little homie's art: every picture and every animation, as on the prototype's "Little homie sprite" board. Another
// character would only need another version of this file, but little homie stays (D-062).

/** What little homie is doing (docs/research/assistant-harness.md, section 10). */
export type HomieState = "idle" | "sleeping" | "hover" | "held" | "landing" | "listening" | "thinking" | "talking"
  | "drawing" | "writing" | "walking" | "done" | "unsure";

/**
 * The other ways some states are drawn. Walking and listening face right, or "left". Drawing has the body to the right
 * of the pencil's tip, or to its "left", or "above" it on either side, so it need not cover what it draws.
 */
export type HomieSide = "left" | "above" | "above-left";

/** One picture after another, each for so many milliseconds. They cut from one to the next and never blend. */
export interface Track {
  steps: [picture: string, ms: number][];
  /** The step it goes back to after the last one. */
  loop?: number;
  /** It plays through and stays on the last picture. */
  once?: boolean;
  /** The picture shown with reduced motion. "" is no picture. */
  still: string;
}

interface Animation {
  body: Track;
  /** What shows beside the body (a bubble, dust, sound waves) and where, in pixels from the feet. */
  effect?: Track & { at: [x: number, y: number] };
}

/** The picture little homie's face shows beside a title. */
export const facePicture = "i0c";

export const animations: Record<HomieState, Animation> & Partial<Record<`${HomieState} ${HomieSide}`, Animation>> = {
  idle: {
    body: { steps: [["i0c", 650], ["i1c", 700], ["i1c", 260], ["i0c", 300], ["i2c", 560], ["i0c", 180], ["i0b", 140], ["i0c", 100], ["i0c", 650], ["i1c", 700], ["i1c", 260], ["i0c", 300], ["i2c", 560], ["i0c", 420], ["it0", 70], ["it1", 90], ["it2", 120], ["i0c", 380], ["i0c", 410], ["i0b", 140], ["i0c", 100], ["i1c", 700], ["i1c", 260], ["i0c", 300], ["i2c", 560], ["i0c", 420], ["iw0", 120], ["iw1", 150], ["iw0", 130], ["i0c", 200], ["i0c", 410], ["i0b", 140], ["i0c", 100], ["i1c", 700], ["i1c", 260], ["i0c", 300], ["i2c", 560], ["i0c", 420]], still: "i0c" },
  },
  sleeping: {
    body: { steps: [["sl0", 900], ["sl1", 1300], ["sl2", 500], ["sl0", 700]], still: "sl0" },
    effect: { steps: [["z0", 420], ["z1", 420], ["z2", 420], ["z3", 420]], still: "z1", at: [5, -15] },
  },
  hover: {
    body: { steps: [["pk0", 70], ["pk1", 80], ["pk2", 120], ["pk3", 480], ["pk4", 220], ["pk5", 260], ["pk3", 380]], loop: 3, still: "pk3" },
  },
  held: {
    body: { steps: [["hdC0", 170], ["hdC1", 170]], still: "hdC0" },
  },
  landing: {
    body: { steps: [["ld0", 90], ["ld1", 110], ["ld2", 100], ["ld3", 150], ["i0c", 200]], once: true, still: "i0c" },
    effect: { steps: [["dust0", 80], ["dust1", 100], ["dust2", 120], ["", 200]], once: true, still: "", at: [0, -1] },
  },
  listening: {
    body: { steps: [["ls0", 520], ["ls1", 110], ["ls2", 150], ["ls0", 700], ["ls1", 90], ["ls2", 120], ["ls0", 300]], still: "ls0" },
    effect: { steps: [["wave0", 200], ["wave1", 200], ["wave2", 200], ["", 200]], still: "wave2", at: [12, -14] },
  },
  "listening left": {
    body: { steps: [["ls0F", 520], ["ls1F", 110], ["ls2F", 150], ["ls0F", 700], ["ls1F", 90], ["ls2F", 120], ["ls0F", 300]], still: "ls0F" },
    effect: { steps: [["waveF0", 200], ["waveF1", 200], ["waveF2", 200], ["", 200]], still: "waveF2", at: [-12, -14] },
  },
  thinking: {
    body: { steps: [["th0", 380], ["th1", 620], ["th2", 260], ["th3", 240], ["th4", 600], ["th3", 260]], still: "th0" },
    effect: { steps: [["think0", 200], ["think1", 200], ["think2", 200], ["think3", 200]], still: "think3", at: [3, -23] },
  },
  talking: {
    body: { steps: [["tk0", 120], ["tk1", 90], ["tk2", 150], ["tk3", 110], ["tk4", 170], ["tk5", 100]], still: "tk0" },
    effect: { steps: [["talk0", 250], ["talk1", 250], ["talk2", 250]], still: "talk0", at: [3, -23] },
  },
  drawing: {
    body: { steps: [["dR0", 150], ["dR1", 110], ["dR2", 150], ["dR3", 110]], still: "dR0" },
  },
  "drawing left": {
    body: { steps: [["dL0", 150], ["dL1", 110], ["dL2", 150], ["dL3", 110]], still: "dL0" },
  },
  "drawing above-left": {
    body: { steps: [["dU0", 150], ["dU1", 110], ["dU2", 150], ["dU3", 110]], still: "dU0" },
  },
  "drawing above": {
    body: { steps: [["dUF0", 150], ["dUF1", 110], ["dUF2", 150], ["dUF3", 110]], still: "dUF0" },
  },
  writing: {
    body: { steps: [["wr0", 120], ["wr1", 90], ["wr2", 110], ["wr3", 150], ["wr4", 90], ["wr5", 170]], still: "wr0" },
  },
  walking: {
    body: { steps: [["wk0", 95], ["wk1", 75], ["wk2", 105], ["wk3", 80], ["wk4", 95], ["wk5", 75], ["wk6", 105], ["wk7", 80]], still: "wk2" },
  },
  "walking left": {
    body: { steps: [["wkF0", 95], ["wkF1", 75], ["wkF2", 105], ["wkF3", 80], ["wkF4", 95], ["wkF5", 75], ["wkF6", 105], ["wkF7", 80]], still: "wkF2" },
  },
  done: {
    body: { steps: [["hp0", 140], ["hp1", 70], ["hp2", 120], ["hp3", 150], ["hp4", 80], ["hp5", 110], ["hp6", 100], ["hp7", 260], ["i0c", 400]], once: true, still: "hp7" },
    effect: { steps: [["", 200], ["spark0", 60], ["spark1", 100], ["spark2", 160], ["spark3", 140], ["spark0", 100], ["", 100]], once: true, still: "spark2", at: [10, -24] },
  },
  unsure: {
    body: { steps: [["un0", 420], ["un1", 110], ["un2", 420], ["un1", 110]], still: "un0" },
    effect: { steps: [["q", 1000]], still: "q", at: [3, -23] },
  },
};

export const palette: Record<string, string> = {
  o: "#16121a", y: "#f6d544", g: "#c99a26", l: "#fff3a8", h: "#38363b", H: "#5f5b60", p: "#d394e6", q: "#9a6cc0", e: "#e4fbff", w: "#f4f8fa", b: "#c9d8e2", s: "#7f99ab", a: "#00aeef", d: "#006f9c",
};

/**
 * A picture is where its top left pixel sits, how wide it is and its pixels row by row: a count (none is one) and a
 * colour from the palette, "." for clear. Pixels are counted from the feet, from the pencil's tip when drawing and from
 * the top of the head when writing. An effect is counted from its place.
 */
type Picture = [left: number, top: number, width: number, pixels: string];

export const pictures: Record<string, Picture> = {
  i0c: [-15, -21, 30, ".2o24.2o.ogy2o20.2oygo.ogly2o7.2o7.2o2ygo3.o2yly7oHh7o4yo3.o5y2o6H6h2o5yo2.og3yo8H8ho3ygo3.ogyo9H9hoygo5.ogo7h2H2h8ogo7.oh2y2p2ephH2hp2epq2y2o8.o3ypw3ep2hpw3eq2ygo8.ol2yp4e4p4eqy2go7.ol3y2p2e6p2epq2y2go6.ol4y4pypqy3pq3y2go6.og9ypq8y2go7.3o16y3o7.ol2yo14yol2yo6.oy2go13ygoy2go7.3o2g4y10g3o11.2o12g2o15.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  i1c: [-14, -21, 28, ".3o20.3o.oyly2o7.2o7.2o3y2og2ylyo.5oHh5o.o4ygo.o5yo6H6ho5yo.og4yo7H7ho4ygo.og2yo8H8ho2ygo3.ogo7h2H2h8ogo5.oh2y2p2ephH2hp2epq2y2o6.o3ypw3ep2hpw3eq2ygo6.ol2yp4e4p4eqy2go6.ol2y2p2e6p2epqy2go6.ol3y4pypqy3pq2y2go6.ol8ypq7y2go6.ol17y2go6.4o14y4o6.ol2yo12yol2yo6.oy2go12yoy2go7.3og4y9g3o10.2o12g2o13.o2H2h4o2H2ho14.o4ho2.o4ho15.4o4.4o8."],
  i2c: [-15, -20, 30, ".2o24.2o.ogy2o20.2oygo.oylyo8.2o8.o3yo2.o4y2o.5oHh5o.2o4yo.og4yl2o6H6h2o5ygo.o4yo8H8ho4yo2.og2yo9H9ho2ygo3.ogoH7h2H2h7ohogo5.2oh2y2p2ephH2hp2epq2y3o6.o4ypw3ep2hpw3eq3ygo6.ol3yp4e4p4eq2y2go6.ol3y2p2e6p2epq2y2go6.ol4y4pypqy3pq3y2go6.og9ypq8y2go7.3o16y3o7.ol2yo13ygol2yo6.oy2gog4y9goy2go7.5o12g5o12.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  i0b: [-15, -21, 30, ".2o24.2o.ogy2o20.2oygo.ogly2o7.2o7.2o2ygo3.o2yly7oHh7o4yo3.o5y2o6H6h2o5yo2.og3yo8H8ho3ygo3.ogyo9H9hoygo5.ogo7h2H2h8ogo7.oh2y5phH2h4pq2y2o8.o3y6p2h5pq2ygo8.ol2yp4o4p4oqy2go7.ol3y13pq2y2go6.ol4y4pypqy3pq3y2go6.og9ypq8y2go7.3o16y3o7.ol2yo14yol2yo6.oy2go13ygoy2go7.3o2g4y10g3o11.2o12g2o15.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  it0: [-12, -23, 27, "2.o25.oyo24.o2yo19.2o2.o3yo16.2oyg2o4yo5.2o7.2o2ygo.o5y5oHh7o4yo2.o3y2o6H6h2o5yo.o2yo8H8ho3ygo.ogo9H9hoygo3.2o7h2H2h8ogo4.oh2y2p2ephH2hp2epq2y2o5.o3ypw3ep2hpw3eq2ygo5.ol2yp4e4p4eqy2go4.ol3y2p2e6p2epq2y2go3.ol4y4pypqy3pq3y2go3.og9ypq8y2go4.3o16y3o4.ol2yo14yol2yo3.oy2go13ygoy2go4.3o2g4y10g3o8.2o12g2o12.o2H2h4o2H2ho13.o4ho2.o4ho14.4o4.4o9."],
  it1: [-15, -21, 29, "27.o25.3oyo.5o8.2o7.o3yg2og3ly2o.5oHh7o4yo2.o4yl2o6H6h2o5yo.o4yo8H8ho3ygo.og2yo9H9hoygo3.ogyo7h2H2h8ogo5.2oh2y2p2ephH2hp2epq2y2o7.o3ypw3ep2hpw3eq2ygo7.ol2yp4e4p4eqy2go6.ol3y2p2e6p2epq2y2go5.ol4y4pypqy3pq3y2go5.og9ypq8y2go6.3o16y3o6.ol2yo14yol2yo5.oy2go13ygoy2go6.3o2g4y10g3o10.2o12g2o14.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o8."],
  it2: [-14, -21, 29, ".2o23.2o.ogy2o19.2oygo.oylyo7.2o7.2o2ygo2.o4y7oHh7o4yo2.og4y2o6H6h2o5yo2.o3yo8H8ho3ygo2.ogyo9H9hoygo4.ogo7h2H2h8ogo6.oh2y2p2ephH2hp2epq2y2o7.o3ypw3ep2hpw3eq2ygo7.ol2yp4e4p4eqy2go6.ol3y2p2e6p2epq2y2go5.ol4y4pypqy3pq3y2go5.og9ypq8y2go6.3o16y3o6.ol2yo14yol2yo5.oy2go13ygoy2go6.3o2g4y10g3o10.2o12g2o14.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o9."],
  iw0: [-16, -21, 29, "25.2o3.2o20.2o2yo.ogy3o8.2o6.o3ygo2.og2ly2o.5oHh6o4y2o2.2o3yl2o6H6h2o4yg2ogl3yo8H8ho2ygo2.og2yo9H9hoyo4.o2go7h2H2h8ogo5.2oh2y2p2ephH2hp2epq2y2o7.o3ypw3ep2hpw3eq2ygo7.ol2yp4e4p4eqy2g2o6.ol2y2p2e6p2epq3y2go5.ol3y4pypqy3pq4y2go5.og8ypq9y2go5.3o17y3o5.ol2yo15yol2yo4.oy2go14ygoy2go5.4o2g4y10g3o10.2o12g2o14.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o7."],
  iw1: [-13, -21, 29, "2.2o26.o2y2o20.2o2.ogylyo6.2o8.3oygo.2o4y6oHh5o.2o3ygo.ogl3y2o6H6h2o4y2o2.og2yo8H8ho4ygo2.oyo9H9ho2ygo3.ogo7h2H2h8o2go5.oh2y2p2ephH2hp2epq2y3o6.o3ypw3ep2hpw3eq2ygo6.2ol2yp4e4p4eqy2go5.ol4y2p2e6p2epqy2go5.ol5y4pypqy3pq2y2go5.og10ypq7y2go6.4o15yg3o6.ol2yo14yol2yo5.oy2go12y2goy2go6.3og4y10g4o9.2o12g2o14.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o10."],
  sl0: [-18, -17, 36, "17.2o24.o4.5oHh5o4.o13.oy4o6H6h4oyo10.2o2yo9H9ho2y2o7.oylyo8h2H2h9o3yo5.o3yoh3y5phH2h4pq3y2o3yo3.o4yo4y6p2h5pq3ygo4yo.o3gyo5ypo2po4po2poq4ygoy3go.3oyol4y2p2o6p2opq3y2goy3o4.ogol5y4pypqy3pq4y2gogo7.2og10ypq9y2g2o10.3o18y3o11.ol2yo15ygol2yo10.oy2gog5y10goy2go11.5o14g5o16.o2H2h6o2H2ho20.o4ho4.o4ho21.4o6.4o11."],
  sl1: [-18, -16, 36, "17.2o24.o3.6oHh6o3.o13.oy3o7H7h3oyo11.o2yo9H9ho2yo9.o2yo8h2H2h9o2yo7.o2yoh3y5phH2h4pq3y2o2yo5.o2yo5y6p2h5pq4ygo2yo3.oygyo5ypo2po4po2poq4ygoygyo.o2gogol4y2p2o6p2opq3y2gogo2go.2o.2ol5y4pypqy3pq4y2g2o.2o6.og3o7ypq8y4o11.ol2yo14ygol2yo11.oy2go5y10goy2go12.4o14g5o16.o2H2h6o2H2ho20.o4ho4.o4ho21.4o6.4o11."],
  sl2: [-17, -17, 34, "16.2o22.o4.5oHh5o4.o11.oy4o6H6h4oyo9.o2yo9H9ho2yo7.o2yo8h2H2h9o2yo5.o2yoh3y5phH2h4pq3y2o2yo3.o3yo4y6p2h5pq3ygo3yo2.o2yo5ypo2po4po2poq4ygo2yo.o3gol4y2p2o6p2opq3y2go3go.4ol5y4pypqy3pq4y2g4o5.og10ypq9y2go9.3o18y3o9.ol2yo15ygol2yo8.oy2gog5y10goy2go9.5o14g5o14.o2H2h6o2H2ho18.o4ho4.o4ho19.4o6.4o10."],
  pk0: [-16, -19, 32, ".3o24.3o.ogly3o8.2o8.3o2ygo.ogy2lyo2.5oHh5o2.o4ygo2.2o5y2o6H6h2o5y2o.ogl4yo8H8ho5ygo.o2g2yo9H9ho2y2go3.2ogo8h2H2h9og2o6.oh3y5phH2h4pq3y2o8.o4y2p2o2p2h2p2opq3ygo8.ol3ypo2po4po2poq2y2go8.ol3y13pq2y2go8.ol4y4pypqy3pq3y2go8.ol9ypq8y2go8.4o16y4o8.ol2yo14yol2yo8.oy2go5y9goy2go9.4o14g4o14.o2H2h4o2H2ho18.o4ho2.o4ho19.4o4.4o10."],
  pk1: [-14, -23, 28, "2.2o20.2o3.o2y2o16.2o2yo2.ogylyo6.2o6.o3ygo2.2o4y6oHh6o4y2o.ogl4yo6H6ho5ygo.og3yo7H7ho3ygo3.o2yo8H8ho2yo4.ogoH6h2H2h6ohogo5.2ohy2p2ephH2hp2epqy3o6.o3ypw3ep2hpw3eq2ygo6.ol2yp4e4p4eqy2go6.ol2y2p2e6p2epqy2go6.ol3y4pypqy3pq2y2go6.ol8ypq7y2go6.ol17y2go6.3o16y3o5.ol2yo14yol2yo4.oy2go13ygoy2go5.3o2g4y10g3o9.2o12g2o13.o2H2h4o2H2ho14.o4ho2.o4ho15.4o4.4o8."],
  pk2: [-13, -23, 26, "5.o14.o9.oyo12.oyo7.2o2yo10.o2y2o5.oyo2yo10.o2yoyo4.oyl2yo4.2o4.o4yo4.o4y5oHh5o4yo4.o2y2o6H6h2o2yo4.oyo8H8hoyo4.2o9H9h2o4.2o7h2H2h9o4.oh2y2p2ephH2hp2epq2y2o4.o3ypw3ep2hpw3eq2ygo4.ol2yp4e4p4eqy2go3.ol3y2p2e6p2epq2y2go2.ol4y4pypqy3pq3y2go2.og9ypq8y2go2.3o17yg3o.ol2yo16yol2y2oy2go14y2goy2go.4o2g4y10g4o6.2o12g2o11.o2H2h4o2H2ho12.o4ho2.o4ho13.4o4.4o7."],
  pk3: [-13, -23, 26, "4.o16.o7.oyo14.oyo6.oyo14.oyo5.2o2yo12.o2y2o3.oyl3yo4.2o4.o5yo2.o5y5oHh5o5yo2.o3y2o6H6h2o3yo2.ogyo8H8hoygo3.2o9H9h2o4.2o7h2H2h9o4.oh2y2p2ephH2hp2epq2y2o4.o3ypw3ep2hpw3eq2ygo4.ol2yp4e4p4eqy2go3.ol3y2p2e6p2epq2y2go2.ol4y4pypqy3pq3y2go2.og9ypq8y2go2.3o17yg3o.ol2yo16yol2y2oy2go14y2goy2go.4o2g4y10g4o6.2o12g2o11.o2H2h4o2H2ho12.o4ho2.o4ho13.4o4.4o7."],
  pk4: [-13, -22, 26, "4.o16.o7.oyo14.oyo5.o2yo14.o2yo4.o3yo12.o3yo3.o4yo5.2o5.o4yo.o5y6oHh6o5y2o4y2o6H6h2o4y2og2yo8H8ho2ygo.oyo9H9hoyo2.2oH7h2H2h7oh2o2.2oh2y5phH2h4pq2y3o2.o4y2p2o2p2h2p2opq3ygo2.ol3ypo2po4po2poq2y2go2.ol3y13pq2y2go2.ol4y4pypqy3pq3y2go2.3o8ypq8y3o.ol2yo16yol2y2oy2go14y2goy2go.3o3g4y11g3o5.3o12g3o10.o2H2h4o2H2ho12.o4ho2.o4ho13.4o4.4o7."],
  pk5: [-12, -24, 24, "2.o18.o3.oyo16.oyo2.o2yo14.o2yo2.o2yo14.o2yo.o4yo5.2o5.o4y2o5y5oHh5o5y2o4yo6H6ho4y2o3yo7H7ho3y2ogyo8H8hoygo.2o7h2H2h9o2.oh2y2p2ephH2hp2epq2y2o2.o3ypw3ep2hpw3eq2ygo2.ol2yp4e4p4eqy2go2.ol2y2p2e6p2epqy2go2.ol3y4pypqy3pq2y2go2.ol8ypq7y2go2.3o16y3o.ol2yo14yol2y2oy2go14yoy2go.3o14y2g3o4.o2g4y10go7.2o12g2o9.o2H2h4o2H2ho10.o4ho2.o4ho11.4o4.4o6."],
  hdC0: [-11, -25, 23, "3.o14.o6.oyo12.oyo4.2o2yo10.o2y2o2.oyl2yo4.2o4.o4yo.o5y4oHh4o5yo.o3y2o5H5h2o3yo.o2yo7H7ho2yo.4o7H8h3o.ol2yo4h2H2h6ol2y2oy2gop2ephH2hp2epqoy2go.3opw3ep2hpw3eqy3o2.olyp4e4p4eq2go3.olyp4e4p4eq2go2.ol3yp2epypqyp2eq2y2go.og8ypq7y2go2.ol15y2go3.ol15y2go3.ol15y2go3.og15y2go4.og13y2go6.og4y9go8.o12go10.8o4ho9.o2H2ho3.4o10.o4ho18.4o14."],
  hdC1: [-11, -25, 23, "3.o14.o6.oyo12.oyo4.2o2yo10.o2y2o2.oyl2yo4.2o4.o4yo.o5y4oHh4o5yo.o3y2o5H5h2o3yo.o2yo7H7ho2yo.4o7H8h3o.ol2yo4h2H2h6ol2y2oy2gop2ephH2hp2epqoy2go.3opw3ep2hpw3eqy3o2.olyp4e4p4eq2go3.olyp4e4p4eq2go2.ol3yp2epypqyp2eq2y2go.og8ypq7y2go2.ol15y2go3.ol15y2go3.ol15y2go3.og15y2go4.og13y2go6.og4y9go8.o12go9.o4h8o11.4o3.o2H2ho17.o4ho18.4o6."],
  ld0: [-15, -20, 30, "4.o20.o7.oyo18.oyo5.o2yo18.o2yo4.o3yo16.o3yo3.o4yo7.2o7.o4yo.o5yo.6oHh6o.o5y2o5y2o7H7h2o5y2og2y2o9H9h2o2ygo.oyo9h2H2h10oyo2.2oh4y5phH2h4pq4y3o2.2o5y6p2h5pq4yg2o2.o6yp4o4p4oq5ygo2.ol5y13pq4y2go2.og6y4pypqy3pq5y2go2.3o10ypq9yg3o.ol2yo17y3gol2y2oy2go3g5y12goy2go.3o.3o14g3o.3o8.o2H2h6o2H2ho14.o4ho4.o4ho15.4o6.4o8."],
  ld1: [-16, -20, 32, "15.2o16.8o2.4oHh4o2.8o.o2g5ly2o5H5h2o6y2go.2o5yo7H7ho5y2o3.o4yo8H8ho4yo4.o2gyoH6h2H2h6ohoy2go5.2ogohy2p2ephH2hp2epqy2og2o8.o3ypw3ep2hpw3eq2ygo10.ol2yp4e4p4eqy2go10.ol2y2p2e6p2epqy2go10.ol3y4pypqy3pq2y2go10.ol8ypq7y2go10.ol17y2go10.og3o12y3ogo11.ol2yo10yol2yo12.oy2go10yoy2go13.3o4y8g3o15.2o12g2o17.o2H2h4o2H2ho18.o4ho2.o4ho19.4o4.4o10."],
  ld2: [-14, -21, 28, ".o24.o.oyo22.oy2ogy2o18.2oygo.oylyo7.2o7.o3yo.o5yo.5oHh5o.o5y2o5y2o6H6h2o5y2og3yo8H8ho3ygo.o2yo9H9ho2yo2.ogo8h2H2h9ogo3.oh3y2p2ephH2hp2epq3y2o4.o4ypw3ep2hpw3eq3ygo4.ol3yp4e4p4eq2y2go4.ol3y2p2e6p2epq2y2go4.ol4y4pypqy3pq3y2go4.ol9ypq8y2go4.4o16y4o4.ol2yo14yol2yo4.oy2go5y9goy2go5.4o14g4o10.o2H2h4o2H2ho14.o4ho2.o4ho15.4o4.4o8."],
  ld3: [-15, -20, 30, ".3o22.3o.ogly3o7.2o7.3o2ygo.ogy2lyo.5oHh5o.o4ygo2.2o4y2o6H6h2o4y2o.ogl3yo8H8ho4ygo.o2gyo9H9hoy2go3.2ogo7h2H2h8og2o6.oh2y2p2ephH2hp2epq2y2o8.o3ypw3ep2hpw3eq2ygo8.ol2yp4e4p4eqy2go7.ol3y2p2e6p2epq2y2go6.ol4y4pypqy3pq3y2go6.og9ypq8y2go7.3o16y3o7.ol2yo14yol2yo6.oy2go13ygoy2go7.3o2g4y10g3o11.2o12g2o15.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  ls0: [-15, -24, 28, "24.o26.oyo25.oyo24.o2y2o2.3o18.o2yoy2ogly3o8.2o4.o5yo.ogy2ly2o.5oHh5o5yo2.o4yl2o6H6h2o3yo2.o4yo8H8hoygo2.og2yo9H9h2o4.ogyo7h2H2h9o5.2oh3y2p2ehH2h2p2epqy2o6.o4ypw3e2h2pw3eqygo5.2ol3yp4e4p4eq2go4.ol5y2p2e6p2epq2go4.ol6y4pypqy3pqy2go4.og11ypq6y2go5.3o16y3o5.ol2yo14yol2yo4.oy2go13ygoy2go5.3o2g4y10g3o9.2o12g2o13.o2H2h4o2H2ho14.o4ho2.o4ho15.4o4.4o7."],
  ls1: [-13, -23, 26, "21.o24.oyo23.oy3o21.o4yo.5o8.2o3.o5y2og3ly2o.5oHh5o4yo.o4yl2o6H6h2o2yo.o4yo8H8hoy2o2g2yo9H9h2o.2og2o6h3H2h6oh2o3.oh3y2p2ehH2h2p2epqy3o3.o4ypw3e2h2pw3eqygo4.ol3yp4e4p4eq2go3.ol4y2p2e6p2epqy2go2.ol5y4pypqy3pq2y2go2.og10ypq7y2go3.3o16y3o3.ol2yo14yol2yo2.oy2go12y2goy2go3.3og4y10g4o6.2o12g2o11.o2H2h4o2H2ho12.o4ho2.o4ho13.4o4.4o7."],
  ls2: [-14, -22, 27, "23.o25.oyo3.2o18.o2y2o.ogy3o8.2o5.o4yo.og2ly2o.5oHh5o5yo.2o3yl2o6H6h2o3y2ogl3yo8H8ho2yo.og2yo9H9hogo2.o2go7h2H2h9o4.2oh3y2p2ehH2h2p2epqy2o5.o4ypw3e2h2pw3eqygo4.2ol3yp4e4p4eq2go3.ol5y2p2e6p2epq2go3.ol6y4pypqy3pqy2go3.og11ypq6y2go4.3o16y3o4.ol2yo14yol2yo3.oy2go13ygoy2go4.3o2g4y10g3o8.2o12g2o12.o2H2h4o2H2ho13.o4ho2.o4ho14.4o4.4o7."],
  ls0F: [-13, -24, 28, "3.o26.oyo25.oyo24.2o2yo22.oyo2yo18.3o.o5yo4.2o8.3oylg2o5y5ohH5o.2oy2lygo.o3y2o6h6H2ol4yo2.ogyo8h8Ho4yo3.2o9h9Ho2ygo3.9o2h2H7hoygo4.2oyqp2e2p2hHh2e2p3yh2o5.ogyq3ew2p2h3ewp4yo6.o2gq4e4p4ep3yl2o5.o2gqp2e6p2e2p5ylo4.o2gyq3pyqpy4p6ylo4.o2g6yqp11ygo5.3o16y3o5.o2ylo14yo2ylo4.o2gyog13yo2gyo5.3o10g4y2g3o9.2o12g2o13.o2h2H4o2h2Ho14.o4ho2.o4ho15.4o4.4o9."],
  ls1F: [-13, -23, 26, "4.o24.oyo21.3oyo20.o4yo20.o5yo3.2o8.5o.o4y5ohH5o.2oy3lg2o2y2o6h6H2ol4yo.oyo8h8Ho4yo.2o9h9Ho2y2g3oh6o2h3H6h2og2o.3oyqp2e2p2hHh2e2p3yho4.ogyq3ew2p2h3ewp4yo4.o2gq4e4p4ep3ylo3.o2gyqp2e6p2e2p4ylo2.o2g2yq3pyqpy4p5ylo2.o2g7yqp10ygo3.3o16y3o3.o2ylo14yo2ylo2.o2gyo2g12yo2gyo3.4o10g4yg3o8.2o12g2o11.o2h2H4o2h2Ho12.o4ho2.o4ho13.4o4.4o7."],
  ls2F: [-13, -22, 27, "3.o25.oyo23.2o2yo18.2o.o4yo5.2o8.3oyg2o5y5ohH5o.2oy2lgo.o3y2o6h6H2ol3y2o.o2yo8h8Ho3ylg2ogo9h9Ho2ygo2.9o2h2H7ho2go3.2oyqp2e2p2hHh2e2p3yh2o4.ogyq3ew2p2h3ewp4yo5.o2gq4e4p4ep3yl2o4.o2gqp2e6p2e2p5ylo3.o2gyq3pyqpy4p6ylo3.o2g6yqp11ygo4.3o16y3o4.o2ylo14yo2ylo3.o2gyog13yo2gyo4.3o10g4y2g3o8.2o12g2o12.o2h2H4o2h2Ho13.o4ho2.o4ho14.4o4.4o8."],
  th0: [-12, -22, 29, ".2o26.ogyo26.o2yo20.3o2.o3yo6.2o8.3o2yg2o5y6oHh5o.2o4ygo.o4y2o6H6h2o5yo2.og2yo8H8ho4yo3.ogo9H9ho2ygo4.2o7h2H2h8oygo5.oh3y2p2ehH2h2p2epqy3o6.o4ypw3e2h2pw3eqygo6.2ol3y2p2e6p2epq2go5.ol5y13pq2go5.ol6y4pypqy3pqy2go5.og11ypq2y3oy2go6.ol13yol2y3o7.og13yoygol2yo7.og13y3oy2go8.o2g4y10g3o10.2o12g2o14.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o11."],
  th1: [-11, -22, 29, "2.2o26.o2yo25.og2yo24.2o3yo5.2o9.5o.oyl3y6oHh5o.3o4yg2og3y2o6H6h2o4y2go2.o2yo8H8ho3y2o3.ogo9H9ho2y2go3.2o6h3H2h6ohoyg2o3.oh3y2p2ehH2h2p2epqy2ogo5.o4ypw3e2h2pw3eqyg2o6.ol3y2p2e6p2epq2go6.ol4y13pqy2go5.ol5y4pypqy3pq2y2go5.og10ypq3y3oy2go6.ol13yol2y3o6.og14yoygol2yo6.og14y3oy2go7.o2g4y10g4o9.2o12g2o14.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o12."],
  th2: [-11, -22, 28, "2.o26.oyo25.o2yo24.o3yo6.2o8.5o.o5y6oHh5o.2o4yg2og3y2o6H6h2o5yo2.o2yo8H8ho4yo2.ogo9H9ho2ygo3.2o6h3H2h6ohoygo3.oh3y2p2ehH2h2p2epqy2ogo4.o4ypw3e2h2pw3eqyg2o5.ol3y2p2e6p2epq2go5.ol4y13pqy2go4.ol5y4pypqy3pq2y2go4.og10ypq3y3oy2go5.ol13yol2y3o5.og14yoygol2yo5.og14y3oy2go6.o2g4y10g4o8.2o12g2o13.o2H2h4o2H2ho14.o4ho2.o4ho15.4o4.4o11."],
  th3: [-14, -21, 28, "2.2o25.o2y2o19.2o2.ogylyo6.2o7.3o2yo.2o4y6oHh5o.o4yg2ogl3y2o6H6h2o4yo2.og2yo8H8ho3ygo2.oyo9H9hoygo3.ogo7h2H2h8ogo5.oh3y2p2ehH2h2p2epqy2o6.o4ypw3e2h2pw3eqygo6.ol3y2p2e6p2epq2go5.ol4y13pqy2go4.ol5y4pypqy3pq2y2go4.og10ypq3y3oy2go5.ol13yol2y3o6.og13yoygol2yo6.og13y3oy2go7.o2g4y10g3o9.2o12g2o13.o2H2h4o2H2ho14.o4ho2.o4ho15.4o4.4o8."],
  th4: [-15, -21, 29, ".2o23.2o.ogy2o19.2oygo.oylyo7.2o7.2o2ygo2.o4y7oHh7o4yo2.og4y2o6H6h2o5yo2.o3yo8H8ho3ygo2.ogyo9H9hoygo4.ogo7h2H2h8ogo6.oh3y2p2ehH2h2p2epqy2o7.o4ypw3e2h2pw3eqygo7.ol3y2p2e6p2epq2g2o6.ol3y13pq2y2go5.ol4y4pypqy3pq3y2go5.og9ypq4y3oy2go6.ol13yol2y3o7.og13yoygol2yo7.og13y3oy2go8.o2g4y10g3o10.2o12g2o14.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o8."],
  tk0: [-15, -21, 30, ".2o24.2o.ogy2o20.2oygo.ogly2o7.2o7.2o2ygo3.o2yly7oHh7o4yo3.o5y2o6H6h2o5yo2.og3yo8H8ho3ygo3.ogyo9H9hoygo5.ogo7h2H2h8ogo7.oh2y2p2ephH2hp2epq2y2o8.o3ypw3ep2hpw3eq2ygo8.ol2yp4e4p4eqy2go7.ol3y2p2e6p2epq2y2go6.ol4y4pypqy3pq3y2go6.og9ypq8y2go7.3o16yg3o6.ol2yo15yol2yo5.oy2go13y2goy2go6.3o2g4y10g4o10.2o12g2o15.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  tk1: [-15, -20, 30, "2.2o22.2o3.o2yo20.o2yo2.og2y2o7.2o7.2o2ygo2.2o2ylyo.5oHh5o.o4y2o.ogl4y2o6H6h2o5ygo.o4yo8H8ho4yo2.og2yo9H9ho2ygo3.ogo8h2H2h9ogo5.oh3y5phH2h4pq3y2o6.o4yp4op2hp4oq3ygo6.ol3ypw3e4pw3eq2y2go6.ol3y2p2e6p2epq2y2go6.ol4y4pypqy3pq3yg3o5.ol9ypq8yol2yo4.4o17yoy2go4.ol2yo14y3g3o5.oy2go5y11go9.4o14g2o14.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  tk2: [-15, -21, 30, ".2o24.2o.ogy3o8.2o8.3oygo.og2ly2o.5oHh5o.2o3ygo2.2o3ylyo6H6ho5y2o.ogl4yo7H7ho5ygo.og3yo8H8ho3ygo3.o2goH6h2H2h6oho2go5.3ohy2p2ephH2hp2epqy4o7.o3ypw3ep2hpw3eq2ygo8.ol2yp4e4p4eqy2go8.ol2yp4e4p4eqy2go8.ol3yp2epypqyp2eq2y2g3o6.ol8ypq7ygol2yo5.ol17ygoy2go5.4o15y2g3o6.ol2yo13y2go9.oy2go12y3go10.3og4y10go13.2o12g2o15.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  tk3: [-14, -21, 28, ".o24.o.oy3o18.3oy2og2lyo7.2o7.o3ygo.o4y7oHh7o4yo.o5y2o6H6h2o5y2og3yo8H8ho3ygo.ogyo9H9hoygo3.ogo7h2H2h8ogo5.oh2y2p2ephH2hp2epq2y2o6.o3ypw3ep2hpw3eq2ygo6.ol2yp4e4p4eqy2go5.ol3y2p2e6p2epq2yg3o3.ol4y4pypqy3pq3yol2yo2.og9ypq8yoy2go3.3o16y2g3o3.ol2yo15y2go5.oy2go13y3go7.3o2g4y10go11.2o12g2o13.o2H2h4o2H2ho14.o4ho2.o4ho15.4o4.4o8."],
  tk4: [-13, -22, 27, ".o22.o2.oyo20.oyo.ogy2o16.2oygo2.oylyo6.2o6.o3yo2.o5y6oHh6o5yo.o4y2o6H6h2o4yo.og2yo8H8ho2ygo2.oyo9H9hoyo3.ogo7h2H2h8ogo4.oh2y5phH2h4pq2y2o5.o3y2p2o2p2h2p2opq2ygo5.ol2ypo2po4po2poqy2go4.ol3y13pq2y2go3.ol4y4pypqy3pq3yg3o2.og9ypq8yol2yo2.3o16ygoy2go.ol2yo15y2g3o2.oy2go13y3go6.3o2g4y10go10.2o12g2o12.o2H2h4o2H2ho13.o4ho2.o4ho14.4o4.4o8."],
  tk5: [-15, -20, 30, ".2o24.2o.ogy2o20.2oygo.oylyo8.2o8.o3yo2.o4y2o.5oHh5o.2o4yo.og4yl2o6H6h2o5ygo.o4yo8H8ho4yo2.og2yo9H9ho2ygo3.ogoH7h2H2h7ohogo5.2oh2y2p2ephH2hp2epq2y3o6.o4ypw3ep2hpw3eq3ygo6.ol3yp4e4p4eq2y2go6.ol3y2p2e6p2epq2y2go6.ol4y4pypqy3pq3y2go6.og9ypq8y3o7.3o16yol2yo5.ol2yo13y2goy2go5.oy2gog4y11g3o7.5o12g3o14.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  dR0: [0, -13, 35, "7.2o23.2o7.ogy2o19.2oygo7.ogly2o7.2o7.o3yo9.o2yly7oHh7o4yo8.o5y2o6H6h2o4ygo7.og3yo8H8ho3yo9.ogyo9H9hoygo10.ogo7h2H2h8ogo12.ohy6phH2h3pq3y2o13.o2yp4o2p2h4oq3ygo13.olypw3e4pw3eq2y2g2o11.3oy2p2e6p2epq4y2go2.ow5a3oyoy4pypqy3pq5y2go.o2w4aol2y2o6ypq10y2go2.2o4doy2gol17y3o10.4og16yol2yo13.og14ygoy2go14.o2g4y10g3o16.2o12g2o20.o2H2h4o2H2ho21.o4ho2.o4ho22.4o4.4o7."],
  dR1: [0, -12, 37, "7.2o25.2o7.ogy2o21.2oygo7.oylyo8.2o8.2o2ygo8.o4y2o.5oHh5o.2o4yo8.og4yl2o6H6h2o6yo8.o4yo8H8ho4ygo8.og2yo9H9ho2ygo10.ogo8h2H2h9ogo12.oh2y6phH2h3pq4y2o13.o3yp4o2p2h4oq4ygo13.3oypw3e4pw3eq3y2go5.ow5a3oyo2p2e6p2epq4y2go3.o2w4aol2y2oy4pypqy3pq5y2go4.2o4doy2go7ypq10y2go11.3og18y4o14.og16yol2yo15.o2g5y9goy2go16.2o14g4o19.o2H2h4o2H2ho23.o4ho2.o4ho24.4o4.4o9."],
  dR2: [0, -13, 35, "32.2o9.2o20.2oygo7.o2y3o7.2o7.o3yo8.ogy2lyo.5oHh7o4yo9.o4y2o6H6h2o4ygo7.og3yo8H8ho3yo9.ogyo9H9hoygo10.ogo7h2H2h8ogo12.ohy6phH2h3pq3y2o13.o2yp4o2p2h4oq3ygo13.olypw3e4pw3eq2y2g2o11.3oy2p2e6p2epq4y2go2.ow5a3oyoy4pypqy3pq5y2go.o2w4aol2y2o6ypq10y2go2.2o4doy2gol17y3o10.4og16yol2yo13.og14ygoy2go14.o2g4y10g3o16.2o12g2o20.o2H2h4o2H2ho21.o4ho2.o4ho22.4o4.4o7."],
  dR3: [0, -14, 35, "7.2o32.ogy2o20.3o8.ogly2o7.2o7.2o2ygo8.o2yly7oHh5o.o4yo8.o5ylo6H6ho5yo8.og4yo7H7ho4ygo8.og2yo8H8ho2ygo10.ogo7h2H2h8ogo12.ohy6phH2h3pq3y2o13.o2yp4o2p2h4oq3ygo13.olypw3e4pw3eq2y2go13.ogy2p2e6p2epq2y2go12.3oly4pypqy3pq4y2go3.ow5a3oyo6ypq9y2go2.o2w4aol2y2o17y2go3.2o4doy2gog16y4o10.3o.ol14yol2yo14.og14yoy2go15.o2g4y9g3o17.2o12g2o20.o2H2h4o2H2ho21.o4ho2.o4ho22.4o4.4o7."],
  dL0: [-34, -13, 35, ".2o23.2o7.ogy2o19.2oygo7.o3yo7.2o7.2oylgo8.o4y7ohH7oyl2yo8.og4y2o6h6H2o5yo8.o3yo8h8Ho3ygo8.ogyo9h9Hoygo10.og8o2h2H7hogo12.2o3yq3p2hHh6pyho13.og3yq4o2h2p4op2yo12.2o2g2yq3ew4p3ewpylo11.o2g4yqp2e6p2e2py3o10.o2g5yq3pyqpy4pyoy3o5awo2.o2g10yqp6y2o2ylo4a2wo2.3o17ylo2gyo4d2o2.o2ylo16yg4o9.o2gyog14ygo14.3o10g4y2go18.2o12g2o20.o2h2H4o2h2Ho21.o4ho2.o4ho22.4o4.4o16."],
  dL1: [-36, -12, 37, ".2o25.2o7.ogy2o21.2oygo7.og2y2o8.2o8.oylyo9.o4y2o.5ohH5o.2o4yo8.o6y2o6h6H2ol4ygo7.og4yo8h8Ho4yo9.og2yo9h9Ho2ygo10.og9o2h2H8hogo12.2o4yq3p2hHh6p2yho13.og4yq4o2h2p4op3yo13.o2g3yq3ew4p3ewpy3o12.o2g4yqp2e6p2e2poy3o5awo4.o2g5yq3pyqpy4py2o2ylo4a2wo3.o2g10yqp7yo2gyo4d2o4.4o18yg3o11.o2ylo16ygo14.o2gyo9g5y2go16.4o14g2o21.o2h2H4o2h2Ho23.o4ho2.o4ho24.4o4.4o16."],
  dL2: [-34, -13, 35, ".2o32.ogy2o20.2o9.o3yo7.2o7.3o2yo8.o4y7ohH5o.oy2lygo7.og4y2o6h6H2o4yo9.o3yo8h8Ho3ygo8.ogyo9h9Hoygo10.og8o2h2H7hogo12.2o3yq3p2hHh6pyho13.og3yq4o2h2p4op2yo12.2o2g2yq3ew4p3ewpylo11.o2g4yqp2e6p2e2py3o10.o2g5yq3pyqpy4pyoy3o5awo2.o2g10yqp6y2o2ylo4a2wo2.3o17ylo2gyo4d2o2.o2ylo16yg4o9.o2gyog14ygo14.3o10g4y2go18.2o12g2o20.o2h2H4o2h2Ho21.o4ho2.o4ho22.4o4.4o16."],
  dL3: [-34, -14, 35, "26.2o8.3o20.2oygo6.og2y2o7.2o7.2oylgo8.o4yo.5ohH7oyl2yo9.o5yo6h6Hol5yo7.og4yo7h7Ho4ygo8.og2yo8h8Ho2ygo10.og8o2h2H7hogo12.2o3yq3p2hHh6pyho13.og3yq4o2h2p4op2yo13.o2g2yq3ew4p3ewpylo13.o2g2yqp2e6p2e2pygo12.o2g4yq3pyqpy4pyl3o11.o2g9yqp6yoy3o5awo3.o2g17y2o2ylo4a2wo2.4o16ygo2gyo4d2o3.o2ylo14ylo.3o10.o2gyo14ygo15.3o9g4y2go18.2o12g2o20.o2h2H4o2h2Ho21.o4ho2.o4ho22.4o4.4o16."],
  dU0: [-25, -26, 29, ".2o23.2o.ogy2o19.2oygo.ogly2o7.2o7.o3yo3.o2yly7oHh7o4yo2.o5y2o6H6h2o4ygo.og3yo8H8ho3yo3.ogyo9H9hoygo4.ogo7h2H2h8ogo6.oh3y4phH2h5pqy2o7.o4y5p2h6pqygo7.ol3ypw3e4pw3eq2go6.ol4y2p2e6p2epqy2go5.ol5y4pypqy3pq2y2go5.og10ypq7y2go6.3o16y2go6.ol2yo15yg3o5.oy2go13y2gol2yo5.3o2g4y10goy2go8.2o12g2o.3o10.o2H2h4o2H2ho2.2ad10.o4ho2.o4ho2.2ad11.4o4.4o3.2ad26.2ad26.2ad26.2wo26.owo27.o3."],
  dU1: [-25, -25, 31, ".2o25.2o.ogy2o21.2oygo.oylyo8.2o8.2o2ygo2.o4y2o.5oHh5o.2o4yo2.og4yl2o6H6h2o6yo2.o4yo8H8ho4ygo2.og2yo9H9ho2ygo4.ogo8h2H2h9ogo6.oh4y4phH2h5pq2y2o7.o5y5p2h6pq2ygo7.ol4ypw3e4pw3eqy2go7.ol4y2p2e6p2epqy2go7.ol5y4pypqy3pq2y2go7.ol10ypq7y2go7.4o17y3o7.ol2yo14ygol2yo6.oy2go5y10goy2go7.4o14g5o12.o2H2h4o2H2ho2.2ad12.o4ho2.o4ho2.2ad13.4o4.4o3.2ad28.2ad28.2ad28.2wo28.owo29.o5."],
  dU2: [-24, -26, 28, "25.2o2.3o19.2oyg2ogly2o7.2o7.o3yo2.o2ylyo.5oHh7o4yo2.o4y2o6H6h2o4yg2og3yo8H8ho3yo2.ogyo9H9hoygo3.ogo7h2H2h8ogo5.oh3y4phH2h5pqy2o6.o4y5p2h6pqygo6.ol3ypw3e4pw3eq2go5.ol4y2p2e6p2epqy2go4.ol5y4pypqy3pq2y2go4.og10ypq7y2go5.3o16y2go5.ol2yo15yg3o4.oy2go13y2gol2yo4.3o2g4y10goy2go7.2o12g2o.3o9.o2H2h4o2H2ho2.2ad9.o4ho2.o4ho2.2ad10.4o4.4o3.2ad25.2ad25.2ad25.2wo25.owo26.o3."],
  dU3: [-24, -27, 28, ".o26.oy3o19.3o.og2lyo7.2o7.2o2ygo.o4y7oHh5o.o4yo.o5ylo6H6ho5yo.og4yo7H7ho4ygo.og2yo8H8ho2ygo3.ogo7h2H2h8ogo5.oh3y4phH2h5pqy2o6.o4y5p2h6pqygo6.ol3ypw3e4pw3eq2go6.ol3y2p2e6p2epq2go6.ol4y4pypqy3pqy2go6.ol9ypq6y2go6.ol17y2go6.4o15y2go6.ol2yo13y2g3o5.oy2go12y2gol2yo5.3og4y10goy2go7.2o12g2o.3o9.o2H2h4o2H2ho2.2ad9.o4ho2.o4ho2.2ad10.4o4.4o3.2ad25.2ad25.2ad25.2wo25.owo26.o3."],
  dUF0: [-3, -26, 29, ".2o23.2o.ogy2o19.2oygo.o3yo7.2o7.2oylgo2.o4y7ohH7oyl2yo2.og4y2o6h6H2o5yo2.o3yo8h8Ho3ygo2.ogyo9h9Hoygo4.og8o2h2H7hogo6.2oyq5p2hHh4p3yho7.ogyq6p2h5p4yo7.o2gq3ew4p3ewp3ylo6.o2gyqp2e6p2e2p4ylo5.o2g2yq3pyqpy4p5ylo5.o2g7yqp10ygo6.o2g16y3o6.3og15yo2ylo4.o2ylo2g13yo2gyo4.o2gyo10g4y2g3o6.3o.2o12g2o9.d2a2.o2h2H4o2h2Ho10.d2a2.o4ho2.o4ho10.d2a3.4o4.4o11.d2a26.d2a26.o2w26.owo27.o25."],
  dUF1: [-5, -25, 31, ".2o25.2o.ogy2o21.2oygo.og2y2o8.2o8.oylyo3.o4y2o.5ohH5o.2o4yo2.o6y2o6h6H2ol4ygo.og4yo8h8Ho4yo3.og2yo9h9Ho2ygo4.og9o2h2H8hogo6.2o2yq5p2hHh4p4yho7.og2yq6p2h5p5yo7.o2gyq3ew4p3ewp4ylo7.o2gyqp2e6p2e2p4ylo7.o2g2yq3pyqpy4p5ylo7.o2g7yqp10ylo7.3o17y4o6.o2ylog14yo2ylo6.o2gyo10g5yo2gyo7.5o14g4o8.d2a2.o2h2H4o2h2Ho12.d2a2.o4ho2.o4ho12.d2a3.4o4.4o13.d2a28.d2a28.o2w28.owo29.o25."],
  dUF2: [-3, -26, 28, ".2o25.ogy2o19.3o2.o3yo7.2o7.2oylgo.o4y7ohH5o.oyl2yo.og4y2o6h6H2o4yo2.o3yo8h8Ho3ygo.ogyo9h9Hoygo3.og8o2h2H7hogo5.2oyq5p2hHh4p3yho6.ogyq6p2h5p4yo6.o2gq3ew4p3ewp3ylo5.o2gyqp2e6p2e2p4ylo4.o2g2yq3pyqpy4p5ylo4.o2g7yqp10ygo5.o2g16y3o5.3og15yo2ylo3.o2ylo2g13yo2gyo3.o2gyo10g4y2g3o5.3o.2o12g2o8.d2a2.o2h2H4o2h2Ho9.d2a2.o4ho2.o4ho9.d2a3.4o4.4o10.d2a25.d2a25.o2w25.owo26.o24."],
  dUF3: [-3, -27, 28, "26.o2.3o19.3oy2og2y2o7.2o7.oy2lgo.o4yo.5ohH7o4yo2.o5yo6h6Hol5y2og4yo7h7Ho4ygo.og2yo8h8Ho2ygo3.og8o2h2H7hogo5.2oyq5p2hHh4p3yho6.ogyq6p2h5p4yo6.o2gq3ew4p3ewp3ylo6.o2gqp2e6p2e2p3ylo6.o2gyq3pyqpy4p4ylo6.o2g6yqp9ylo6.o2g17ylo6.o2g15y4o5.3o2g13yo2ylo4.o2ylo2g12yo2gyo4.o2gyo10g4yg3o6.3o.2o12g2o8.d2a2.o2h2H4o2h2Ho9.d2a2.o4ho2.o4ho9.d2a3.4o4.4o10.d2a25.d2a25.o2w25.owo26.o24."],
  wr0: [-14, 1, 28, ".2o22.2o.ogy2o18.2oygo.oylyo7.2o7.o3yo2.o4y7oHh7o4yo.og4y2o6H6h2o4ygo.o3yo8H8ho3yo2.ogyo9H9hoygo3.ogo7h2H2h8ogo5.oh2y5phH2h4pq2y2o6.o3y6p2h5pq2ygo6.ol2ypw3e4pw3eqy2go5.ol3y2p2e4pop2epq2y2go4.ol4y4pyposo2pq3y2go4.og9yoaso6y2go5.ol7yoado6y2go6.og3yo4al2yao4y2go7.og2yo2wgdy2gwo2y3go9.4owo6wo4go10.ol2y8wo2g2o11.oy2g8wo2ho13.12o2ho15.4o4.4o8."],
  wr1: [-15, 1, 30, "2.2o22.2o3.o2yo20.o2yo2.og2y2o7.2o7.2o2ygo2.2o2ylyo.5oHh5o.o4y2o.ogl4y2o6H6h2o5ygo.o4yo8H8ho4yo2.og2yo9H9ho2ygo3.ogoH7h2H2h7ohogo5.2oh2y5phH2h4pq2y3o6.o4y6p2h5pq3ygo6.ol3ypw3e4pw3eq2y2go6.ol3y2p2e5posepq2y2go6.ol4y4pypqoasoq3y2go6.og9ypoado5y2go7.ol3yo6al2yo3y2go8.og3yo4wgdy2goy4go9.og3ow2so4wo5go11.ol2y8wo2g3o12.oy2g8wo2ho15.12o2ho17.4o4.4o9."],
  wr2: [-14, 1, 28, ".o24.o.oy3o18.3oy2og2lyo7.2o7.o3ygo.o4y7oHh7o4yo.o5y2o6H6h2o5y2og3yo8H8ho3ygo.ogyo9H9hoygo3.ogo7h2H2h8ogo5.oh2y5phH2h4pq2y2o6.o3y6p2h5pq2ygo6.ol2ypw3e4pw3eqy2go5.ol3y2p2e6p2eoq2y2go4.ol4y4pypqy2poso2y2go4.og9ypq2yoaso2y2go5.ol11yoado2y2go6.og3yo8al2yoy2go7.og2yo6wgdy2go2go9.4ow4so2w3o2go10.ol2y8wo2g2o11.oy2g8wo2ho13.12o2ho15.4o4.4o8."],
  wr3: [-14, 1, 28, ".3o20.3o.ogly2o7.2o7.2o2ygo.o2ylyo.5oHh5o.o4yo2.o5yo6H6ho5yo.og4yo7H7ho4ygo.og2yo8H8ho2ygo3.ogoH6h2H2h6ohogo5.2ohy5phH2h4pqy3o6.o3y6p2h5pq2ygo6.ol2ypw3e4pw3eqy2go6.ol2y2p2e6p2epqy2go6.ol3y4pypqy3pqoy2go6.ol8ypq4yoso2go6.ol13yoaso2go6.og12yoadoy2go7.ol2yo9al2yogo8.og2yo7wgdy2gogo9.4ow5sow4ogo10.ol2y8wo2g2o11.oy2g8wo2ho13.12o2ho15.4o4.4o8."],
  wr4: [-14, 1, 28, ".2o22.2o.ogy2o18.2oygo.oylyo7.2o7.o3yo2.o4y7oHh7o4yo.og4y2o6H6h2o4ygo.o3yo8H8ho3yo2.ogyo9H9hoygo3.ogo7h2H2h8ogo5.oh2y5phH2h4pq2y2o6.o3y6p2h5pq2ygo6.ol2ypw3e4pw3eqy2go5.ol3y2p2e6p2epq2y2go4.ol4y4pypqy3pq3y2go4.og9ypqyo6y2go5.ol10yoso4y2go6.og3yo7aso4y2go7.og2yo5wadwo2y3go9.4ow2swal2yo4go10.ol2y3wgdy2go2g2o11.oy2gwso5wo2ho13.12o2ho15.4o4.4o8."],
  wr5: [-15, 1, 30, "2.2o22.2o3.o2y2o18.2o2yo2.ogylyo7.2o7.o3ygo2.2o4yo.5oHh5o.o4y2o.ogl4y2o6H6h2o5ygo.og3yo8H8ho3ygo3.o2yo9H9ho2yo4.ogoH7h2H2h7ohogo5.2oh2y5phH2h4pq2y3o6.o4y6p2h5pq3ygo6.ol3ypw3e4pw3eq2y2go6.ol3y2p2e6p2epq2y2go6.ol4y4pypqyo2pq3y2go6.og9ypqoso5y2go7.ol3yo7aso4y2go8.og3yo5wadwo2y4go9.og3ow3sal2yo5go11.ol2y3wgdy2go2g3o12.oy2gwso5wo2ho15.12o2ho17.4o4.4o9."],
  wk0: [-13, -22, 30, "27.2o2.2o22.2oyg2ogy3o8.2o7.2o2ygo2.og2ly2o.5oHh7o4yo3.2o3ylyo6H6ho6yo.ogl4yo7H7ho4ygo2.og3yo8H8ho2ygo4.o2go6h3H2h5o2hogo6.2oh2y2p2ehH2h2p2epq2ogo7.o4ypw3e2h2pw3eqygo8.ol3yp4e4p4eq2go8.ol3y2p2e6p2epq2go8.ol4y4pypqy3pqy2go8.ol9ypq6y2go8.ol17y2go8.ol3o14y3o8.2ol2yo11ygol2yo7.2oy2go10y2goy2go8.4o3y10g4o10.2o12g2o16.8o2H2ho24.o4ho25.4o11."],
  wk1: [-12, -21, 28, "25.2o2.2o20.2oyg2o2y3o7.2o7.o3yo.ogy2lyo.5oHh7o4yo2.o4y2o6H6h2o4yg2og3yo8H8ho3yo2.ogyo9H9hoygo3.3o6h3H2h6ohogo4.oh3y2p2ehH2h2p2epqy3o5.o4ypw3e2h2pw3eqygo6.ol3yp4e4p4eq2go5.ol4y2p2e6p2epqy2go4.ol5y4pypqy3pq2y2go4.og10ypq7y2go5.4o15yg3o4.2ol2yo13ygol2yo4.oy2go11y3goy2go5.3o4y10go.3o7.2o12g2o13.o4h4o2H2ho15.4o3.o4ho23.4o10."],
  wk2: [-14, -21, 29, "27.o2.2o23.oy2ogy2o19.2oygo.oylyo8.2o7.o3yo2.o4y2o.5oHh5o.o5y2og4yl2o6H6h2o5yo.o4yo8H8ho3ygo.og2yo9H9ho2yo3.ogoH7h2H2h7ohogo4.2oh3y2p2ehH2h2p2epqy3o5.o5ypw3e2h2pw3eq2ygo5.ol4yp4e4p4eqy2go4.ol5y2p2e6p2epq2go5.ol6y4pypqy3pqy2go5.og11ypq6y2go6.3o16y3o6.ol2yo13ygol2yo5.oy2gog4y9goy2go6.5o12g5o11.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o9."],
  wk3: [-15, -21, 29, ".2o22.2o2.ogy2o19.o2yo2.ogly2o7.2o6.2o2ygo3.o2yly7oHh6o4y2o2.o5y2o6H6h2o4ygo.og3yo8H8ho3yo3.ogyo9H9hoygo4.ogo7h2H2h8ogo6.oh3y2p2ehH2h2p2epqy2o7.o4ypw3e2h2pw3eqygo7.ol3yp4e4p4eq2go6.ol4y2p2e6p2epqy2go5.ol5y4pypqy3pq2y2go5.og10ypq7y2go5.3o17y3o5.ol2yo15yol2yo4.oy2go14ygoy2go5.4o2g4y10g3o10.2o12g2o14.o2H2h4o4ho15.o4ho3.4o17.4o16."],
  wk4: [-15, -22, 30, "27.2o2.2o22.2oyg2ogy3o8.2o7.2o2ygo2.og2ly2o.5oHh7o4yo3.2o3ylyo6H6ho6yo.ogl4yo7H7ho4ygo2.og3yo8H8ho2ygo4.o2goH6h2H2h6ohogo6.3oh2y2p2ehH2h2p2epq3o8.o4ypw3e2h2pw3eqygo8.ol3yp4e4p4eq2go8.ol3y2p2e6p2epq2go8.ol4y4pypqy3pqy2go8.ol9ypq6y2go8.ol17y2go8.3o14y3ogo7.ol2yo12yol2yo8.oy2go12yoy2go9.3o2g4y8g3o13.2o12g2o15.o2H2h8o17.o4ho25.4o17."],
  wk5: [-14, -21, 28, "25.2o2.2o20.2oyg2o2y3o7.2o7.o3yo.ogy2lyo.5oHh7o4yo2.o4y2o6H6h2o4yg2og3yo8H8ho3yo2.ogyo9H9hoygo3.ogo7h2H2h8ogo5.oh3y2p2ehH2h2p2epqy2o6.o4ypw3e2h2pw3eqygo6.ol3yp4e4p4eq2go5.ol4y2p2e6p2epqy2go4.ol5y4pypqy3pq2y2go4.og10ypq7y2go4.3o17y3o4.ol2yo15yol2yo3.oy2go14ygoy2go4.4o2g4y10g3o9.2o12g2o13.o2H2h4o4ho14.o4ho3.4o16.4o16."],
  wk6: [-14, -21, 29, "27.o2.2o23.oy2ogy2o19.2oygo.oylyo8.2o7.o3yo2.o4y2o.5oHh5o.o5y2og4yl2o6H6h2o5yo.o4yo8H8ho3ygo.og2yo9H9ho2yo3.ogoH7h2H2h7ohogo4.2oh3y2p2ehH2h2p2epqy3o5.o5ypw3e2h2pw3eq2ygo5.ol4yp4e4p4eqy2go4.ol5y2p2e6p2epq2go5.ol6y4pypqy3pqy2go5.og11ypq6y2go6.3o16y3o6.ol2yo13ygol2yo5.oy2gog4y9goy2go6.5o12g5o11.o2H2h4o2H2ho15.o4ho2.o4ho16.4o4.4o9."],
  wk7: [-13, -21, 29, ".2o22.2o2.ogy2o19.o2yo2.ogly2o7.2o6.2o2ygo3.o2yly7oHh6o4y2o2.o5y2o6H6h2o4ygo.og3yo8H8ho3yo3.ogyo9H9hoygo4.3o6h3H2h6ohogo5.oh3y2p2ehH2h2p2epqy3o6.o4ypw3e2h2pw3eqygo7.ol3yp4e4p4eq2go6.ol4y2p2e6p2epqy2go5.ol5y4pypqy3pq2y2go5.og10ypq7y2go6.4o15yg3o5.2ol2yo13ygol2yo5.oy2go11y3goy2go6.3o4y10go.3o8.2o12g2o14.o4h4o2H2ho16.4o3.o4ho24.4o10."],
  wkF0: [-17, -22, 30, ".2o27.ogy2o22.2o2.og2y2o7.2o8.3oygo2.o4y7ohH5o.2oy2lgo2.o6yo6h6Hoyl3y2o2.og4yo7h7Ho4ylgo2.og2yo8h8Ho3ygo4.ogo2h5o2h3H6ho2go6.og2oqp2e2p2hHh2e2p2yh2o8.ogyq3ew2p2h3ewp4yo8.o2gq4e4p4ep3ylo8.o2gqp2e6p2e2p3ylo8.o2gyq3pyqpy4p4ylo8.o2g6yqp9ylo8.o2g17ylo8.3o14y3olo7.o2ylog11yo2yl2o7.o2gyo2g10yo2gy2o8.4o10g3y4o13.2o12g2o15.o2h2H8o17.o4ho25.4o15."],
  wkF1: [-16, -21, 28, ".2o25.ogy2o20.2o2.o3yo7.2o7.3o2yo.o4y7ohH5o.oy2lyg2og4y2o6h6H2o4yo2.o3yo8h8Ho3ygo.ogyo9h9Hoygo3.ogoh6o2h3H6h3o5.3oyqp2e2p2hHh2e2p3yho6.ogyq3ew2p2h3ewp4yo6.o2gq4e4p4ep3ylo5.o2gyqp2e6p2e2p4ylo4.o2g2yq3pyqpy4p5ylo4.o2g7yqp10ygo4.3og15y4o4.o2ylog13yo2yl2o3.o2gyo3g11yo2gyo5.3o.o10g4y3o11.2o12g2o13.o2h2H4o4ho14.o4ho3.4o16.4o14."],
  wkF2: [-15, -21, 29, ".o27.oyo23.2o.ogy2o19.2oygo.o3yo7.2o8.oylyo.o5yo.5ohH5o.2o4yo.o5y2o6h6H2ol4yg2og3yo8h8Ho4yo2.o2yo9h9Ho2ygo2.ogoh7o2h2H7hHogo4.3oyqp2e2p2hHh2e2p3yh2o5.og2yq3ew2p2h3ewp5yo5.o2gyq4e4p4ep4ylo6.o2gqp2e6p2e2p5ylo5.o2gyq3pyqpy4p6ylo5.o2g6yqp11ygo6.3o16y3o6.o2ylog13yo2ylo5.o2gyo9g4ygo2gyo6.5o12g5o11.o2h2H4o2h2Ho15.o4ho2.o4ho16.4o4.4o8."],
  wkF3: [-14, -21, 29, "2.2o22.2o2.o2yo19.2oygo.og2y2o6.2o7.2oylgo2.2o4y6ohH7oyl2yo2.og4y2o6h6H2o5yo2.o3yo8h8Ho3ygo2.ogyo9h9Hoygo4.og8o2h2H7hogo6.2oyqp2e2p2hHh2e2p3yho7.ogyq3ew2p2h3ewp4yo7.o2gq4e4p4ep3ylo6.o2gyqp2e6p2e2p4ylo5.o2g2yq3pyqpy4p5ylo5.o2g7yqp10ygo6.3o17y3o5.o2ylo15yo2ylo4.o2gyog14yo2gyo5.3o10g4y2g4o9.2o12g2o14.o4h4o2h2Ho16.4o3.o4ho24.4o9."],
  wkF4: [-15, -22, 30, ".2o27.ogy2o22.2o2.og2y2o7.2o8.3oygo2.o4y7ohH5o.2oy2lgo2.o6yo6h6Hoyl3y2o2.og4yo7h7Ho4ylgo2.og2yo8h8Ho3ygo4.ogoh6o2h2H6hHo2go6.3oqp2e2p2hHh2e2p2yh3o7.ogyq3ew2p2h3ewp4yo8.o2gq4e4p4ep3ylo8.o2gqp2e6p2e2p3ylo8.o2gyq3pyqpy4p4ylo8.o2g6yqp9ylo8.o2g17ylo8.og3o14y3o9.o2ylo12yo2ylo8.o2gyo12yo2gyo9.3o8g4y2g3o11.2o12g2o16.8o2h2Ho24.o4ho25.4o9."],
  wkF5: [-14, -21, 28, ".2o25.ogy2o20.2o2.o3yo7.2o7.3o2yo.o4y7ohH5o.oy2lyg2og4y2o6h6H2o4yo2.o3yo8h8Ho3ygo.ogyo9h9Hoygo3.og8o2h2H7hogo5.2oyqp2e2p2hHh2e2p3yho6.ogyq3ew2p2h3ewp4yo6.o2gq4e4p4ep3ylo5.o2gyqp2e6p2e2p4ylo4.o2g2yq3pyqpy4p5ylo4.o2g7yqp10ygo5.3o17y3o4.o2ylo15yo2ylo3.o2gyog14yo2gyo4.3o10g4y2g4o8.2o12g2o13.o4h4o2h2Ho15.4o3.o4ho23.4o8."],
  wkF6: [-15, -21, 29, ".o27.oyo23.2o.ogy2o19.2oygo.o3yo7.2o8.oylyo.o5yo.5ohH5o.2o4yo.o5y2o6h6H2ol4yg2og3yo8h8Ho4yo2.o2yo9h9Ho2ygo2.ogoh7o2h2H7hHogo4.3oyqp2e2p2hHh2e2p3yh2o5.og2yq3ew2p2h3ewp5yo5.o2gyq4e4p4ep4ylo6.o2gqp2e6p2e2p5ylo5.o2gyq3pyqpy4p6ylo5.o2g6yqp11ygo6.3o16y3o6.o2ylog13yo2ylo5.o2gyo9g4ygo2gyo6.5o12g5o11.o2h2H4o2h2Ho15.o4ho2.o4ho16.4o4.4o8."],
  wkF7: [-16, -21, 29, "2.2o22.2o2.o2yo19.2oygo.og2y2o6.2o7.2oylgo2.2o4y6ohH7oyl2yo2.og4y2o6h6H2o5yo2.o3yo8h8Ho3ygo2.ogyo9h9Hoygo4.ogoh6o2h3H6h3o6.3oyqp2e2p2hHh2e2p3yho7.ogyq3ew2p2h3ewp4yo7.o2gq4e4p4ep3ylo6.o2gyqp2e6p2e2p4ylo5.o2g2yq3pyqpy4p5ylo5.o2g7yqp10ygo5.3og15y4o5.o2ylog13yo2yl2o4.o2gyo3g11yo2gyo6.3o.o10g4y3o12.2o12g2o14.o2h2H4o4ho15.o4ho3.4o17.4o15."],
  hp0: [-18, -17, 36, ".5o11.2o11.5o.og3ly3o3.5oHh5o3.3o4ygo.og3y2ly3o6H6h3o6ygo3.o5yo9H9ho5yo3.og4yo8h2H2h9o4ygo3.o2gyoh3y5phH2h4pq3y2oy2go5.2ogo4y2p2o2p2h2p2opq3ygog2o8.o5ypo2po4po2poq4ygo10.ol4y13pq3y2go10.ol5y4pypqy3pq4y2go10.og10ypq9y2go11.4o16y4o12.ol2yo14yol2yo12.oy2go5y9goy2go13.4o14g4o17.o2H2h6o2H2ho20.o4ho4.o4ho21.4o6.4o11."],
  hp1: [-15, -24, 30, "14.2o20.8oHh8o8.4oyl2o5H5h2o2y4o3.oy3lyo7H7ho5yo.o2g3yo8H8ho3y2go.2oy3o6h2H2h12o3.2ol2yo5phH2h4pqyol2yo5.oy2go2p2o2p2h2p2opqyoy2go6.3oypo2po4po2poq2g3o8.oly13pq2go9.ol3y4pypqy3pq2y2go8.og8ypq7y2go9.ol15y2go10.ol15y2go10.ol15y2go10.og15y2go11.og13y2go13.og4y9go15.o12go16.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  hp2: [-13, -29, 26, "3.o18.o5.oyo16.oyo3.2o2yo14.o2y2o.ogl3yo5.2o5.o4ygo.o4y6oHh7o3yo2.o3yol2yo3H4hol2yo2yo2.o3yoy2go3H4hoy2go2yo2.ogyoH3o4H5h4oygo3.2oH6h2H2h6oh2o4.2ohy5phH2h4pqy3o4.o3y2p2o2p2h2p2opq2ygo4.ol2ypo2po4po2poqy2go4.ol2y13pqy2go4.ol3y4pypqy3pq2y2go4.ol8ypq7y2go4.ol17y2go4.og17y2go5.ol15y2go6.og14y3go7.o2g4y10go9.2o12g2o11.o2H2h4o2H2ho12.o4ho2.o4ho13.4o4.4o7."],
  hp3: [-12, -29, 24, "5.o12.o9.oyo10.oyo6.2o2yo10.o2y2o3.oyo2yo10.o2yoyo2.oyl3yo3.2o3.o5yo2.o4y5oHh5o4yo2.5o6H6h5o2.ol2yo6H7hol2yo.oy2go6H7hoy2go.4o5h2H2h9o2.oh2y5phH2h4pq2y2o2.o3y2p2o2p2h2p2opq2ygo2.ol2ypo2po4po2poqy2go.ol3y13pq2y2g2ol4y4pypqy3pq3y2g2og9ypq8y2go.ol17y2go2.og17y2go3.og14y3go5.o2g4y10go7.2o12g2o9.o2H2h4o2H2ho10.o4ho2.o4ho11.4o4.4o6."],
  hp4: [-12, -27, 25, "5.o12.o10.oyo10.oyo8.2o2yo8.o2y2o6.oyo2yo8.o2yoyo5.oyl2yo3.2o3.o4yo4.o4y5oHh5o4yo3.o3yo6H6ho3yo3.o2yo7H7ho2yo3.oyo8H8hoyo3.3o6h2H2h6oh3o.ol2yo5phH2h4pqyol2y2oy2go2p2o2p2h2p2opqyoy2go.3oypo2po4po2poqyg3o2.ol2y13pqy2go3.ol3y4pypqy3pq2y2go3.ol8ypq7y2go3.ol17y2go3.og17y2go4.ol15y2go5.og14y3go6.o2g4y10go8.2o12g2o10.o2H2h4o2H2ho11.o4ho2.o4ho12.4o4.4o7."],
  hp5: [-15, -20, 30, ".2o24.2o.ogyo22.oygo.o2yo20.o2yo2.o3yo8.2o8.o3yo.o5yo2.5oHh5o2.o5y2o5y3o6H6h3o5y2og3yo9H9ho3ygo.ogyo8h2H2h9oygo3.2oh3y5phH2h4pq3y3o4.2o4y2p2o2p2h2p2opq3yg2o4.o5ypo2po4po2poq4ygo4.ol4y13pq3y2go4.ol5y4pypqy3pq4y2go4.og10ypq9y2go4.3o19yg3o3.ol2yo16y2gol2yo2.oy2go2g5y11goy2go3.3o.2o14g2o.3o9.o2H2h6o2H2ho14.o4ho4.o4ho15.4o6.4o8."],
  hp6: [-15, -20, 30, ".5o8.2o8.5o.og3ly2o.5oHh5o.2o4ygo.o4ylyo6H6ho6yo2.o5yo7H7ho5yo2.og3yo8H8ho3ygo3.ogyoH6h2H2h6ohoygo5.ogohy2p2ephH2hp2epqy2ogo7.o3ypw3ep2hpw3eq2ygo8.ol2yp4e4p4eqy2go8.ol2y2p2e6p2epqy2go8.ol3y4pypqy3pq2y2go8.ol8ypq7y2go8.ol17y2go8.4o14y4o8.ol2yo12yol2yo8.oy2go12yoy2go9.3og4y9g3o12.2o12g2o15.o2H2h4o2H2ho16.o4ho2.o4ho17.4o4.4o9."],
  hp7: [-14, -21, 28, ".2o22.2o.ogy2o18.2oygo.oylyo7.2o7.o3yo2.o4y7oHh7o4yo.og4y2o6H6h2o4ygo.o3yo8H8ho3yo2.ogyo9H9hoygo3.ogo7h2H2h8ogo5.oh2y5phH2h4pq2y2o6.o3y2p2o2p2h2p2opq2ygo6.ol2ypo2po4po2poqy2go5.ol3y13pq2y2go4.ol4y4pypqy3pq3y2go4.og9ypq8y2go5.3o16y3o5.ol2yo14yol2yo4.oy2go13ygoy2go5.3o2g4y10g3o9.2o12g2o13.o2H2h4o2H2ho14.o4ho2.o4ho15.4o4.4o8."],
  un0: [-17, -19, 32, "15.2o16.8o.5oHh10o5.og6l2o6H6h2o3y4o2.og4yo8H8ho6yo2.o3yo9H9ho3y2go.o2g2yo7h2H2h8o3y2o3.2ogoh2y5phH2h4pq2y2o3go5.4oy2pwe2p2hpw2epq2y5o6.ol2yo2p2e6p2epqyol2yo7.oy2go13pqyoy2go8.3o2y4pypqy3pq3y4o8.og8ypq9y2go9.ol17y2go10.og17y2go11.og14y3go13.o2g4y10go15.2o12g2o17.o2H2h4o2H2ho18.o4ho2.o4ho19.4o4.4o9."],
  un1: [-17, -18, 34, "16.2o18.8o.5oHh5o.8o3.oy6l2o6H6h2o7yo.o2g5yo8H8ho5y2go.2o4yo9H9ho4y2o3.o3yo8h2H2h9o3yo4.o2g3o2y5phH2h4pq3y3ogo5.2ol2yoy2pwe2p2hpw2epq2yol2yo7.oy2goy2p2e6p2epq2yoy2go8.3o2y13pq2yg3o9.ol4y4pypqy3pq3y2go10.ol9ypq8y2go10.og19y2go11.og16y3go13.o2g5y11go15.2o14g2o18.o2H2h4o2H2ho20.o4ho2.o4ho21.4o4.4o11."],
  un2: [-15, -19, 32, "15.2o20.10oHh5o.8o2.4oy2l2o6H6h2o6yg2oy3l2yo8H8ho4ygo.o2g3yo9H9ho3yo3.2o3yo7h2H2h8o2y2go2.o3goh2y5phH2h4pq2y2og2o4.6oy2pwe2p2hpw2epq2y3o8.ol2yo2p2e6p2epqyol2yo6.2oy2go13pqyoy2go6.ol3o2y4pypqy3pq2yg3o7.og10ypq7y2go9.ol17y2go10.og17y2go11.og14y3go13.o2g4y10go15.2o12g2o17.o2H2h4o2H2ho18.o4ho2.o4ho19.4o4.4o11."],
  z0: [0, -9, 9, "4.5b7.b7.b7.b7.5b4w7.w7.w7.4w5."],
  z1: [1, -11, 9, "4.5b7.b7.b7.b7.5b4w7.w7.w7.4w5."],
  z2: [2, -13, 9, "4.5s7.s7.s7.s7.5s4w7.w7.w7.4w5."],
  z3: [3, -10, 5, "5b3.b3.b3.b3.5b.4s3.s3.s3.4s"],
  dust0: [-11, -1, 22, "s20.s.s18.s."],
  dust1: [-13, -2, 26, "s24.s.s22.s3.s20.s2."],
  dust2: [-14, -2, 28, "b26.b29.b24.b."],
  wave0: [0, 0, 2, ".2a2.a"],
  wave1: [0, -1, 4, "2.a2.d.ad2.a.d.a2.a."],
  wave2: [2, -2, 4, "2.d.a2.d.a.d.a.d.a.da2.d2.d."],
  waveF0: [-1, 0, 2, "a2.2a."],
  waveF1: [-3, -1, 4, ".a2.a.d.a2.da.d2.a2."],
  waveF2: [-5, -2, 4, ".d2.d2.ad.a.d.a.d.a.d2.a.d2."],
  think0: [0, -11, 16, ".14o.o14w2o14w2ow3sw3sw3s2w2ow3sw3sw3s2w2ow3sw3sw3s2w2o14w2o14wo.o2w11o3.owo14.o12."],
  think1: [0, -11, 16, ".14o.o14w2o14w2ow3aw3sw3s2w2ow3aw3sw3s2w2ow3aw3sw3s2w2o14w2o14wo.o2w11o3.owo14.o12."],
  think2: [0, -11, 16, ".14o.o14w2o14w2ow3aw3aw3s2w2ow3aw3aw3s2w2ow3aw3aw3s2w2o14w2o14wo.o2w11o3.owo14.o12."],
  think3: [0, -11, 16, ".14o.o14w2o14w2ow3aw3aw3a2w2ow3aw3aw3a2w2ow3aw3aw3a2w2o14w2o14wo.o2w11o3.owo14.o12."],
  talk0: [0, -11, 16, ".14o.o14w2ow10a3w2ow10a3w2o14w2ow6s7w2ow6s7w2o14wo.o2w11o3.owo14.o12."],
  talk1: [0, -11, 16, ".14o.o14w2ow7a6w2ow7a6w2o14w2ow11s2w2ow11s2w2o14wo.o2w11o3.owo14.o12."],
  talk2: [0, -11, 16, ".14o.o14w2ow11a2w2ow11a2w2o14w2ow4s9w2ow4s9w2o14wo.o2w11o3.owo14.o12."],
  spark0: [0, 0, 1, "w"],
  spark1: [-1, -1, 3, ".a.awa.a."],
  spark2: [-2, -2, 5, "2.a4.a2.2aw2a2.a4.a2."],
  spark3: [-1, -1, 3, ".d.d.d.d."],
  q: [0, -15, 12, ".10o.o3w4d3w2o2w2d2w2d2w2o2w2d2w2d2w2o6w2d2w2o5w2d3w2o4w2d4w2o4w2d4w2o10w2o4w2d4w2o4w2d4w2o10wo.o2w7o3.owo10.o8."],
};
