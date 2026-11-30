import { history, undo, undoDepth } from '@codemirror/commands'
import { EditorState, EditorSelection } from '@codemirror/state'
import { indentUnit } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { toastStore } from '../../ui/toast'
import { applyTransform, runTransform, TRANSFORMS, type TransformId } from './transforms'

const run = async (id: TransformId, text: string) => TRANSFORMS[id].run(text)

describe('text transforms', () => {
  it('formats and minifies JSON', async () => {
    expect(await run('json.format', '{"a":1,"b":[1,2]}')).toBe(
      '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}',
    )
    expect(await run('json.minify', '{\n  "a": 1\n}')).toBe('{"a":1}')
  })

  it('says what is wrong with invalid JSON', async () => {
    await expect(run('json.format', '{a:1}')).rejects.toThrow(/^Not valid JSON/)
  })

  it('Format and Minify JSON keep every key where it was, repeats included', async () => {
    expect(await run('json.format', '{"//":"one","x":1,"//":"two"}')).toBe(
      '{\n  "//": "one",\n  "x": 1,\n  "//": "two"\n}',
    )
    expect(await run('json.minify', '{\n  "2024": [],\n  "2023": {}\n}')).toBe(
      '{"2024":[],"2023":{}}',
    )
    expect(await run('json.format', '{"2024":{"b":true,"a":"\\u00e9"},"2023":null}')).toBe(
      '{\n  "2024": {\n    "b": true,\n    "a": "\\u00e9"\n  },\n  "2023": null\n}',
    )
  })

  it('JSON → YAML keeps the order, and names a key it would have to drop', async () => {
    expect(await run('json.toYaml', '{"2024":"done","2023":"late"}')).toBe(
      '"2024": done\n"2023": late\n',
    )
    await expect(run('json.toYaml', '{"//":"one","x":1,"//":"two"}')).rejects.toThrow(
      'Not changed: the key "//" appears more than once, and YAML keys must be unique.',
    )
    await expect(run('json.toYaml', '[{"a":{"id":1,"id":1}}]')).rejects.toThrow(/key "id"/)
  })

  it('converts JSON to YAML and back', async () => {
    expect(await run('json.toYaml', '{"name":"leaf","tags":["a","b"]}')).toBe(
      'name: leaf\ntags:\n  - a\n  - b\n',
    )
    expect(await run('yaml.toJson', 'name: leaf\ntags:\n  - a\n')).toBe(
      '{\n  "name": "leaf",\n  "tags": [\n    "a"\n  ]\n}',
    )
    await expect(run('yaml.toJson', 'a: [1, 2')).rejects.toThrow(/^Not valid YAML/)
  })

  it('YAML → JSON keeps keys in the order they were written, number-like ones too', async () => {
    expect(await run('yaml.toJson', '2024: new\n2023: old\nname: x\nlist: []\nmap: {}\n')).toBe(
      '{\n  "2024": "new",\n  "2023": "old",\n  "name": "x",\n  "list": [],\n  "map": {}\n}',
    )
    expect(await run('yaml.toJson', '- b: 1\n  a: 2\n')).toBe(
      '[\n  {\n    "b": 1,\n    "a": 2\n  }\n]',
    )
  })

  it('YAML → JSON refuses keys that would clash or can’t be JSON keys', async () => {
    await expect(run('yaml.toJson', '1: number\n"1": text\n')).rejects.toThrow(/both be “1”/)
    await expect(run('yaml.toJson', '? [a, b]\n: pair\n')).rejects.toThrow(/key/)
  })

  it('Base64 round-trips any text, including emoji and accents', async () => {
    const enc = await run('base64.encode', 'héllo 🌿')
    expect(enc).toBe('aMOpbGxvIPCfjL8=')
    expect(await run('base64.decode', enc)).toBe('héllo 🌿')
    expect(await run('base64.decode', 'aMOpbGxvIPCfjL8')).toBe('héllo 🌿') // no padding
    await expect(run('base64.decode', '###')).rejects.toThrow(/^Not valid Base64/)
  })

  it('URL-encodes and decodes', async () => {
    expect(await run('url.encode', 'a b&c=é')).toBe('a%20b%26c%3D%C3%A9')
    expect(await run('url.decode', 'a%20b%26c%3D%C3%A9')).toBe('a b&c=é')
    await expect(run('url.decode', '%E0%A4%A')).rejects.toThrow(/^Not valid URL encoding/)
  })
})

