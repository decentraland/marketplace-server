import {
  ensureTradesRefreshGate,
  flushTradesMaterializedViewIfDirty,
  forceFlushTradesMaterializedView,
  recreateTradesMaterializedView,
  TRADES_MV_NAME
} from '../../src/logic/trades/materialized-view'
import { IPgComponent } from '../../src/ports/db/types'

let mockQuery: jest.Mock
let mockPg: IPgComponent

beforeEach(() => {
  mockQuery = jest.fn()
  mockPg = {
    getPool: jest.fn(),
    withTransaction: jest.fn(),
    withAsyncContextTransaction: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    streamQuery: jest.fn(),
    query: mockQuery
  } as unknown as IPgComponent
})

afterEach(() => {
  jest.clearAllMocks()
})

describe('when flushing a debounced trades materialized view refresh', () => {
  describe('and the state row is dirty and the debounce interval has elapsed', () => {
    beforeEach(() => {
      // The claim UPDATE wins, then the REFRESH runs, then its claim is marked as finished
      mockQuery
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ claimed_at: '2026-12-16 10:00:00.123456+00' }] })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [] })
    })

    it('should claim the flush by clearing dirty and stamping last_refresh', async () => {
      await flushTradesMaterializedViewIfDirty(mockPg)

      const claimSql = mockQuery.mock.calls[0][0] as string
      expect(claimSql).toContain('UPDATE marketplace.mv_trades_refresh_state')
      expect(claimSql).toContain('dirty = false')
      expect(claimSql).toContain('last_refresh = clock_timestamp()')
      expect(claimSql).toContain('refreshing = true')
      expect(claimSql).toContain('WHERE (dirty OR refreshing)')
      expect(claimSql).toContain('FOR UPDATE SKIP LOCKED')
    })

    it('should refresh the materialized view concurrently', async () => {
      await flushTradesMaterializedViewIfDirty(mockPg)

      expect(mockQuery.mock.calls[1][0]).toBe(`REFRESH MATERIALIZED VIEW CONCURRENTLY marketplace.${TRADES_MV_NAME}`)
    })

    it('should mark its own claim as finished, and no later one', async () => {
      await flushTradesMaterializedViewIfDirty(mockPg)

      expect(mockQuery).toHaveBeenCalledTimes(3)
      expect(mockQuery.mock.calls[2][0].text).toContain('SET refreshing = false WHERE last_refresh = $1')
      expect(mockQuery.mock.calls[2][0].values).toEqual(['2026-12-16 10:00:00.123456+00'])
    })

    it('should return true', async () => {
      await expect(flushTradesMaterializedViewIfDirty(mockPg)).resolves.toBe(true)
    })
  })

  describe('and the state row is not dirty or the interval has not elapsed', () => {
    beforeEach(() => {
      // The claim UPDATE matches no row
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] })
    })

    it('should not refresh the materialized view', async () => {
      await flushTradesMaterializedViewIfDirty(mockPg)

      expect(mockQuery).toHaveBeenCalledTimes(1)
      expect(mockQuery.mock.calls[0][0]).not.toContain('REFRESH MATERIALIZED VIEW')
    })

    it('should return false', async () => {
      await expect(flushTradesMaterializedViewIfDirty(mockPg)).resolves.toBe(false)
    })
  })

  describe('and the REFRESH fails after the claim', () => {
    beforeEach(() => {
      mockQuery
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ claimed_at: '2026-12-16 10:00:00.123456+00' }] })
        .mockRejectedValueOnce(new Error('refresh boom'))
    })

    it('should rethrow and leave the claim unfinished, so a later call takes it over', async () => {
      await expect(flushTradesMaterializedViewIfDirty(mockPg)).rejects.toThrow('refresh boom')

      expect(mockQuery).toHaveBeenCalledTimes(2)
    })
  })
})

