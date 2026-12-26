// address.ts — every piece of the library has an address that one can keep, send to somebody, and open again:
// /?piece=5300478, and /?piece=elise for a piece that is written by hand (hand.js).

export type PieceId = number | string;

/**
 * The piece that the address asks for, null when it asks for none. What cannot be a piece is asked for as well: the
 * library then says that it has none like that, and the visitor hears of it.
 */
export function pieceIn(search: string): PieceId | null {
  const asked = new URLSearchParams(search).get('piece')?.trim().toLowerCase();
  if (!asked) return null;
  return /^[1-9]\d{0,14}$/.test(asked) ? Number(asked) : asked;
}

/** The address of a piece on the page with this path. */
export const addressOf = (id: PieceId, path = '/'): string => `${path}?piece=${encodeURIComponent(id)}`;

/** What stands on the tab of the browser, and in its history. */
export const tabTitle = (piece: { title: string; by: string }): string => `${piece.title} by ${piece.by} | Restrudel`;

/** The name by which the drawing, the player and the small figures know a piece. As a word: music.js adds to it. */
export const nameOf = (id: PieceId): string => (typeof id === 'number' ? `piece${id}` : id);
