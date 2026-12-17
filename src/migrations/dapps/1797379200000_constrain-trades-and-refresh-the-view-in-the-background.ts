/* eslint-disable @typescript-eslint/naming-convention */
import { MigrationBuilder } from 'node-pg-migrate'
import { MARKETPLACE_SQUID_SCHEMA } from '../../constants'
import {
  REFRESH_FUNCTION_SQL,
  REFRESH_STATE_COLUMNS_SQL,
  REFRESH_STATE_ROW_SQL,
  REFRESH_STATE_TABLE_SQL,
  TRADES_MV_CREATE_SQL,
  TRADES_MV_INDEX_SQLS,
  TRADES_MV_NAME,
  TRADES_MV_READERS_RESTORE_SQL,
  TRADES_MV_READERS_SNAPSHOT_SQL
} from '../../logic/trades/materialized-view'

const isInt32 = (check: string, minimum: number) =>
  `CASE WHEN checks ->> '${check}' ~ '^(0|[1-9][0-9]{0,9})$' THEN (checks ->> '${check}')::bigint BETWEEN ${minimum} AND 2147483647 ELSE false END`
const isUint256 = (column: string) => `length(${column}) <= 78 AND ${column} ~ '^(0|[1-9][0-9]*)$'`

const CONSTRAINTS = [
  {
    table: 'trades',
    name: 'trades_checks_readable',
    check: [isInt32('uses', 1), isInt32('contractSignatureIndex', 0), isInt32('signerSignatureIndex', 0)].join(' AND ')
  },
  {
    table: 'trades',
    name: 'trades_network_of_chain',
    check: "(network = 'ETHEREUM' AND chain_id IN (1, 11155111)) OR (network = 'MATIC' AND chain_id IN (137, 80002))"
  },
  { table: 'trade_assets_erc721', name: 'trade_assets_erc721_token_id_uint256', check: isUint256('token_id') },
  { table: 'trade_assets_item', name: 'trade_assets_item_item_id_uint256', check: isUint256('item_id') }
]

// About ten seconds in all. A migration that fails leaves the running version as it is.
const LOCK_ATTEMPTS = 40

// Earlier migrations can run in this one's transaction, and they keep their own readers in the default table.
const READERS_TABLE = 'mv_trades_readers_before_constraints'
const withOwnReadersTable = (sql: string) => sql.replace(/mv_trades_prior_readers/g, READERS_TABLE)

/**
 * Holds the stored trades to what the queries read, which POST /v1/trades already checks, and moves the
 * refresh of mv_trades out of the transactions that write to its tables.
 *
 * The constraints are NOT VALID: they apply to every new row and leave the rows already stored alone, a few
 * expired bids of which don't meet them.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  // What the refresh function writes to. Only recreating the view by hand created it until now.
  pgm.sql(REFRESH_STATE_TABLE_SQL)
  pgm.sql(withOwnReadersTable(TRADES_MV_READERS_SNAPSHOT_SQL))

  // Everything this migration locks, taken at once. Requests take these locks in other orders, so waiting for one
  // while holding another could end in a deadlock. Each attempt gives up long before deadlock_timeout (1 s), releases
  // what it took and tries again. Dropping the view is what locks it, and it is not CASCADE: if something came to
  // depend on it, this fails instead of dropping that too.
  pgm.sql(`
    DO $migration$
    BEGIN
      PERFORM set_config('lock_timeout', '100ms', true);
      FOR attempt IN 1..${LOCK_ATTEMPTS} LOOP
        BEGIN
          LOCK TABLE marketplace.trades, marketplace.trade_assets_erc721, marketplace.trade_assets_item,
            marketplace.mv_trades_refresh_state IN ACCESS EXCLUSIVE MODE;
          DROP MATERIALIZED VIEW IF EXISTS marketplace.${TRADES_MV_NAME};
          EXIT;
        EXCEPTION WHEN lock_not_available THEN
          IF attempt = ${LOCK_ATTEMPTS} THEN
            RAISE;
          END IF;
        END;
        PERFORM pg_sleep(0.2);
      END LOOP;
      PERFORM set_config('lock_timeout', '5s', true);
    END
    $migration$`)

  pgm.sql(REFRESH_STATE_COLUMNS_SQL)
  pgm.sql(REFRESH_STATE_ROW_SQL)
  // Trigger functions run as whoever writes, and every such role is a member of this one.
  pgm.sql('GRANT SELECT, UPDATE ON marketplace.mv_trades_refresh_state TO mv_trades_owner')

  // The function lives in the schema that came first in the search_path of whoever created it, so the ones to
  // replace are those the triggers of the source tables call. Replacing one in place keeps its triggers attached.
  // One this role can't replace keeps working as it did, refreshing the view itself.
  pgm.sql(`
    DO $migration$
    DECLARE
      called record;
    BEGIN
      FOR called IN
        SELECT DISTINCT p.oid::regprocedure::text AS signature
          FROM pg_trigger t
          JOIN pg_proc p ON p.oid = t.tgfoid
         WHERE p.proname = 'refresh_trades_mv'
           AND p.pronargs = 0
           AND t.tgrelid IN (
             'marketplace.trade_assets_erc721'::regclass, 'marketplace.trade_assets_erc20'::regclass,
             'marketplace.trade_assets_item'::regclass, 'marketplace.trades'::regclass,
             '${MARKETPLACE_SQUID_SCHEMA}.nft'::regclass, '${MARKETPLACE_SQUID_SCHEMA}.item'::regclass,
             'squid_trades.trade'::regclass, 'squid_trades.signature_index'::regclass
           )
      LOOP
        BEGIN
          EXECUTE replace($definition$${REFRESH_FUNCTION_SQL}$definition$, 'refresh_trades_mv()', called.signature);
        EXCEPTION WHEN insufficient_privilege THEN
          RAISE WARNING '% was not replaced and still refreshes the view in its writers'' transactions: %', called.signature, SQLERRM;
        END;
      END LOOP;
    END
    $migration$`)

  // The view is rebuilt as in 1789400000000, for the rule that a listed NFT has an indexed owner.
  pgm.sql(TRADES_MV_CREATE_SQL)
  for (const indexSql of TRADES_MV_INDEX_SQLS) {
    pgm.sql(indexSql)
  }
  pgm.sql(`ALTER MATERIALIZED VIEW marketplace.${TRADES_MV_NAME} OWNER TO mv_trades_owner`)
  pgm.sql(withOwnReadersTable(TRADES_MV_READERS_RESTORE_SQL))

  for (const { table, name, check } of CONSTRAINTS) {
    pgm.sql(`ALTER TABLE marketplace.${table} ADD CONSTRAINT ${name} CHECK (${check}) NOT VALID`)
  }
}

/** Only the constraints: the view and the refresh function hold no data and work with the previous code. */
export async function down(pgm: MigrationBuilder): Promise<void> {
  for (const { table, name } of CONSTRAINTS) {
    pgm.sql(`ALTER TABLE marketplace.${table} DROP CONSTRAINT IF EXISTS ${name}`)
  }
}
