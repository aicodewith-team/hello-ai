import { createHash } from 'node:crypto'
import { bvidPattern } from './registry.mts'

const campaign = {
  utm_source: 'bilibili',
  utm_medium: 'video',
  utm_campaign: 'hello_ai_novice'
}
export const fields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const
export type Mapping = typeof campaign & { code: string; utm_content: string }

// Offline candidate only. Neither lesson metadata nor the original URL is an input.
export function videoCodeCandidate(bvid: string): Mapping {
  if (typeof bvid !== 'string' || !bvidPattern.test(bvid)) throw new Error('请核对完整 BV 号。')
  const digest = createHash('sha256').update('bilibili:' + bvid, 'utf8').digest('hex').slice(0, 20)
  return { code: 'bili_' + digest, ...campaign, utm_content: 'novice_' + digest }
}

// Pass the complete reviewed list, including aliases. Missing input is never an empty list.
export function readVideoBindings(input: unknown) {
  const invalid = () => new Error('短码绑定未经核验、格式无效或存在冲突，请人工核对。')
  if (!Array.isArray(input)) throw invalid()
  const codes = new Set<string>()
  const bindings = new Map<string, { primary?: Mapping; aliases: Mapping[] }>()
  const allowed = new Set(['bvid', 'verified', 'primary', 'code', ...fields])
  for (const row of input) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        Object.keys(row).length !== allowed.size || Object.keys(row).some(k => !allowed.has(k)) ||
        row.verified !== true || typeof row.primary !== 'boolean') throw invalid()
    const { bvid, code, utm_content } = row
    const candidate = videoCodeCandidate(bvid)
    if (typeof code !== 'string' || !/^[a-z0-9_-]{2,32}$/.test(code) || codes.has(code) ||
        typeof utm_content !== 'string' || row.utm_source !== campaign.utm_source ||
        row.utm_medium !== campaign.utm_medium || row.utm_campaign !== campaign.utm_campaign) {
      throw invalid()
    }
    // A code in the new namespace can never claim the legacy notes exemption.
    if (/^bili_[0-9a-f]{20}$/.test(code)
      ? code !== candidate.code || utm_content !== candidate.utm_content
      : !/^novice_[0-9]{3,6}$/.test(utm_content)) throw invalid()
    codes.add(code)
    const group = bindings.get(bvid) ?? { aliases: [] }
    const mapping = { code, ...campaign, utm_content }
    if (row.primary) {
      if (group.primary) throw invalid()
      group.primary = mapping
    } else {
      group.aliases.push(mapping)
    }
    bindings.set(bvid, group)
  }
  for (const group of bindings.values()) {
    if (!group.primary) throw invalid()
  }
  return bindings
}
