// Titles that come before a name and should not be used as the first name in greetings.
const TITLES = /^(capt|captain|dr|prof|mr|mrs|ms|miss|shri|smt|er|lt|cdr|cmdr|col|maj|engr)\.?$/i

/** "Capt. Arvind Menon" → "Arvind"; "Priya Sharma" → "Priya". Falls back to the whole name. */
export function firstName(fullName: string) {
  const words = fullName.trim().split(/\s+/).filter(Boolean)
  return words.find((w) => !TITLES.test(w)) ?? words[0] ?? fullName
}
