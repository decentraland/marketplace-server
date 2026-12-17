import SQL from 'sql-template-strings'
import { ChainId, Network } from '@dcl/schemas'
import { TRADES_MV_NAME } from '../../src/logic/trades/materialized-view'
import { test } from '../components'
import {
  createSquidDBBidTrade,
  createSquidDBNFT,
  deleteSquidDBNFT,
  deleteSquidDBTrade,
  refreshTradesMaterializedView
} from './utils/dbItems'
import { createSearchNativeTrade, deleteSearchTrade } from './utils/dbSearch'

test('stored trades', function ({ components }) {
  const contractAddress = '0x0000000000000000000000000000000000000817'
  const tokenId = '93'

  describe('when storing a trade', () => {
    let tradeId: string

    beforeEach(async () => {
      tradeId = await createSquidDBBidTrade(components, { contractAddress, tokenId, network: Network.MATIC })
    })

    afterEach(async () => {
      await deleteSquidDBTrade(components, tradeId)
    })

    describe.each([
      { check: 'uses', value: 0 },
      { check: 'uses', value: 2147483648 },
      { check: 'uses', value: 1.5 },
      { check: 'uses', value: null },
      { check: 'contractSignatureIndex', value: -1 },
      { check: 'contractSignatureIndex', value: 2147483648 },
      { check: 'signerSignatureIndex', value: Number.MAX_SAFE_INTEGER },
      { check: 'signerSignatureIndex', value: 'x' }
    ])('and its $check is $value', ({ check, value }) => {
      it('should refuse it', async () => {
        await expect(
          components.dappsDatabase.query(
            SQL`UPDATE marketplace.trades SET checks = checks || ${JSON.stringify({ [check]: value })}::jsonb WHERE id = ${tradeId}`
          )
        ).rejects.toThrow('trades_checks_readable')
      })
    })

    describe('and its checks hold the largest values the queries read', () => {
      it('should store it', async () => {
        const checks = { uses: 2147483647, contractSignatureIndex: 2147483647, signerSignatureIndex: 2147483647 }
        const result = await components.dappsDatabase.query(
          SQL`UPDATE marketplace.trades SET checks = checks || ${JSON.stringify(checks)}::jsonb WHERE id = ${tradeId}`
        )
        expect(result.rowCount).toBe(1)
      })
    })

    describe.each([
      { network: 'NOT_A_NETWORK', chainId: ChainId.MATIC_MAINNET },
      { network: Network.ETHEREUM, chainId: ChainId.MATIC_MAINNET },
      { network: Network.MATIC, chainId: ChainId.ETHEREUM_SEPOLIA }
    ])('and its network is $network on the chain $chainId', ({ network, chainId }) => {
      it('should refuse it', async () => {
        await expect(
          components.dappsDatabase.query(
            SQL`UPDATE marketplace.trades SET network = ${network}, chain_id = ${chainId} WHERE id = ${tradeId}`
          )
        ).rejects.toThrow('trades_network_of_chain')
      })
    })

    describe.each(['', ' ', ' 1', '﻿1', '١', '1\n', '01', '-1', '1.0', '1e2', '1'.repeat(79)])('and an asset id is %j', id => {
      it('should refuse it as a token id', async () => {
        await expect(
          components.dappsDatabase.query(SQL`UPDATE marketplace.trade_assets_erc721 SET token_id = ${id} WHERE asset_id IN (
            SELECT id FROM marketplace.trade_assets WHERE trade_id = ${tradeId})`)
        ).rejects.toThrow('trade_assets_erc721_token_id_uint256')
      })

      it('should refuse it as an item id', async () => {
        await expect(
          components.dappsDatabase.query(SQL`INSERT INTO marketplace.trade_assets_item (asset_id, item_id)
            SELECT id, ${id} FROM marketplace.trade_assets WHERE trade_id = ${tradeId} LIMIT 1`)
        ).rejects.toThrow('trade_assets_item_item_id_uint256')
      })
    })
  })

  describe('when an indexer writes while the view cannot be refreshed', () => {
    const id = 'trades-constraints-signature-index'

    beforeEach(async () => {
      await components.dappsDatabase.withTransaction(async client => {
        await client.query("UPDATE marketplace.mv_trades_refresh_state SET dirty = false, refreshing = false, last_refresh = '-infinity'")
        await client.query(`ALTER MATERIALIZED VIEW marketplace.${TRADES_MV_NAME} RENAME TO mv_trades_offline`)
        await client.query(SQL`INSERT INTO squid_trades.signature_index (id, address, contract, network, index)
          VALUES (${id}, ${contractAddress}, ${contractAddress}, 'POLYGON', 1)`)
        await client.query(`ALTER MATERIALIZED VIEW marketplace.mv_trades_offline RENAME TO ${TRADES_MV_NAME}`)
      })
    })

    afterEach(async () => {
      await components.dappsDatabase.query(SQL`DELETE FROM squid_trades.signature_index WHERE id = ${id}`)
    })

    it('should keep the write and leave the refresh to the background', async () => {
      const { rows } = await components.dappsDatabase.query(
        SQL`SELECT state.dirty FROM marketplace.mv_trades_refresh_state state, squid_trades.signature_index si WHERE si.id = ${id}`
      )
      expect(rows).toEqual([{ dirty: true }])
    })

    it('should refresh the view on the next background check, once', async () => {
      expect(await components.trades.flushMaterializedViewIfDirty()).toBe(true)
      expect(await components.trades.flushMaterializedViewIfDirty()).toBe(false)
    })
  })

  describe('when a process claims a refresh and stops before finishing it', () => {
    const claim = (secondsAgo: number) =>
      components.dappsDatabase.query(
        SQL`UPDATE marketplace.mv_trades_refresh_state
          SET dirty = false, refreshing = true, last_refresh = now() - make_interval(secs => ${secondsAgo})`
      )
    const refreshing = async () =>
      (await components.dappsDatabase.query<{ refreshing: boolean }>('SELECT refreshing FROM marketplace.mv_trades_refresh_state')).rows[0]
        .refreshing

    describe('and the refresh interval has not passed', () => {
      beforeEach(async () => {
        await claim(5)
      })

      it('should leave it to the process that claimed it', async () => {
        expect(await components.trades.flushMaterializedViewIfDirty()).toBe(false)
        expect(await refreshing()).toBe(true)
      })
    })

    describe('and the refresh interval has passed', () => {
      beforeEach(async () => {
        await claim(60)
      })

      it('should take it over without waiting for another write', async () => {
        expect(await components.trades.flushMaterializedViewIfDirty()).toBe(true)
        expect(await refreshing()).toBe(false)
      })
    })
  })

  describe('when an NFT is listed', () => {
    let tradeId: string
    let listed: () => Promise<boolean>

    beforeEach(async () => {
      tradeId = await createSearchNativeTrade(components, { contractAddress, tokenId })
      listed = async () => {
        await refreshTradesMaterializedView(components)
        const { rowCount } = await components.dappsDatabase.query(SQL`SELECT 1 FROM marketplace.mv_trades WHERE id = ${tradeId}`)
        return rowCount === 1
      }
    })

    afterEach(async () => {
      await deleteSearchTrade(components, tradeId)
      await deleteSquidDBNFT(components, tokenId, contractAddress)
    })

    describe('and it is indexed as owned by the signer', () => {
      beforeEach(async () => {
        await createSquidDBNFT(components, { contractAddress, tokenId, network: Network.MATIC })
      })

      it('should be in the view', async () => {
        expect(await listed()).toBe(true)
      })
    })

    describe('and it is indexed as owned by someone else', () => {
      beforeEach(async () => {
        await createSquidDBNFT(components, { contractAddress, tokenId, network: Network.MATIC, owner: contractAddress })
      })

      it('should not be in the view', async () => {
        expect(await listed()).toBe(false)
      })
    })

    describe('and it is not indexed', () => {
      it('should not be in the view', async () => {
        expect(await listed()).toBe(false)
      })
    })
  })
})
