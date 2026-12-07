/**
 * The counter for missed prizes. For one day after a race closes, any citizen may buy a prize offered in it for a
 * whole day's stipend. There is no contract call: the citizen pays the Town Hall at a W address whose number names
 * the prize, and the register reads that number. The payment counts toward no race and is never paid out.
 *
 * Politician numbers stay below 1000, so the numbers from SHOP_BASE up are free to mean "day, then politician".
 */
export const SHOP_BASE = 1_000_000_000;

/** The number on the end of the Town Hall's address that means "the prize politician `p` offered on day `cycle`". */
export const shopNumber = (cycle: number, politician: number) => SHOP_BASE + cycle * 1000 + politician;

/** Which prize a number names, or null when it is not a counter number. */
export function shopItem(n: number): { cycle: number; politician: number } | null {
  if (!Number.isSafeInteger(n) || n < SHOP_BASE) return null;
  return { cycle: Math.floor((n - SHOP_BASE) / 1000), politician: (n - SHOP_BASE) % 1000 };
}

/** The drop id of a bought prize, as the plot record names it. */
export const boughtId = (cycle: number, ministry: number, politician: number) => `${cycle}:${ministry}:${politician}:bought`;
