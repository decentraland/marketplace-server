import SQL from 'sql-template-strings'
import { Authenticator } from '@dcl/crypto'
import {
  Network,
  TradeAssetType,
  TradeCreation,
  TradeType,
  CollectionItemTradeAsset,
  ERC20TradeAsset,
  ERC721TradeAsset,
  TradeAssetDirection,
  ChainId
} from '@dcl/schemas'
import { ContractName, getContract } from 'decentraland-transactions'
import * as chainIdUtils from '../../src/logic/chainIds'
import * as tradeUtils from '../../src/logic/trades/utils'
import { StatusCode } from '../../src/types'
import { test } from '../components'
import { getSignedFetchRequest } from '../utils'
import { createSquidDBNFT, deleteSquidDBNFT } from './utils/dbItems'

const MANA_MAINNET_ADDRESS = getContract(ContractName.MANAToken, ChainId.ETHEREUM_MAINNET).address

test('trades controller', function ({ components }) {
  beforeEach(() => {
    // Resolving the signature reports which marketplace version signed it and that version's EIP-712
    // digest, both of which the trade records. The fixtures carry a placeholder signature, so this stands
    // in for real verification the way the old validateTradeSignature mock did.
    jest.spyOn(tradeUtils, 'resolveTradeSignature').mockImplementation(() => ({
      contractName: ContractName.OffChainMarketplaceV3,
      contract: getContract(ContractName.OffChainMarketplaceV3, ChainId.ETHEREUM_MAINNET),
      cancellationDigest: null
    }))
    jest.spyOn(chainIdUtils, 'getEthereumChainId').mockReturnValue(ChainId.ETHEREUM_SEPOLIA)
    jest.spyOn(chainIdUtils, 'getPolygonChainId').mockReturnValue(ChainId.MATIC_AMOY)
  })

  describe('when inserting a public nft order', () => {
    const contractAddress = '0x0000000000000000000000000000000000001234'
    const tokenId = '93'
    let signedRequest: Awaited<ReturnType<typeof getSignedFetchRequest>>
    let order: TradeCreation
    let postOrder: () => Promise<Response>
    let storedOrders: () => Promise<number>

    beforeEach(async () => {
      const chainId = chainIdUtils.getNetworkChainId(Network.ETHEREUM)
      signedRequest = await getSignedFetchRequest('POST', '/v1/trades', { intent: 'dcl:create-trade', signer: 'dcl:marketplace' })
      const signer = signedRequest.identity.realAccount.address.toLowerCase()
      jest.spyOn(tradeUtils, 'validateAssetOwnership').mockResolvedValue(true)
      order = {
        signature: Authenticator.createSignature(signedRequest.identity.realAccount, Math.random().toString()),
        signer,
        chainId,
        type: TradeType.PUBLIC_NFT_ORDER,
        checks: {
          effective: Date.now(),
          expiration: Date.now() + 1000000,
          allowedRoot: '0x',
          contractSignatureIndex: 0,
          signerSignatureIndex: 0,
          externalChecks: [],
          salt: '0x',
          uses: 1
        },
        network: Network.ETHEREUM,
        sent: [{ assetType: TradeAssetType.ERC721, contractAddress, tokenId, extra: '0x' }],
        received: [
          {
            assetType: TradeAssetType.ERC20,
            contractAddress: getContract(ContractName.MANAToken, chainId).address,
            extra: '0x',
            amount: '100',
            beneficiary: signer
          }
        ]
      }
      postOrder = () =>
        components.localFetch.fetch('/v1/trades', {
          method: signedRequest.method,
          body: JSON.stringify(order),
          headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
        }) as unknown as Promise<Response>
      storedOrders = async () =>
        (await components.dappsDatabase.query(SQL`SELECT 1 FROM marketplace.trades WHERE signature = ${order.signature}`)).rowCount
    })

    afterEach(async () => {
      await components.dappsDatabase.query(SQL`DELETE FROM marketplace.trades WHERE signature = ${order.signature}`)
      await deleteSquidDBNFT(components, tokenId, contractAddress)
    })

    describe('and the NFT is not indexed', () => {
      it('should respond with a 400 and not store the order', async () => {
        const response = await postOrder()
        expect({ status: response.status, body: await response.json() }).toEqual({
          status: StatusCode.BAD_REQUEST,
          body: {
            ok: false,
            message: 'The marketplace has not indexed this NFT on this network. If it was just minted, try again in a few minutes'
          }
        })
        expect(await storedOrders()).toBe(0)
      })
    })

    describe('and the NFT is indexed on the other network only', () => {
      beforeEach(async () => {
        await createSquidDBNFT(components, { contractAddress, tokenId, owner: order.signer, network: Network.MATIC })
      })

      it('should respond with a 400 and not store the order', async () => {
        expect((await postOrder()).status).toBe(StatusCode.BAD_REQUEST)
        expect(await storedOrders()).toBe(0)
      })
    })

    describe('and the NFT is indexed', () => {
      beforeEach(async () => {
        await createSquidDBNFT(components, { contractAddress, tokenId, owner: order.signer, network: Network.ETHEREUM })
      })

      it('should respond with a 201 and store the order', async () => {
        expect((await postOrder()).status).toBe(StatusCode.CREATED)
        expect(await storedOrders()).toBe(1)
      })

      describe('and the signer does not own it on chain', () => {
        beforeEach(() => {
          jest.spyOn(tradeUtils, 'validateAssetOwnership').mockResolvedValue(false)
        })

        it('should respond with a 400 and not store the order', async () => {
          expect((await postOrder()).status).toBe(StatusCode.BAD_REQUEST)
          expect(await storedOrders()).toBe(0)
        })
      })
    })

    describe('and the index still shows the previous owner of the NFT', () => {
      beforeEach(async () => {
        await createSquidDBNFT(components, { contractAddress, tokenId, owner: contractAddress, network: Network.ETHEREUM })
      })

      it('should respond with a 201, as the signer owns it on chain', async () => {
        expect((await postOrder()).status).toBe(StatusCode.CREATED)
      })
    })
  })

  describe('when inserting a bid', () => {
    let bid: TradeCreation
    let response: Response
    let signer: string

    beforeEach(() => {
      // Signed on the chain the marketplace serves for its network: Sepolia, as mocked above.
      const chainId = chainIdUtils.getNetworkChainId(Network.ETHEREUM)
      bid = {
        signature: Math.random().toString(),
        signer: '0xtest', // the value stored will be change in the test as the signer is the one that signed the request
        chainId,
        type: TradeType.BID,
        checks: {
          effective: Date.now(),
          expiration: Date.now() + 1000000,
          allowedRoot: '0x',
          contractSignatureIndex: 0,
          signerSignatureIndex: 0,
          externalChecks: [],
          salt: '0x',
          uses: 1
        },
        network: Network.ETHEREUM,
        sent: [
          {
            assetType: TradeAssetType.ERC20,
            contractAddress: getContract(ContractName.MANAToken, chainId).address,
            extra: '0x',
            amount: '100'
          }
        ],
        received: [
          {
            assetType: TradeAssetType.ERC721,
            contractAddress: '0x9d32aac179153a991e832550d9f96441ea27763b',
            tokenId: '100',
            extra: '0x',
            beneficiary: '0x9d32aac179153a991e832550d9f96441ea27763b'
          }
        ]
      }
    })

    describe('and the bid is on an nft', () => {
      beforeEach(() => {
        bid = {
          ...bid,
          received: [
            {
              assetType: TradeAssetType.ERC721,
              contractAddress: '0x9d32aac179153a991e832550d9f96441ea27763b',
              tokenId: '100',
              extra: '0x',
              beneficiary: '0x9d32aac179153a991e832550d9f96441ea27763b'
            }
          ]
        }
      })
      describe('and the bid was signed on an older marketplace', () => {
        beforeEach(async () => {
          jest.spyOn(tradeUtils, 'resolveTradeSignature').mockImplementation(() => ({
            contractName: ContractName.OffChainMarketplaceV2,
            contract: getContract(ContractName.OffChainMarketplaceV2, ChainId.ETHEREUM_MAINNET),
            cancellationDigest: null
          }))
          const { localFetch } = components
          const signedRequest = await getSignedFetchRequest('POST', '/v1/trades', {
            intent: 'dcl:create-trade',
            signer: 'dcl:marketplace'
          })
          signer = signedRequest.identity.realAccount.address.toLowerCase()
          bid = {
            ...bid,
            signer,
            signature: Authenticator.createSignature(signedRequest.identity.realAccount, bid.signature)
          }
          response = await localFetch.fetch('/v1/trades', {
            method: signedRequest.method,
            body: JSON.stringify(bid),
            headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
          })
        })

        it('should respond with a 400 telling to sign it on the newest marketplace', async () => {
          expect({ status: response.status, body: await response.json() }).toEqual({
            status: StatusCode.BAD_REQUEST,
            body: {
              ok: false,
              message: 'Trades signed on OffChainMarketplaceV2 are no longer accepted, sign it on OffChainMarketplaceV3'
            }
          })
        })

        it('should not store the trade', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(SQL`SELECT * FROM marketplace.trades WHERE signature = ${bid.signature}`)
          expect(queryResult.rowCount).toBe(0)
        })
      })

      describe.each([
        {
          description: 'its network is not the network of its chain',
          change: (trade: TradeCreation): TradeCreation => ({ ...trade, network: Network.MATIC })
        },
        {
          description: 'its network is not one the marketplace serves',
          change: (trade: TradeCreation): TradeCreation => ({ ...trade, network: 'NOT_A_NETWORK' as Network })
        },
        {
          description: 'its allowed proof is not a list of bytes32 nodes',
          change: (trade: TradeCreation): TradeCreation => ({ ...trade, checks: { ...trade.checks, allowedProof: ['not a proof node'] } })
        },
        {
          description: 'its signer signature index is larger than a 32-bit integer',
          change: (trade: TradeCreation): TradeCreation => ({ ...trade, checks: { ...trade.checks, signerSignatureIndex: 2147483648 } })
        },
        {
          description: 'its token id is not a decimal number',
          change: (trade: TradeCreation): TradeCreation => ({
            ...trade,
            received: [{ ...trade.received[0], tokenId: ' ' } as TradeCreation['received'][number]]
          })
        }
      ])('and $description', ({ change }) => {
        beforeEach(async () => {
          const { localFetch } = components
          const signedRequest = await getSignedFetchRequest('POST', '/v1/trades', {
            intent: 'dcl:create-trade',
            signer: 'dcl:marketplace'
          })
          signer = signedRequest.identity.realAccount.address.toLowerCase()
          bid = change({
            ...bid,
            signer,
            signature: Authenticator.createSignature(signedRequest.identity.realAccount, bid.signature)
          })
          response = await localFetch.fetch('/v1/trades', {
            method: signedRequest.method,
            body: JSON.stringify(bid),
            headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
          })
        })

        it('should respond with a 400', () => {
          expect(response.status).toBe(StatusCode.BAD_REQUEST)
        })

        it('should not store the trade', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(SQL`SELECT * FROM marketplace.trades WHERE signature = ${bid.signature}`)
          expect(queryResult.rowCount).toBe(0)
        })
      })

      describe('and its chain is not the one the marketplace serves for its network', () => {
        beforeEach(async () => {
          const { localFetch } = components
          const signedRequest = await getSignedFetchRequest('POST', '/v1/trades', {
            intent: 'dcl:create-trade',
            signer: 'dcl:marketplace'
          })
          signer = signedRequest.identity.realAccount.address.toLowerCase()
          // A whole mainnet bid, posted to a marketplace that serves Sepolia.
          bid = {
            ...bid,
            chainId: ChainId.ETHEREUM_MAINNET,
            sent: [{ ...(bid.sent[0] as ERC20TradeAsset), contractAddress: MANA_MAINNET_ADDRESS }],
            signer,
            signature: Authenticator.createSignature(signedRequest.identity.realAccount, bid.signature)
          }
          response = await localFetch.fetch('/v1/trades', {
            method: signedRequest.method,
            body: JSON.stringify(bid),
            headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
          })
        })

        it('should respond with a 400 telling the chain is not the one the marketplace serves', async () => {
          expect({ status: response.status, body: await response.json() }).toEqual({
            status: StatusCode.BAD_REQUEST,
            body: {
              ok: false,
              message: 'The trade chain is not the one this marketplace serves for its network'
            }
          })
        })

        it('should not store the trade', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(SQL`SELECT * FROM marketplace.trades WHERE signature = ${bid.signature}`)
          expect(queryResult.rowCount).toBe(0)
        })
      })

      describe('and the bid is valid', () => {
        beforeEach(async () => {
          const { localFetch } = components
          const signedRequest = await getSignedFetchRequest('POST', '/v1/trades', {
            intent: 'dcl:create-trade',
            signer: 'dcl:marketplace'
          })
          signer = signedRequest.identity.realAccount.address.toLowerCase()
          bid = {
            ...bid,
            signer,
            signature: Authenticator.createSignature(signedRequest.identity.realAccount, bid.signature)
          }
          response = await localFetch.fetch('/v1/trades', {
            method: signedRequest.method,
            body: JSON.stringify(bid),
            headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
          })
        })

        it('should insert a new trade in db', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(SQL`SELECT * FROM marketplace.trades WHERE signature = ${bid.signature}`)
          expect(queryResult.rowCount).toBe(1)
        })

        it('should insert trade assets in db', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(
            SQL`SELECT * FROM marketplace.trade_assets WHERE trade_id = (SELECT id FROM marketplace.trades WHERE signature = ${bid.signature})`
          )
          expect(queryResult.rows).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                direction: TradeAssetDirection.SENT,
                contract_address: bid.sent[0].contractAddress,
                asset_type: bid.sent[0].assetType
              }),
              expect.objectContaining({
                direction: TradeAssetDirection.RECEIVED,
                contract_address: bid.received[0].contractAddress,
                asset_type: bid.received[0].assetType,
                beneficiary: bid.received[0].beneficiary
              })
            ])
          )
        })

        it('should insert trade asset erc20 values in db', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(
            SQL`SELECT * FROM marketplace.trade_assets as ta, marketplace.trade_assets_erc20 as erc20 WHERE trade_id = (SELECT id FROM marketplace.trades WHERE signature = ${bid.signature}) AND erc20.asset_id = ta.id AND ta.direction = ${TradeAssetDirection.SENT}`
          )
          expect(queryResult.rows).toEqual([
            expect.objectContaining({ asset_type: TradeAssetType.ERC20, amount: (bid.sent[0] as ERC20TradeAsset).amount })
          ])
        })

        it('should insert trade asset erc721 values in db', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(
            SQL`SELECT * FROM marketplace.trade_assets as ta, marketplace.trade_assets_erc721 as erc721 WHERE trade_id = (SELECT id FROM marketplace.trades WHERE signature = ${bid.signature}) AND erc721.asset_id = ta.id AND ta.direction = ${TradeAssetDirection.RECEIVED}`
          )
          expect(queryResult.rows).toEqual([expect.objectContaining({ token_id: (bid.received[0] as ERC721TradeAsset).tokenId })])
        })

        it('should return 201 status with trade body', async () => {
          expect(response.status).toEqual(StatusCode.CREATED)
          expect(await response.json()).toEqual({
            data: { ...bid, id: expect.any(String), createdAt: expect.any(Number), signer, contract: expect.any(String) },
            ok: true
          })
        })
      })
    })

    describe('and the bid is on an item', () => {
      beforeEach(() => {
        bid = {
          ...bid,
          received: [
            {
              assetType: TradeAssetType.COLLECTION_ITEM,
              contractAddress: '0x9d32aac179153a991e832550d9f96441ea27763b',
              itemId: '1',
              extra: '0x',
              beneficiary: '0x9d32aac179153a991e832550d9f96441ea27763b'
            }
          ]
        }
      })

      describe('and the bid is valid', () => {
        beforeEach(async () => {
          const { localFetch } = components
          const signedRequest = await getSignedFetchRequest('POST', '/v1/trades', {
            intent: 'dcl:create-trade',
            signer: 'dcl:marketplace'
          })
          signer = signedRequest.identity.realAccount.address.toLowerCase()
          bid = {
            ...bid,
            signer,
            signature: Authenticator.createSignature(signedRequest.identity.realAccount, bid.signature)
          }
          response = await localFetch.fetch('/v1/trades', {
            method: signedRequest.method,
            body: JSON.stringify(bid),
            headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
          })
        })

        it('should insert a new trade in db', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(SQL`SELECT * FROM marketplace.trades WHERE signature = ${bid.signature}`)
          expect(queryResult.rowCount).toBe(1)
        })

        it('should insert trade assets in db', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(
            SQL`SELECT * FROM marketplace.trade_assets WHERE trade_id = (SELECT id FROM marketplace.trades WHERE signature = ${bid.signature})`
          )
          expect(queryResult.rows).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                direction: TradeAssetDirection.SENT,
                contract_address: bid.sent[0].contractAddress,
                asset_type: bid.sent[0].assetType
              }),
              expect.objectContaining({
                direction: TradeAssetDirection.RECEIVED,
                contract_address: bid.received[0].contractAddress,
                asset_type: bid.received[0].assetType,
                beneficiary: bid.received[0].beneficiary
              })
            ])
          )
        })

        it('should insert trade asset erc20 values in db', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(
            SQL`SELECT * FROM marketplace.trade_assets as ta, marketplace.trade_assets_erc20 as erc20 WHERE trade_id = (SELECT id FROM marketplace.trades WHERE signature = ${bid.signature}) AND erc20.asset_id = ta.id AND ta.direction = ${TradeAssetDirection.SENT}`
          )
          expect(queryResult.rows).toEqual([
            expect.objectContaining({ asset_type: TradeAssetType.ERC20, amount: (bid.sent[0] as ERC20TradeAsset).amount })
          ])
        })

        it('should insert trade asset item values in db', async () => {
          const { dappsDatabase } = components
          const queryResult = await dappsDatabase.query(
            SQL`SELECT * FROM marketplace.trade_assets as ta, marketplace.trade_assets_item as item WHERE trade_id = (SELECT id FROM marketplace.trades WHERE signature = ${bid.signature}) AND item.asset_id = ta.id AND ta.direction = ${TradeAssetDirection.RECEIVED}`
          )
          expect(queryResult.rows).toEqual([expect.objectContaining({ item_id: (bid.received[0] as CollectionItemTradeAsset).itemId })])
        })

        it('should return 201 status with trade body', async () => {
          expect(response.status).toEqual(StatusCode.CREATED)
          expect(await response.json()).toEqual({
            data: { ...bid, id: expect.any(String), createdAt: expect.any(Number), signer, contract: expect.any(String) },
            ok: true
          })
        })
      })

      describe('and there is already another item bid for that signer', () => {
        beforeEach(async () => {
          const { localFetch } = components
          const signedRequest = await getSignedFetchRequest('POST', '/v1/trades', {
            intent: 'dcl:create-trade',
            signer: 'dcl:marketplace'
          })
          signer = signedRequest.identity.realAccount.address.toLowerCase()
          const signature = Authenticator.createSignature(signedRequest.identity.realAccount, bid.signature)

          await localFetch.fetch('/v1/trades', {
            method: 'POST',
            body: JSON.stringify({
              ...bid,
              signer,
              signature
            }),
            headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
          })
          response = await localFetch.fetch('/v1/trades', {
            method: 'POST',
            body: JSON.stringify({
              ...bid,
              signer,
              signature
            }),
            headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
          })
        })

        it('should respond with a 409 conflict error', async () => {
          expect(response.status).toEqual(StatusCode.CONFLICT)
          expect(await response.json()).toEqual({
            message: 'There is already a bid with the same parameters',
            ok: false
          })
        })
      })
    })

    describe('and there is already another bid for that item of that signer', () => {
      beforeEach(async () => {
        const { localFetch } = components
        const signedRequest = await getSignedFetchRequest('POST', '/v1/trades', {
          intent: 'dcl:create-trade',
          signer: 'dcl:marketplace'
        })
        signer = signedRequest.identity.realAccount.address.toLowerCase()
        const signature = Authenticator.createSignature(signedRequest.identity.realAccount, bid.signature)

        await localFetch.fetch('/v1/trades', {
          method: 'POST',
          body: JSON.stringify({
            ...bid,
            signer,
            signature
          }),
          headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
        })
        response = await localFetch.fetch('/v1/trades', {
          method: 'POST',
          body: JSON.stringify({
            ...bid,
            signer,
            signature
          }),
          headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
        })
      })

      it('should return 400 status', async () => {
        expect(response.status).toEqual(StatusCode.CONFLICT)
        expect(await response.json()).toEqual({
          message: 'There is already a bid with the same parameters',
          ok: false
        })
      })
    })
  })

  describe('when getting a trade', () => {
    let trade: TradeCreation
    let response: Response
    let createdTrade: { id: string }

    beforeEach(async () => {
      const { localFetch } = components
      const signedRequest = await getSignedFetchRequest('POST', '/v1/trades', {
        intent: 'dcl:create-trade',
        signer: 'dcl:marketplace'
      })
      // Signed on the chain the marketplace serves for its network: Sepolia, as mocked above.
      const chainId = chainIdUtils.getNetworkChainId(Network.ETHEREUM)
      trade = {
        signature: Authenticator.createSignature(signedRequest.identity.realAccount, Math.random().toString()),
        signer: signedRequest.identity.realAccount.address.toLowerCase(),
        chainId,
        type: TradeType.BID,
        checks: {
          effective: Date.now(),
          expiration: Date.now() + 1000000,
          allowedRoot: '0x',
          contractSignatureIndex: 0,
          signerSignatureIndex: 0,
          externalChecks: [],
          salt: '0x',
          uses: 1
        },
        network: Network.ETHEREUM,
        sent: [
          {
            assetType: TradeAssetType.ERC20,
            contractAddress: getContract(ContractName.MANAToken, chainId).address,
            extra: '0x',
            amount: '100'
          }
        ],
        received: [
          {
            assetType: TradeAssetType.ERC721,
            contractAddress: '0x9d32aac179153a991e832550d9f96441ea27763b',
            tokenId: '100',
            extra: '0x',
            beneficiary: '0x9d32aac179153a991e832550d9f96441ea27763b'
          }
        ]
      }
      const createdTradeResponse = await localFetch.fetch('/v1/trades', {
        method: signedRequest.method,
        body: JSON.stringify(trade),
        headers: { ...signedRequest.headers, 'Content-Type': 'application/json' }
      })
      createdTrade = (await createdTradeResponse.json()).data
      response = await localFetch.fetch(`/v1/trades/${createdTrade.id}`, {
        method: 'GET',
        headers: signedRequest.headers
      })
    })

    it('should return 200 status with the trade body carrying the trade id (not the joined asset id)', async () => {
      expect(response.status).toEqual(StatusCode.OK)
      const body = await response.json()
      expect(body).toEqual({
        data: { ...trade, id: expect.any(String), createdAt: expect.any(Number), contract: expect.any(String) },
        ok: true
      })
      // Regression guard: trades and trade_assets both have an `id` column, so a `SELECT t.*, ta.*`
      // let the asset's id clobber the trade's id — the endpoint returned the trade with its ASSET's
      // id. Assert the returned id is the trade's own id (matches the POST response + the URL param).
      expect(body.data.id).toEqual(createdTrade.id)
    })
  })
})
