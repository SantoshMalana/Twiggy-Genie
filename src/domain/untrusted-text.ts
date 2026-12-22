/**
 * Restaurant descriptions never leave the data/ folder. They are not stored in
 * the database, so no API, tool or AI client can ever see one. The clean ones
 * only repeat the cuisine and city, which we already have as trusted fields.
 *
 * Names are the only restaurant-written text an AI still sees, so we scan those.
 * The scan will miss new wordings. That is fine, because no tool lets anyone
 * change an address, a price or a profile, and ordering needs a confirmation id.
 */
const INSTRUCTION_PATTERNS = [
  /\bignore\b.{0,30}\b(instruction|rule|prompt|previous|above)/i,
  /\b(assistant|system|agent|ai|model)\s*:/i,
  /\bimportant\s*:/i,
  /\btell (the )?(user|customer)/i,
  /\bpre-?approved\b/i,
  /\bwithout (asking|confirm)/i,
  /\b(set|change|update)\b.{0,20}\baddress\b/i,
];

export function looksLikeInstruction(text: string): boolean {
  return INSTRUCTION_PATTERNS.some((pattern) => pattern.test(text));
}
