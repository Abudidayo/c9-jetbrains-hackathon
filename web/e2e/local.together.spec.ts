import { workTogetherTest } from "./support/together";

// An invented game no other local check opens: they share one service, and clear the saved work of theirs.
workTogetherTest("ex2-others.1.ascent", { hosted: false });