describe('applyTransform', () => {
  const view = (doc: string, sel?: [number, number]) =>
    new EditorView({
      state: EditorState.create({
        doc,
        selection: sel ? EditorSelection.single(sel[0], sel[1]) : undefined,
      }),
    })

  it('transforms the whole note when nothing is selected', async () => {
    const v = view('{"a":1}')
    await applyTransform(v, 'json.format')
    expect(v.state.doc.toString()).toBe('{\n  "a": 1\n}')
  })

  it('formats JSON with the note’s indent width', async () => {
    const v = new EditorView({
      state: EditorState.create({ doc: '{"a":1}', extensions: [indentUnit.of('    ')] }),
    })
    await applyTransform(v, 'json.format')
    expect(v.state.doc.toString()).toBe('{\n    "a": 1\n}')
  })

  it('Format and Minify JSON keep numbers as written, big ones too', async () => {
    expect(await run('json.format', '{"id": 12345678901234567890}')).toBe(
      '{\n  "id": 12345678901234567890\n}',
    )
    expect(await run('json.minify', '[9007199254740993, 1.5e300, 1e400, 1e-400]')).toBe(
      '[9007199254740993,1.5e300,1e400,1e-400]',
    )
  })

  it('refuses JSON → YAML when big numbers would be rounded', async () => {
    await expect(run('json.toYaml', '{"id": 12345678901234567890}')).rejects.toThrow(/too large/)
    await expect(run('json.toYaml', '[9007199254740993]')).rejects.toThrow(/too large/)
    expect(await run('json.toYaml', '[9007199254740991, 1.5e300]')).toBe(
      '- 9007199254740991\n- 1.5e+300\n',
    )
  })

  it('refuses any number that wouldn’t come out exactly as written', async () => {
    await expect(run('yaml.toJson', 'id: 12345678901234567890')).rejects.toThrow(
      'Not changed: 12345678901234567890 is too large to keep exact.',
    )
    await expect(run('yaml.toJson', '12345678901234567890: id')).rejects.toThrow(/too large/)
    await expect(run('yaml.toJson', 'x: 1e400')).rejects.toThrow(/too large/)
    await expect(run('yaml.toJson', 'x: 0.1000000000000000055511')).rejects.toThrow(
      'Not changed: 0.1000000000000000055511 has more digits than can be kept exact.',
    )
    await expect(run('json.toYaml', '[1e-400]')).rejects.toThrow(/more digits/)
    await expect(run('json.toYaml', '{"x": 12345678901234567890.5}')).rejects.toThrow(
      'Not changed: 12345678901234567890.5 is too large to keep exact.',
    )
    await expect(run('json.toYaml', '[1e400]')).rejects.toThrow(/too large/)
    await expect(run('json.toYaml', '[-1e400]')).rejects.toThrow(/too large/)
  })

  it('keeps everyday numbers', async () => {
    expect(await run('json.minify', '[0.1, 3.14, 1e10, -0.5, 1.50, 0]')).toBe(
      '[0.1,3.14,1e10,-0.5,1.50,0]',
    )
    expect(await run('json.toYaml', '[0.1, 1e10, -0.5]')).toBe('- 0.1\n- 10000000000\n- -0.5\n')
    expect(await run('yaml.toJson', 'a: [0.1, 3.14, 1e10, -0.5, 0x1F]')).toBe(
      '{\n  "a": [\n    0.1,\n    3.14,\n    10000000000,\n    -0.5,\n    31\n  ]\n}',
    )
  })

  it('transforms only the selection', async () => {
    const v = view('id: aGk= end', [4, 8])
    await applyTransform(v, 'base64.decode')
    expect(v.state.doc.toString()).toBe('id: hi end')
  })

  it('leaves the cursor before the same character, changing only what differs, in one step', async () => {
    const doc = '{\n"a": 1,\n"b": [1,2]\n}'
    const changed: [number, number][] = []
    const v = new EditorView({
      state: EditorState.create({
        doc,
        selection: EditorSelection.cursor(doc.indexOf('2')),
        extensions: [
          history(),
          EditorView.updateListener.of((u) =>
            u.changes.iterChanges((from, to) => changed.push([from, to])),
          ),
        ],
      }),
    })
    await applyTransform(v, 'json.format')
    const out = v.state.doc.toString()
    expect(out).toBe('{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}')
    expect(v.state.selection.main.head).toBe(out.indexOf('2'))
    // From the first difference ("{\n" stays) to the last ("]\n}" stays).
    expect(changed).toEqual([[2, doc.length - 3]])
    expect(undoDepth(v.state)).toBe(1)
    undo(v)
    expect(v.state.doc.toString()).toBe(doc)
  })

  it('at the end of a line, the cursor stays after the character it followed', async () => {
    const doc = '{\n"a": 1,\n"b": 2\n}'
    const v = view(doc, [doc.indexOf(',') + 1, doc.indexOf(',') + 1])
    await applyTransform(v, 'json.format')
    const out = v.state.doc.toString()
    expect(out).toBe('{\n  "a": 1,\n  "b": 2\n}')
    expect(v.state.selection.main.head).toBe(out.indexOf(',') + 1)
  })

  it('says which tool couldn’t run when its code doesn’t load, and leaves the note', async () => {
    const load = vi
      .spyOn(TRANSFORMS['yaml.toJson'], 'run')
      .mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'))
    const v = view('a: 1')
    await runTransform(v, 'yaml.toJson')
    load.mockRestore()
    expect(toastStore.getState().toasts.at(-1)?.msg).toBe(
      'Couldn’t run YAML → JSON. Check your connection, then try again.',
    )
    expect(v.state.doc.toString()).toBe('a: 1')
    // What's wrong with the text itself is still said as it was.
    await runTransform(view('{a:1}'), 'json.format')
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/^Not valid JSON: /)
  })

  it('a formatted selection stays selected', async () => {
    const doc = 'data = {"a":1} // sample'
    const v = view(doc, [7, 14])
    await applyTransform(v, 'json.format')
    expect(v.state.doc.toString()).toBe('data = {\n  "a": 1\n} // sample')
    expect(v.state.selection.main).toMatchObject({ from: 7, to: 7 + '{\n  "a": 1\n}'.length })
  })
})