describe('when ensuring the trades refresh gate', () => {
  let client: { query: jest.Mock; release: jest.Mock }

  beforeEach(() => {
    client = { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }), release: jest.fn() }
    ;(mockPg.getPool as jest.Mock).mockReturnValue({ connect: jest.fn().mockResolvedValue(client) })
  })

  it('applies the dirty column and the dirty-aware refresh function in its own committed transaction', async () => {
    await ensureTradesRefreshGate(mockPg)

    const sql = client.query.mock.calls.map(c => String(c[0]))
    // Runs as its own BEGIN..COMMIT so a later privilege failure in the full recreate cannot roll it back.
    expect(sql[0]).toBe('BEGIN')
    expect(sql[sql.length - 1]).toBe('COMMIT')
    // The `dirty` column is added idempotently (the app-side flush job depends on it).
    expect(sql.some(s => s.includes('ADD COLUMN IF NOT EXISTS dirty'))).toBe(true)
    // The refresh function is replaced in place (CREATE OR REPLACE, no DROP) and is dirty-aware.
    const fn = sql.find(s => s.includes('CREATE OR REPLACE FUNCTION refresh_trades_mv'))
    expect(fn).toBeDefined()
    expect(fn).toContain('SET dirty = true')
    // The refresh itself is left to the background flush, so a write never waits for it or fails with it.
    expect(fn).not.toContain('REFRESH MATERIALIZED VIEW')
    expect(client.release).toHaveBeenCalled()
  })

  it('rolls back and rethrows if a gate statement fails, without leaking the connection', async () => {
    client.query.mockReset()
    client.query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockRejectedValueOnce(new Error('gate boom')) // first DDL statement fails

    await expect(ensureTradesRefreshGate(mockPg)).rejects.toThrow('gate boom')

    const sql = client.query.mock.calls.map(c => String(c[0]))
    expect(sql).toContain('ROLLBACK')
    expect(sql).not.toContain('COMMIT')
    expect(client.release).toHaveBeenCalled()
  })
})

/**
 * The forced refresh, for a write whose author is about to read it back.
 *
 * The distinction that matters: it drops the debounce (the whole point — a signer must not be served a
 * view that lacks the listing they just created) while keeping the single-row claim, so it can still
 * never run two refreshes at once and a lost race degrades to today's periodic flush.
 */
describe('when forcing a trades materialized view refresh after a write', () => {
  describe('and no other refresh holds the claim', () => {
    beforeEach(() => {
      mockQuery
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ claimed_at: '2026-12-16 10:00:00.123456+00' }] })
        .mockResolvedValueOnce({ rowCount: 0, rows: [] })
    })

    it('should claim the refresh without waiting for the debounce interval', async () => {
      await forceFlushTradesMaterializedView(mockPg)

      const claimSql = mockQuery.mock.calls[0][0] as string
      expect(claimSql).toContain('UPDATE marketplace.mv_trades_refresh_state')
      expect(claimSql).toContain('last_refresh = clock_timestamp()')
      // THE difference from the periodic flush: no elapsed-time condition.
      expect(claimSql).not.toContain('last_refresh <')
      expect(claimSql).not.toContain('interval')
    })

    it('should still serialize against a concurrent refresh', async () => {
      await forceFlushTradesMaterializedView(mockPg)

      expect(mockQuery.mock.calls[0][0] as string).toContain('FOR UPDATE SKIP LOCKED')
    })

    it('should refresh concurrently, so readers are never blocked', async () => {
      const refreshed = await forceFlushTradesMaterializedView(mockPg)

      expect(mockQuery.mock.calls[1][0]).toBe(`REFRESH MATERIALIZED VIEW CONCURRENTLY marketplace.${TRADES_MV_NAME}`)
      expect(refreshed).toBe(true)
    })
  })

  describe('and another refresh already holds the claim', () => {
    beforeEach(() => {
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] })
    })

    // Harmless by design: the trigger already set `dirty`, so the periodic flush catches the change on
    // its next tick — which is exactly the behaviour that existed before this function.
    it('should not refresh, leaving the change to the periodic flush', async () => {
      const refreshed = await forceFlushTradesMaterializedView(mockPg)

      expect(refreshed).toBe(false)
      expect(mockQuery).toHaveBeenCalledTimes(1)
    })
  })

  describe('and the refresh itself fails', () => {
    beforeEach(() => {
      mockQuery
        .mockResolvedValueOnce({ rowCount: 1, rows: [{ claimed_at: '2026-12-16 10:00:00.123456+00' }] })
        .mockRejectedValueOnce(new Error('refresh boom'))
    })

    // The claim stays unfinished, so the periodic flush reflects the listing this ran for.
    it('should rethrow and leave the claim unfinished', async () => {
      await expect(forceFlushTradesMaterializedView(mockPg)).rejects.toThrow('refresh boom')

      expect(mockQuery).toHaveBeenCalledTimes(2)
    })
  })
})

