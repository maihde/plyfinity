import { stringify } from 'yaml'
import { readCutJobYaml } from '../shared/cut-job-yaml'
import { InvalidGridfinityJob, validateGridfinityJob } from '../shared/gridfinity-contract'
import { dividerLayoutFits, isOutputEnabled, MAX_TRAYS, PITCH, type CutJob } from '../shared/job'
import { wallboardFitIssue, wallboardGridIssue, wallboardsIn, type WallboardCutJob } from '../shared/wallboard'
import { InvalidWallboardJob, validateWallboardJob } from '../shared/wallboard-contract'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public partId?: string) { super(message) }
}

function parseYaml(body: Buffer): unknown {
  try {
    return readCutJobYaml(body)
  } catch {
    throw new ApiError(400, 'invalid_yaml', 'Use a single YAML document with unique keys and plain values.')
  }
}

export function parseJob(body: Buffer): CutJob {
  let job: CutJob
  try {
    job = validateGridfinityJob(parseYaml(body))
  } catch (error) {
    if (error instanceof InvalidGridfinityJob) throw new ApiError(422, 'invalid_dimensions', error.message, error.partId)
    throw error
  }
  const stock = job.stock
  if (Math.min(stock.widthMm, stock.depthMm) - 2 * stock.edgeClearanceMm < 42) {
    throw new ApiError(422, 'invalid_dimensions', 'Edge clearance must leave at least 42 mm in both sheet dimensions.')
  }
  let baseplates = 0
  let trays = 0
  let cells = 0
  for (const base of job.bases) {
    const width = Math.floor(base.widthMm / PITCH)
    const depth = Math.floor(base.depthMm / PITCH)
    if (isOutputEnabled(base)) {
      baseplates++
      cells += width * depth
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
  return job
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
    const gridIssue = wallboardGridIssue(board, job.stock)
    if (gridIssue) throw new ApiError(422, 'invalid_dimensions', `Board ${board.id}. ${gridIssue}`, board.id)
    const issue = wallboardFitIssue(board, job.stock)
    if (issue) throw new ApiError(422, 'oversized_part', `Board ${board.id}. ${issue.message}`, `${board.id}-${issue.role}`)
  }
  return job
}

export function engineYaml(job: CutJob | WallboardCutJob) {
  return stringify(job, { sortMapEntries: true, aliasDuplicateObjects: false })
}
