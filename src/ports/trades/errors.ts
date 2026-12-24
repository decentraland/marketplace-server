import { ChainId, Network } from '@dcl/schemas'

export class TradeAlreadyExpiredError extends Error {
  constructor() {
    super('Trade expiration date must be in the future')
  }
}

export class TradeEffectiveAfterExpirationError extends Error {
  constructor() {
    super('Trade should be effective before expiration')
  }
}

export class InvalidTradeStructureError extends Error {
  constructor(public type: string) {
    super(`Trade structure is not valid for type ${type}`)
  }
}

export class InvalidTradePriceAssetError extends Error {
  constructor() {
    super('The price of a trade must be paid in MANA')
  }
}

export class InvalidCollectionItemCreatorError extends Error {
  constructor() {
    super('The signer of a collection item order must be the creator of the item')
  }
}

export class EstateContractNotFoundForChainId extends Error {
  constructor(public chainId: ChainId) {
    super(`Estate contract not found for chainId ${chainId}`)
  }
}

export class InvalidEstateTrade extends Error {
  constructor() {
    super("The Estate trade is invalid, check for the fingerprint to see if it matches the Estate's one")
  }
}

export class InvalidTradeSignerError extends Error {
  constructor() {
    super('Trade and request signer do not match')
  }
}

export class NFTNotIndexedError extends Error {
  constructor() {
    super('The marketplace has not indexed this NFT on this network. If it was just minted, try again in a few minutes')
  }
}

export class InvalidTradeNetworkError extends Error {
  constructor() {
    super('The trade network does not match its chain')
  }
}

export class TradeChainNotServedError extends Error {
  constructor() {
    super('The trade chain is not the one this marketplace serves for its network')
  }
}

export class InvalidTradeSignatureError extends Error {
  constructor() {
    super('Invalid signature')
  }
}

export class InvalidOwnerError extends Error {
  constructor() {
    super('Invalid owner')
  }
}

export class DeprecatedMarketplaceContractError extends Error {
  constructor(public contractName: string, public expectedContractName: string) {
    super(`Trades signed on ${contractName} are no longer accepted, sign it on ${expectedContractName}`)
  }
}

export class MarketplaceContractNotFound extends Error {
  constructor(public chainId: ChainId, public network: Network) {
    super(`Contract not found for ${chainId} and ${network}`)
  }
}

export class DuplicatedBidError extends Error {
  constructor() {
    super('There is already a bid with the same parameters')
  }
}

export class TradeNotFoundError extends Error {
  constructor(public tradeId: string) {
    super(`Trade not found for id ${tradeId}`)
  }
}

export class DuplicateNFTOrderError extends Error {
  constructor() {
    super('There is already an open order for this NFT')
  }
}

export class DuplicateItemOrderError extends Error {
  constructor() {
    super('There is already an open order for this Item')
  }
}

export class InvalidECDSASignatureError extends Error {
  constructor() {
    super('The server does not accept ECDSA signatures with V as 0 or 1')
  }
}

export class TradeNotFoundBySignatureError extends Error {
  constructor(public signature: string) {
    super(`Trade not found for signature ${signature}`)
  }
}

export class EventNotGeneratedError extends Error {
  constructor() {
    super('Event could not be generated')
  }
}
