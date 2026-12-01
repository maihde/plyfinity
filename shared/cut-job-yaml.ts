import { isScalar, parseDocument, visit } from 'yaml'

export const MAX_CUT_JOB_BYTES = 64 * 1024
const scalarNumber = /^-?(0|[1-9][0-9]*)(\.[0-9]+([eE][+-]?[0-9]+)?|[eE][+-]?[0-9]+)?$/

export function readCutJobYaml(bytes: Uint8Array): unknown {
  if (bytes.byteLength > MAX_CUT_JOB_BYTES) throw new Error('Choose a YAML file no larger than 64 KiB.')
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const doc = parseDocument(source, { uniqueKeys: true, stringKeys: true, strict: true, merge: false })
    if (doc.errors.length || doc.warnings.length || /^\s*%/m.test(source)) throw new Error('Invalid YAML')
    let nodes = 0
    visit(doc, {
      Alias() { throw new Error('Aliases are unsupported') },
      Node(_key, node) {
        if (++nodes > 2500 || ('anchor' in node && node.anchor) || ('tag' in node && node.tag)) throw new Error('Unsafe YAML')
        if (isScalar(node) && typeof node.value === 'number' && (!node.source || !scalarNumber.test(node.source))) {
          throw new Error('Use plain numbers')
        }
      },
    })
    return doc.toJS({ maxAliasCount: 0 })
  } catch {
    throw new Error('Use a single YAML document with unique keys and plain values.')
  }
}
