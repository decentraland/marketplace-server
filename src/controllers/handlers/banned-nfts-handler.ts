import { getBannedNfts } from '../../logic/banned-nfts'
import { StatusCode } from '../../types'

/**
 * The NFTs the marketplace refuses to trade and leaves out of their holder's collection, so a service that reads
 * ownership from somewhere else, such as an indexer it falls back to, can apply the same rule.
 *
 * @returns 200 with every banned NFT and how many there are.
 */
export async function getBannedNftsHandler() {
  const data = getBannedNfts()
  return {
    status: StatusCode.OK,
    body: {
      data,
      total: data.length
    }
  }
}
