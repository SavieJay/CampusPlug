/**
 * Does the name on an ID record belong to the person who gave it (DECISIONS D65)? Records hold full legal
 * names ("ADEBAYO OLUWASEUN JOHNSON"); people sign up with what they're called ("Seun Johnson"). So the
 * check is: at least two words in common (one if either name is a single word), ignoring case, accents,
 * punctuation and order. Nicknames ("Seun" for "Oluwaseun") don't count; those go to an admin.
 */
export function nameWords(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((w) => w.length >= 2);
}

export function namesMatch(given: string, onRecord: string): boolean {
  const a = new Set(nameWords(given));
  const b = new Set(nameWords(onRecord));
  if (a.size === 0 || b.size === 0) return false;
  const shared = [...a].filter((w) => b.has(w)).length;
  return shared >= Math.min(2, a.size, b.size);
}
