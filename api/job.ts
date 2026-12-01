import Ajv from 'ajv'
import { stringify } from 'yaml'
import schema from '../engine/contract/cut-job-v1.schema.json'
import { readCutJobYaml } from '../shared/cut-job-yaml'
import { dividerLayoutFits, isOutputEnabled, MAX_TRAYS, PITCH, type CutJob } from '../shared/job'
import { wallboardFitIssue, wallboardsIn, type WallboardCutJob } from '../shared/wallboard'
import { InvalidWallboardJob, validateWallboardJob } from '../shared/wallboard-contract'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public partId?: string) { super(message) }
}

const validator = new Ajv().compile<CutJob>(schema)

function parseYaml(body: Buffer): unknown {
  try {
    return readCutJobYaml(body)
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
  let job: WallboardCutJob
  try {
    job = validateWallboardJob(parseYaml(body))
  } catch (error) {
    if (error instanceof InvalidWallboardJob) throw new ApiError(422, 'invalid_dimensions', error.message, error.partId)
    throw error
  }
  for (const board of wallboardsIn(job)) {
    const issue = wallboardFitIssue(board, job.stock)
    if (issue) throw new ApiError(422, 'oversized_part', `Board ${board.id}. ${issue}`, `${board.id}-back-panel`)
  }
  return job
}

export function engineYaml(job: CutJob | WallboardCutJob) {
  return stringify(job, { sortMapEntries: true, aliasDuplicateObjects: false })
}
