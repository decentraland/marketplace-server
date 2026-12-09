import { SQLStatement } from 'sql-template-strings'
import { BANNED_NFT_CONTRACT_TOKEN_KEYS } from '../../src/logic/banned-nfts'
import {
  getEmotesByOwnerCountQuery,
  getEmotesByOwnerQuery,
  getEmotesByOwnerUniqueItemsCountQuery,
  getGroupedEmotesByOwnerCountQuery,
  getGroupedEmotesByOwnerQuery,
  getGroupedWearablesByOwnerCountQuery,
  getGroupedWearablesByOwnerQuery,
  getNamesByOwnerCountQuery,
  getNamesByOwnerQuery,
  getOwnedEmotesUrnAndTokenIdQuery,
  getOwnedNamesOnlyQuery,
  getOwnedWearablesUrnAndTokenIdQuery,
  getWearablesByOwnerCountQuery,
  getWearablesByOwnerQuery,
  getWearablesByOwnerUniqueItemsCountQuery
} from '../../src/ports/user-assets/queries'

const OWNER = '0x1234567890abcdef1234567890abcdef12345678'

// Every query that answers "what does this wallet hold", lists and counts alike: a count that still included a
// banned NFT would page past the end of a list that leaves it out.
const OWNER_QUERIES: [string, () => SQLStatement][] = [
  ['getWearablesByOwnerQuery', () => getWearablesByOwnerQuery(OWNER, 10, 0)],
  ['getWearablesByOwnerCountQuery', () => getWearablesByOwnerCountQuery(OWNER)],
  ['getWearablesByOwnerUniqueItemsCountQuery', () => getWearablesByOwnerUniqueItemsCountQuery(OWNER)],
  ['getOwnedWearablesUrnAndTokenIdQuery', () => getOwnedWearablesUrnAndTokenIdQuery(OWNER, 10, 0)],
  ['getEmotesByOwnerQuery', () => getEmotesByOwnerQuery(OWNER, 10, 0)],
  ['getEmotesByOwnerCountQuery', () => getEmotesByOwnerCountQuery(OWNER)],
  ['getEmotesByOwnerUniqueItemsCountQuery', () => getEmotesByOwnerUniqueItemsCountQuery(OWNER)],
  ['getOwnedEmotesUrnAndTokenIdQuery', () => getOwnedEmotesUrnAndTokenIdQuery(OWNER, 10, 0)],
  ['getNamesByOwnerQuery', () => getNamesByOwnerQuery(OWNER, 10, 0)],
  ['getNamesByOwnerCountQuery', () => getNamesByOwnerCountQuery(OWNER)],
  ['getOwnedNamesOnlyQuery', () => getOwnedNamesOnlyQuery(OWNER, 10, 0)],
  ['getGroupedWearablesByOwnerQuery', () => getGroupedWearablesByOwnerQuery(OWNER, 10, 0)],
  ['getGroupedWearablesByOwnerCountQuery', () => getGroupedWearablesByOwnerCountQuery(OWNER)],
  ['getGroupedEmotesByOwnerQuery', () => getGroupedEmotesByOwnerQuery(OWNER, 10, 0)],
  ['getGroupedEmotesByOwnerCountQuery', () => getGroupedEmotesByOwnerCountQuery(OWNER)]
]

describe.each(OWNER_QUERIES)('when building %s', (_name, build) => {
  let query: SQLStatement

  beforeEach(() => {
    query = build()
  })

  it('should leave out every NFT the marketplace has banned', () => {
    expect(query.text).toContain("(nft.contract_address || ':' || nft.token_id::text) <> ALL(")
  })

  it('should pass the banned NFTs as a parameter rather than in the query text', () => {
    expect(query.values).toContainEqual(BANNED_NFT_CONTRACT_TOKEN_KEYS)
  })
})
