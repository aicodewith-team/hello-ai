import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// Exercise the checked-in query logic in memory. This is a small dialect
// adapter for fixtures, not a HogQL parser or a connection to an analytics API.
const day = 86_400_000
export const start = Date.parse('2026-12-01T00:00:00+08:00')

export function report(name, events, now = start + 14 * day) {
  const db = new DatabaseSync(':memory:')
  try {
    db.function('toDateTime', (value, zone) => {
      if (zone !== 'Asia/Shanghai') throw Error('unexpected zone')
      return Date.parse(String(value).replace(' ', 'T') + '+08:00')
    })
    db.function('now', () => now)
    db.function('addDays', (at, days) => Number(at) + Number(days) * day)
    db.function('toString', value => value == null ? null : String(value))
    db.function('toFloat', value => value == null ? null : Number(value))
    db.function('JSONHas', (json, field) => Number(Object.hasOwn(JSON.parse(String(json)), String(field))))
    db.aggregate('medianExact', {
      start: '',
      step: (state, value) => value == null ? state : state + String(value) + ',',
      result(state) {
        if (!state) return null
        const values = String(state).slice(0, -1).split(',').map(Number).sort((a, b) => a - b)
        return values[Math.floor(values.length / 2)]
      }
    })
    db.exec('CREATE TABLE events (event TEXT, distinct_id TEXT, uuid TEXT, timestamp INTEGER, properties TEXT)')
    const insert = db.prepare('INSERT INTO events VALUES (?,?,?,?,?)')
    for (const { event, distinct_id, uuid, timestamp, properties } of events) {
      insert.run(event, distinct_id, uuid, timestamp, JSON.stringify(properties))
    }
    const sql = readFileSync(new URL(name + '.sql', import.meta.url), 'utf8')
      .replace(/properties\.([\w$]+)/g, "json_extract(properties, '$.$1')")
    return db.prepare(sql).all().map(row => ({ ...row }))
  } finally {
    db.close()
  }
}
