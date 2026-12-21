import { formatValue } from "./economy";

/**
 * What each gun costs in the buy menu, from Riot's own list (https://valorant-api.com/v1/weapons, `shopData.cost`, game
 * version 13.11, the list the service names guns from). A fixed game table: a price is never read from match data, and
 * a gun that is not on it shows no price.
 */
const prices: Readonly<Record<string, number>> = {
  classic: 0,
  shorty: 300,
  frenzy: 450,
  ghost: 500,
  bandit: 600,
  sheriff: 800,
  stinger: 1_100,
  spectre: 1_600,
  bucky: 850,
  judge: 1_850,
  bulldog: 2_050,
  guardian: 2_250,
  phantom: 2_900,
  vandal: 2_900,
  warden: 2_900,
  marshal: 950,
  outlaw: 2_400,
  operator: 4_700,
  ares: 1_600,
  odin: 3_200,
};

/** The gun's price, or undefined for a gun the table does not list. */
export function gunPrice(name: string): number | undefined {
  const key = name.trim().toLowerCase();
  return Object.hasOwn(prices, key) ? prices[key] : undefined;
}

/** The price as the board writes it: "Free" for the Classic, otherwise the credits, as "2,900". */
export function gunPriceText(price: number) {
  return price === 0 ? "Free" : formatValue(price);
}
