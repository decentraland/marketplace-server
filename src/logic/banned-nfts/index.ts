import { TradeCreation } from '@dcl/schemas'
import { isERC721TradeAsset } from '../../ports/trades/utils'
import bannedNftsByContract from './banned-nfts.json'

type BannedNft = { chainId: number; contractAddress: string; tokenId: string }

/**
 * The ownership check reads the token id as a uint256, so "0x167" and "000359" are token 359 to it.
 * Comparing the raw string would let those spellings of a banned token through.
 */
function toCanonicalTokenId(tokenId: string): string | null {
  try {
    return BigInt(tokenId).toString()
  } catch {
    return null
  }
}

// NFTs the marketplace refuses to trade and leaves out of their holder's collection: those stolen through the
// Payment Processor V2 exploit (Sept 2026), and those bought with credits whose card payment was charged back.
// Keyed `chainId:contract`, like the marketplace webapp's list of stolen NFTs.
const BANNED_NFTS: BannedNft[] = Object.entries(bannedNftsByContract as Record<string, string[]>).flatMap(([contractKey, tokenIds]) => {
  const [chainId, contractAddress] = contractKey.split(':')
  return tokenIds.flatMap(tokenId => {
    const canonical = toCanonicalTokenId(tokenId)
    return canonical === null ? [] : [{ chainId: Number(chainId), contractAddress: contractAddress.toLowerCase(), tokenId: canonical }]
  })
})

const BANNED_KEYS = new Set(BANNED_NFTS.map(nft => `${nft.chainId}:${nft.contractAddress}:${nft.tokenId}`))

/**
 * `contract:tokenId` for every banned NFT, for filtering indexed rows. Without the chain, which the rows carry as a
 * network name: no two Decentraland contracts share an address across chains.
 */
export const BANNED_NFT_CONTRACT_TOKEN_KEYS: string[] = BANNED_NFTS.map(nft => `${nft.contractAddress}:${nft.tokenId}`)

export function isBannedToken(chainId: number | string, contractAddress: string, tokenId: string): boolean {
  const canonical = toCanonicalTokenId(tokenId)
  return canonical !== null && BANNED_KEYS.has(`${chainId}:${contractAddress.toLowerCase()}:${canonical}`)
}

/** True when the trade sells, or asks for, a banned NFT. */
export function tradeInvolvesBannedNFT(trade: TradeCreation): boolean {
  return [...trade.sent, ...trade.received].some(
    asset => isERC721TradeAsset(asset) && isBannedToken(trade.chainId, asset.contractAddress, asset.tokenId)
  )
}

/** Every banned NFT with a canonical token id, for a consumer that applies the same rule on its side. */
export function getBannedNfts(): BannedNft[] {
  return BANNED_NFTS.map(nft => ({ ...nft }))
}
