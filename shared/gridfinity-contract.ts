import Ajv from 'ajv'
import schema from '../engine/contract/cut-job-v1.schema.json'
import type { CutJob } from './job'

const validate = new Ajv().compile<CutJob>(schema)

export class InvalidGridfinityJob extends Error {
  constructor(message: string, public partId?: string) { super(message) }
}

export function validateGridfinityJob(value: unknown): CutJob {
  if (!validate(value)) {
    const problem = validate.errors?.[0]
    throw new InvalidGridfinityJob(`Invalid job field ${problem?.instancePath || 'job'}: ${problem?.message || 'check its value'}.`)
  }
  const ids = new Set<string>()
  for (const base of value.bases) {
    for (const { id } of [base, ...base.trays]) {
      if (ids.has(id)) throw new InvalidGridfinityJob(`Duplicate part ID ${id}.`, id)
      ids.add(id)
    }
  }
  return value
}
