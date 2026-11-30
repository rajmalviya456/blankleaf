import { StreamLanguage, type StreamParser } from '@codemirror/language'

/**
 * Minimal log highlighter: timestamps, levels, quoted strings, numbers, URLs. Each one is
 * whole words: not the "ok" in "Took", the 42 in "user42", or a string from the ' in "Can't".
 */
const parser: StreamParser<unknown> = {
  name: 'log',
  token(stream) {
    if (stream.eatSpace()) return null
    // Nothing starts inside a word ("Can't", "build-42").
    if (!/\w/.test(stream.string.charAt(stream.pos - 1))) {
      if (
        stream.match(
          /^\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}([.,]\d+)?)?(Z|[+-]\d{2}:?\d{2})?\]?/,
        )
      )
        return 'meta'
      if (stream.match(/^\[?\d{2}:\d{2}:\d{2}([.,]\d+)?\]?/)) return 'meta'
      if (stream.match(/^(ERROR|ERR|FATAL|CRITICAL|PANIC|EXCEPTION)\b/i)) return 'invalid'
      if (stream.match(/^(WARN|WARNING)\b/i)) return 'keyword'
      if (stream.match(/^(INFO|NOTICE|OK|SUCCESS)\b/i)) return 'atom'
      if (stream.match(/^(DEBUG|TRACE|VERBOSE)\b/i)) return 'comment'
      if (stream.match(/^https?:\/\/\S+/)) return 'link'
      // A quote is a string once it closes on the same line, at the end of a word.
      if (stream.match(/^"([^"\\]|\\.)*"(?!\w)/) || stream.match(/^'([^'\\]|\\.)*'(?!\w)/))
        return 'string'
      if (stream.match(/^-?\d+(\.\d+)?(ms|s|kb|mb|gb|%)?\b/i)) return 'number'
    }
    // The rest of a word goes in one step, so nothing is found inside it.
    if (!stream.match(/^\w+/)) stream.next()
    return null
  },
}

export const logLanguage = StreamLanguage.define(parser)
