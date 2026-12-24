import {
  JSONSchema,
  Network,
  TradeAssetType,
  TradeAsset,
  TradeCreation,
  TradeType,
  BaseTradeAsset,
  TradeAssetWithBeneficiary
} from '@dcl/schemas'

/**
 * The longest Merkle proof `allowedProof` may carry: one bytes32 sibling per level, so 64 levels cover an
 * allow-list of 2^64 entries.
 */
export const MAX_ALLOWED_PROOF_LENGTH = 64

/** The largest `uses` and signature index a trade may carry. */
export const MAX_INT32 = 2147483647
/** The last millisecond of the year 9999, the last one `Date` writes with a four-digit year. */
export const MAX_TIMESTAMP = Date.UTC(9999, 11, 31, 23, 59, 59, 999)
/** Token and item ids are decimal numbers, in the one spelling the indexer uses, of at most a uint256's digits. */
const AssetIdSchema = { type: 'string', pattern: '^(0|[1-9][0-9]*)$', maxLength: 78 } as const

export const BaseTradeAssetSchema: JSONSchema<BaseTradeAsset> = {
  type: 'object',
  properties: {
    assetType: {
      type: 'integer',
      enum: [TradeAssetType.ERC20, TradeAssetType.USD_PEGGED_MANA, TradeAssetType.ERC721, TradeAssetType.COLLECTION_ITEM]
    },
    contractAddress: {
      type: 'string',
      pattern: '^0x[0-9a-fA-F]{40}$'
    },
    extra: {
      type: 'string'
    }
  },
  required: ['assetType', 'contractAddress', 'extra']
}

export const TradeCreationAssetSchema: JSONSchema<TradeAsset> = {
  type: 'object',
  oneOf: [
    {
      properties: {
        ...BaseTradeAssetSchema.properties,
        assetType: { const: TradeAssetType.ERC20 },
        amount: { type: 'string', pattern: '^(0|[1-9][0-9]*)$' }
      },
      required: [...BaseTradeAssetSchema.required, 'amount']
    },
    {
      properties: {
        ...BaseTradeAssetSchema.properties,
        assetType: { const: TradeAssetType.USD_PEGGED_MANA },
        amount: { type: 'string', pattern: '^(0|[1-9][0-9]*)$' }
      },
      required: [...BaseTradeAssetSchema.required, 'amount']
    },
    {
      properties: {
        ...BaseTradeAssetSchema.properties,
        assetType: { const: TradeAssetType.ERC721 },
        tokenId: AssetIdSchema
      },
      required: [...BaseTradeAssetSchema.required, 'tokenId']
    },
    {
      properties: {
        ...BaseTradeAssetSchema.properties,
        assetType: { const: TradeAssetType.COLLECTION_ITEM },
        itemId: AssetIdSchema
      },
      required: [...BaseTradeAssetSchema.required, 'itemId']
    }
  ],
  required: []
}

export const TradeCreationAssetSchemaWithBeneficiary: JSONSchema<TradeAssetWithBeneficiary> = {
  type: 'object',
  oneOf:
    TradeCreationAssetSchema.oneOf?.map(schema => ({
      ...schema,
      properties: {
        ...schema.properties,
        beneficiary: {
          type: 'string',
          pattern: '^0x[0-9a-fA-F]{40}$'
        }
      },
      required: [...schema.required, 'beneficiary']
    })) ?? [],
  required: []
}

export const TradeCreationSchema: JSONSchema<TradeCreation> = {
  type: 'object',
  properties: {
    signer: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
    network: { type: 'string', enum: [Network.ETHEREUM, Network.MATIC] },
    chainId: { type: 'number' },
    type: { type: 'string', enum: [TradeType.BID, TradeType.PUBLIC_NFT_ORDER, TradeType.PUBLIC_ITEM_ORDER] },
    signature: { type: 'string' },
    checks: {
      type: 'object',
      properties: {
        uses: { type: 'integer', minimum: 1, maximum: MAX_INT32 },
        expiration: { type: 'integer', minimum: 0, maximum: MAX_TIMESTAMP },
        effective: { type: 'integer', minimum: 0, maximum: MAX_TIMESTAMP },
        salt: {
          type: 'string'
        },
        contractSignatureIndex: { type: 'integer', minimum: 0, maximum: MAX_INT32 },
        signerSignatureIndex: { type: 'integer', minimum: 0, maximum: MAX_INT32 },
        allowedRoot: {
          type: 'string'
        },
        // A Merkle proof is a list of bytes32 siblings.
        allowedProof: {
          type: 'array',
          nullable: true,
          maxItems: MAX_ALLOWED_PROOF_LENGTH,
          items: {
            type: 'string',
            pattern: '^0x[0-9a-fA-F]{64}$'
          }
        },
        externalChecks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              contractAddress: { type: 'string', pattern: '^0x[a-fA-F0-9]{40}$' },
              selector: { type: 'string' },
              value: {
                type: 'string'
              },
              required: {
                type: 'boolean'
              }
            },
            required: ['contractAddress', 'selector', 'value', 'required'],
            additionalProperties: false
          }
        }
      },
      required: ['uses', 'expiration', 'effective', 'salt', 'contractSignatureIndex', 'signerSignatureIndex'],
      additionalProperties: false
    },
    sent: { type: 'array', minItems: 1, items: TradeCreationAssetSchema },
    received: {
      type: 'array',
      minItems: 1,
      items: TradeCreationAssetSchemaWithBeneficiary
    }
  },
  required: ['signer', 'signature', 'checks', 'sent', 'received', 'type', 'network', 'chainId'],
  additionalProperties: false
}
