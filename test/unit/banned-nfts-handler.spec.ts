import { getBannedNftsHandler } from '../../src/controllers/handlers/banned-nfts-handler'
import { getBannedNfts } from '../../src/logic/banned-nfts'
import { StatusCode } from '../../src/types'

describe('when getting the banned NFTs', () => {
  let response: Awaited<ReturnType<typeof getBannedNftsHandler>>

  beforeEach(async () => {
    response = await getBannedNftsHandler()
  })

  it('should respond with a 200', () => {
    expect(response.status).toBe(StatusCode.OK)
  })

  it('should respond with every banned NFT and how many there are', () => {
    const bannedNfts = getBannedNfts()
    expect(response.body).toEqual({ data: bannedNfts, total: bannedNfts.length })
  })
})
