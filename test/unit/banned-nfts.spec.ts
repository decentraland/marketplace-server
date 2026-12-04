import { ChainId, Network, TradeAssetType, TradeCreation, TradeType } from '@dcl/schemas'
import { BANNED_NFT_CONTRACT_TOKEN_KEYS, getBannedNfts, isBannedToken, tradeInvolvesBannedNFT } from '../../src/logic/banned-nfts'

const BANNED_LAND_CONTRACT = '0xf87e31492faf9a91b02ee0deaad50d51d56d5d4d'
const BANNED_LAND_TOKEN = '115792089237316195423570985008687907802567911994420732983414767500579666133014'
const BANNED_WEARABLE_CONTRACT = '0x1cf028020e8d77df0f4b934a308f67e6f11333ff'
const BANNED_WEARABLE_TOKEN = '1053122916685571866979180276836704323188950954005491112543109775858'

describe('when checking whether a token is banned', () => {
  describe('and the token is in the list', () => {
    it('should report it as banned', () => {
      expect(isBannedToken(ChainId.ETHEREUM_MAINNET, BANNED_LAND_CONTRACT, BANNED_LAND_TOKEN)).toBe(true)
    })
  })

  describe('and the contract address is checksummed', () => {
    it('should still report it as banned', () => {
      expect(isBannedToken(ChainId.ETHEREUM_MAINNET, '0xF87E31492Faf9A91B02Ee0dEAAd50d51d56D5d4d', BANNED_LAND_TOKEN)).toBe(true)
    })
  })

  describe('and the same contract and token are on another chain', () => {
    it('should not report it as banned', () => {
      expect(isBannedToken(ChainId.ETHEREUM_SEPOLIA, BANNED_LAND_CONTRACT, BANNED_LAND_TOKEN)).toBe(false)
    })
  })

  describe('and the token id is written in hex', () => {
    it('should still report it as banned', () => {
      const hexTokenId = '0x' + BigInt(BANNED_LAND_TOKEN).toString(16)
      expect(isBannedToken(ChainId.ETHEREUM_MAINNET, BANNED_LAND_CONTRACT, hexTokenId)).toBe(true)
    })
  })

  describe('and the token id has leading zeros', () => {
    it('should still report it as banned', () => {
      expect(isBannedToken(ChainId.ETHEREUM_MAINNET, BANNED_LAND_CONTRACT, `000${BANNED_LAND_TOKEN}`)).toBe(true)
    })
  })

  describe('and the token id is not a number', () => {
    it('should not report it as banned', () => {
      expect(isBannedToken(ChainId.ETHEREUM_MAINNET, BANNED_LAND_CONTRACT, 'not-a-token')).toBe(false)
    })
  })

  describe('and the token is not in the list', () => {
    it('should not report it as banned', () => {
      expect(isBannedToken(ChainId.ETHEREUM_MAINNET, BANNED_LAND_CONTRACT, '1')).toBe(false)
    })
  })
})

describe('when checking whether a trade involves a banned NFT', () => {
  let trade: TradeCreation

  beforeEach(() => {
    trade = {
      signer: '0x1234567890',
      signature: '0x',
      type: TradeType.PUBLIC_NFT_ORDER,
      network: Network.MATIC,
      chainId: ChainId.MATIC_MAINNET,
      checks: {
        expiration: Date.now() + 100000,
        effective: Date.now(),
        uses: 1,
        salt: '',
        allowedRoot: '',
        contractSignatureIndex: 0,
        externalChecks: [],
        signerSignatureIndex: 0
      },
      sent: [{ assetType: TradeAssetType.ERC721, contractAddress: '0xabc', tokenId: '1', extra: '0x' }],
      received: [{ assetType: TradeAssetType.ERC20, contractAddress: '0xdef', amount: '1', extra: '0x', beneficiary: '0x9876543210' }]
    }
  })

  describe('and it lists a banned NFT', () => {
    beforeEach(() => {
      trade.sent = [
        { assetType: TradeAssetType.ERC721, contractAddress: BANNED_WEARABLE_CONTRACT, tokenId: BANNED_WEARABLE_TOKEN, extra: '0x' }
      ]
    })

    it('should return true', () => {
      expect(tradeInvolvesBannedNFT(trade)).toBe(true)
    })
  })

  describe('and it bids on a banned NFT', () => {
    beforeEach(() => {
      trade.sent = [{ assetType: TradeAssetType.ERC20, contractAddress: '0xdef', amount: '1', extra: '0x' }]
      trade.received = [
        {
          assetType: TradeAssetType.ERC721,
          contractAddress: BANNED_WEARABLE_CONTRACT,
          tokenId: BANNED_WEARABLE_TOKEN,
          extra: '0x',
          beneficiary: '0x9876543210'
        }
      ]
    })

    it('should return true', () => {
      expect(tradeInvolvesBannedNFT(trade)).toBe(true)
    })
  })

  describe('and none of its NFTs were banned', () => {
    it('should return false', () => {
      expect(tradeInvolvesBannedNFT(trade)).toBe(false)
    })
  })
})

describe('when checking a token bought with credits whose card payment was charged back', () => {
  it('should report it as banned', () => {
    expect(isBannedToken(ChainId.MATIC_MAINNET, '0x10a078868e6d8c21e1eb40d99ed0fae88dddaacb', '185')).toBe(true)
  })
})

describe('when reading the contract and token keys used to filter indexed rows', () => {
  it('should hold each banned token as its lowercase contract and canonical token id', () => {
    expect(BANNED_NFT_CONTRACT_TOKEN_KEYS).toContain(`${BANNED_LAND_CONTRACT}:${BANNED_LAND_TOKEN}`)
  })

  it('should hold one key per banned token', () => {
    expect(BANNED_NFT_CONTRACT_TOKEN_KEYS).toHaveLength(getBannedNfts().length)
  })
})

describe('when reading the list of banned NFTs', () => {
  let bannedNfts: ReturnType<typeof getBannedNfts>

  beforeEach(() => {
    bannedNfts = getBannedNfts()
  })

  it('should include each banned token with its chain', () => {
    expect(bannedNfts).toContainEqual({
      chainId: ChainId.ETHEREUM_MAINNET,
      contractAddress: BANNED_LAND_CONTRACT,
      tokenId: BANNED_LAND_TOKEN
    })
  })

  it('should hand out a copy, so a caller cannot change the rule for everyone else', () => {
    bannedNfts[0].tokenId = '1'

    expect(getBannedNfts()[0].tokenId).not.toBe('1')
  })
})
