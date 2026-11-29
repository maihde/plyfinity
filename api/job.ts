import Ajv from 'ajv'
import { isScalar, parseDocument, stringify, visit } from 'yaml'
import schema from '../engine/contract/cut-job-v1.schema.json'
import wallboardSchema from '../engine/contract/wallboard-cut-job-v1.schema.json'
import wallboardBatchSchema from '../engine/contract/wallboard-cut-job-v2.schema.json'
import { dividerLayoutFits, isOutputEnabled, MAX_TRAYS, PITCH, type CutJob } from '../shared/job'
import { wallboardFitIssue, type WallboardCutJob } from '../shared/wallboard'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public partId?: string) { super(message) }
}

const ajv = new Ajv()
const validator = ajv.compile<CutJob>(schema)
const wallboardValidator = ajv.compile<WallboardCutJob>(wallboardSchema)
const wallboardBatchValidator = ajv.compile<WallboardCutJob>(wallboardBatchSchema)
const scalarNumber = /^-?(0|[1-9][0-9]*)(\.[0-9]+([eE][+-]?[0-9]+)?|[eE][+-]?[0-9]+)?$/

function parseYaml(body: Buffer): unknown {
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(body)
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
    throw new ApiError(400, 'invalid_yaml', 'Use a single YAML document with unique keys and plain values.')
  }
}

export function parseJob(body: Buffer): CutJob {
  const value = parseYaml(body)
  if (!validator(value)) {
    const problem = validator.errors?.[0]
    throw new ApiError(422, 'invalid_dimensions', `Invalid job field ${problem?.instancePath || 'job'}: ${problem?.message || 'check its value'}.`)
  }
  const stock = value.stock
  if (Math.min(stock.widthMm, stock.depthMm) - 2 * stock.edgeClearanceMm < 42) {
    throw new ApiError(422, 'invalid_dimensions', 'Edge clearance must leave at least 42 mm in both sheet dimensions.')
  }
  const ids = new Set<string>()
  let baseplates = 0
  let trays = 0
  let cells = 0
  for (const base of value.bases) {
    const width = Math.floor(base.widthMm / PITCH)
    const depth = Math.floor(base.depthMm / PITCH)
    if (isOutputEnabled(base)) {
      baseplates++
      cells += width * depth
    }
    for (const { id } of [base, ...base.trays]) {
      if (ids.has(id)) throw new ApiError(422, 'invalid_dimensions', `Duplicate part ID ${id}.`, id)
      ids.add(id)
    }
    for (const tray of base.trays) {
      if (!isOutputEnabled(tray)) continue
      trays++
      cells += tray.widthCells * tray.depthCells
      if (!(tray.widthCells <= width && tray.depthCells <= depth) && !(tray.depthCells <= width && tray.widthCells <= depth)) {
        throw new ApiError(422, 'invalid_dimensions', `Tray ${tray.id} is larger than its drawer grid.`, tray.id)
      }
      if (!dividerLayoutFits(tray, stock)) {
        throw new ApiError(422, 'invalid_dimensions', `Reduce the divider columns or rows for tray ${tray.id}. The compartments are too narrow for this stock.`, tray.id)
      }
    }
  }
  if (!baseplates && !trays) throw new ApiError(422, 'empty_job', 'Turn on Output for at least one baseplate or tray.')
  if (trays > MAX_TRAYS || cells > 1800) throw new ApiError(413, 'job_too_large', 'A job supports up to 48 trays and 1,800 base and tray cells.')
  return value
}

export function parseWallboardJob(body: Buffer): WallboardCutJob {
  const value = parseYaml(body)
  const batch = value !== null && typeof value === 'object' && 'version' in value && value.version === 2
  const validate = batch ? wallboardBatchValidator : wallboardValidator
  if (!validate(value)) {
    const issue = validate.errors?.[0]
    throw new ApiError(422, 'invalid_dimensions', `Invalid job field ${issue?.instancePath || 'job'}: ${issue?.message || 'check its value'}.`)
  }
  const ids = new Set<string>()
  for (const board of value.version === 2 ? value.boards : [value.board]) {
    if (ids.has(board.id)) throw new ApiError(422, 'invalid_dimensions', `Duplicate board ID ${board.id}.`, board.id)
    ids.add(board.id)
    const issue = wallboardFitIssue(board, value.stock)
    if (issue) throw new ApiError(422, 'oversized_part', `Board ${board.id}. ${issue}`, `${board.id}-back-panel`)
  }
  return value
}

export function engineYaml(job: CutJob | WallboardCutJob) {
  return stringify(job, { sortMapEntries: true, aliasDuplicateObjects: false })
}
