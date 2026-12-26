// What the list shows: one state, one reason, what a search finds, or any of these together.
export const ALL = Object.freeze({ kind: "", reason: "", words: "" });
export const isFlagged = ({ kind }) => kind === "stop" || kind === "check";

/** A row has a `kind`, the main reason `why`, and the `text` a search looks through. */
export function matches(row, { kind, reason, words }) {
  const sought = words.trim().toLowerCase();
  return (!kind || row.kind === kind) && (!reason || (isFlagged(row) && row.why === reason)) && row.text.toLowerCase().includes(sought);
}
/** The list never hides what was just opened. */
export const keepShown = (filter, row) => (!row || matches(row, filter) ? filter : ALL);
/** Lets go of a state or a reason that nothing belongs to any more. */
export const tidy = (filter, rows) => (rows.some((row) => matches(row, { ...filter, words: "" })) ? filter : { ...ALL, words: filter.words });
