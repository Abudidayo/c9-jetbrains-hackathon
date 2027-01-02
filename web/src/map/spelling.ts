/** Names are matched as the service matches them: lower case, letters and digits only ("KAY/O" and "kayo"). */
export const spellingKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Whether two recorded texts are spellings of one name. A name with no letter or digit to go by matches only itself. */
export const sameSpelling = (a: string, b: string) => a === b || (spellingKey(a) !== "" && spellingKey(a) === spellingKey(b));
