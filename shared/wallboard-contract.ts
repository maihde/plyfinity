import Ajv from 'ajv'
import wallboardSchema from '../engine/contract/wallboard-cut-job-v1.schema.json'
import wallboardBatchSchema from '../engine/contract/wallboard-cut-job-v2.schema.json'
import { wallboardsIn, type WallboardCutJob } from './wallboard'

const ajv = new Ajv()
const wallboardValidator = ajv.compile<WallboardCutJob>(wallboardSchema)
const wallboardBatchValidator = ajv.compile<WallboardCutJob>(wallboardBatchSchema)

export class InvalidWallboardJob extends Error {
  constructor(message: string, public partId?: string) { super(message) }
}

export function validateWallboardJob(value: unknown): WallboardCutJob {
  const batch = value !== null && typeof value === 'object' && 'version' in value && value.version === 2
  const validate = batch ? wallboardBatchValidator : wallboardValidator
  if (!validate(value)) {
    const issue = validate.errors?.[0]
    throw new InvalidWallboardJob(`Invalid job field ${issue?.instancePath || 'job'}: ${issue?.message || 'check its value'}.`)
  }
  const ids = new Set<string>()
  for (const board of wallboardsIn(value)) {
    if (ids.has(board.id)) throw new InvalidWallboardJob(`Duplicate board ID ${board.id}.`, board.id)
    ids.add(board.id)
    const shelves = board.shelves
    if (shelves?.gridfinityLevels?.some(level => level > shelves.count)) {
      throw new InvalidWallboardJob(`Board ${board.id} has a Gridfinity level above its shelf count.`, board.id)
    }
  }
  return value
}