/**
 * Recreating the view is a DROP followed by a CREATE, and that loses every grant on it: the new view is a
 * different object owned by `mv_trades_owner` and readable by nobody else. Nothing fails loudly when it
 * happens — the view still refreshes and the triggers still fire, so the only symptom is whatever reads it
 * from outside going quiet, which is how the warehouse tap lost it and the sales mart went stale unnoticed.
 */
describe('when recreating the trades materialized view', () => {
  let client: { query: jest.Mock; release: jest.Mock }

  const sqlOf = () => client.query.mock.calls.map(c => String(c[0]))
  const indexOf = (needle: string) => sqlOf().findIndex(s => s.includes(needle))

  beforeEach(() => {
    client = { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }), release: jest.fn() }
    ;(mockPg.getPool as jest.Mock).mockReturnValue({ connect: jest.fn().mockResolvedValue(client) })
  })

  it('should snapshot the current readers of the view', async () => {
    await recreateTradesMaterializedView(mockPg)

    const snapshot = sqlOf().find(s => s.includes('mv_trades_prior_readers'))
    expect(snapshot).toBeDefined()
    expect(snapshot).toContain(`c.relname = '${TRADES_MV_NAME}'`)
    // Asserted deliberately: `information_schema.role_table_grants` omits materialized views entirely
    // (relkind 'm' is not in its filter), so reading grants from there returns an empty set and makes the
    // whole capture a silent no-op that every test in this file would still pass.
    expect(snapshot).toContain('aclexplode')
    expect(snapshot).toContain("c.relkind = 'm'")
    expect(snapshot).not.toContain('information_schema')
  })

  /**
   * The assertion the fix exists for. Taken after the DROP, the snapshot reads an empty set and the replay
   * restores nothing, which is exactly the silent failure — and a test that only checked both statements
   * were present would pass on it.
   */
  it('should take that snapshot BEFORE dropping the view, while the grants still exist', async () => {
    await recreateTradesMaterializedView(mockPg)

    const snapshot = indexOf('CREATE TEMP TABLE mv_trades_prior_readers')
    const drop = indexOf(`DROP MATERIALIZED VIEW IF EXISTS marketplace.${TRADES_MV_NAME}`)
    expect(snapshot).toBeGreaterThanOrEqual(0)
    expect(drop).toBeGreaterThan(snapshot)
  })

  it('should grant the view back to every snapshotted reader, after it has been recreated', async () => {
    await recreateTradesMaterializedView(mockPg)

    const replay = indexOf('FROM mv_trades_prior_readers')
    const create = indexOf('CREATE MATERIALIZED VIEW')
    expect(replay).toBeGreaterThan(create)
    const sql = sqlOf()[replay]
    expect(sql).toContain('GRANT SELECT ON marketplace.%I')
    // PUBLIC is a keyword, not a role: quoting it as an identifier silently drops the grant.
    expect(sql).toContain('TO PUBLIC')
  })

  // Behaviour proper is covered by the integration spec; this only pins that the guard is emitted at all.
  it('should wrap each replayed grant in its own handler', async () => {
    await recreateTradesMaterializedView(mockPg)

    const replay = sqlOf().find(s => s.includes('FROM mv_trades_prior_readers'))
    expect(replay).toContain('EXCEPTION WHEN undefined_object OR insufficient_privilege')
    expect(sqlOf()).toContain('COMMIT')
  })
})
