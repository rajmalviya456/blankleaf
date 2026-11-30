/**
 * A file's text, in whichever encoding it was saved. Most files are UTF-8, but Windows tools
 * still write UTF-16 marked with a byte order mark (PowerShell 5.1's `>`, Excel's "Unicode
 * Text", .reg exports), and older programs Windows-1252 ("ANSI"), which is rarely valid UTF-8.
 */
const MARKED: [encoding: string, bom: number[]][] = [
  ['utf-8', [0xef, 0xbb, 0xbf]],
  ['utf-16le', [0xff, 0xfe]],
  ['utf-16be', [0xfe, 0xff]],
]

export async function decodeText(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const marked = MARKED.find(([, bom]) => bom.every((b, i) => bytes[i] === b))
  // The decoder drops the byte order mark itself.
  if (marked) return new TextDecoder(marked[0]).decode(bytes)
  try {
    // All of it is UTF-8, even a � the file itself holds.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Some bytes aren't: which encoding is it, then?
  }
  const utf8 = new TextDecoder('utf-8').decode(bytes)
  return mostlyUtf8(utf8) ? utf8 : new TextDecoder('windows-1252').decode(bytes)
}

/**
 * Whether text read as UTF-8 is a UTF-8 file with a stray byte or a character cut off at the
 * end (keep it, losing only those bytes), or an older Windows file. In UTF-8, damage is a place
 * or two while its other accented letters, dashes and emoji read fine. In Windows-1252 nearly
 * every accented letter fails, and only by chance does a letter and the punctuation after it
 * make a valid UTF-8 character ("ß“" reads as "ߓ", "É»" as "ɻ"). So it's UTF-8 if at least as
 * many characters read as failed.
 */
function mostlyUtf8(text: string): boolean {
  let failed = 0
  let read = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 0xfffd) failed++
    // An emoji is two UTF-16 units: count it once.
    else if (c >= 0x80 && (c < 0xdc00 || c > 0xdfff)) read++
  }
  return read >= failed
}
