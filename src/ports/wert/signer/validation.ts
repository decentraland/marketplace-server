import { Interface } from 'ethers'
import { ChainId } from '@dcl/schemas'
import { ContractName, getContract } from 'decentraland-transactions'
import { getEthereumChainId, getPolygonChainId } from '../../../logic/chainIds'
import { Target } from '../types'
import { InvalidWertMessageError } from './errors'
import { WertMessage } from './types'

/**
 * The set of contracts, contract functions, commodities and network the server is willing to sign a
 * Wert smart-contract order for, grouped by target.
 *
 * - `DEFAULT` covers the marketplace MANA-name purchase flow, which calls `register` on the
 *   `DCLControllerV2` contract.
 * - `PUBLICATION_FEES` covers the builder collection publication flow, which calls
 *   `createCollection` on the `CollectionManager` contract.
 */
type WertTargetRules = {
  allowedContractAddresses: Set<string>
  allowedFunctionSelectors: Set<string>
  allowedCommodities: Set<string>
  allowedNetwork: string | undefined
}

/**
 * Extra contract addresses the deployment allowlists per target, on top of the ones resolved from
 * `decentraland-transactions`. Parsed and validated once at startup (see {@link parseAllowedContracts})
 * and injected into the signer, so no request-time `process.env` reads or silently-accepted malformed
 * entries can slip in.
 */
export type WertAllowedContracts = Record<Target, string[]>

export const EMPTY_WERT_ALLOWED_CONTRACTS: WertAllowedContracts = {
  [Target.DEFAULT]: [],
  [Target.PUBLICATION_FEES]: []
}

/** A 20-byte hex contract address. */
const ADDRESS_REGEX = /^0x[0-9a-f]{40}$/i

/** Strict hex calldata: `0x` followed by one or more whole bytes. */
const HEX_CALLDATA_REGEX = /^0x([0-9a-f]{2})+$/i

/** `0x` + a 4-byte selector. */
const SELECTOR_LENGTH = 10

/**
 * Well-known Decentraland contracts used by official clients that are not (yet) resolvable via
 * `decentraland-transactions`, keyed by target and chain id. They are merged into the allowlist on
 * top of the library-resolved address so the legitimate flows keep working out of the box.
 *
 * The marketplace dev environment signs name purchases against a dedicated fiat names controller
 * (`CONTROLLER_V2_CONTRACT_ADDRESS_FIAT`) that differs from the `DCLControllerV2` address the
 * library ships for Sepolia.
 */
const ADDITIONAL_ALLOWED_CONTRACTS: Record<Target, Partial<Record<ChainId, string[]>>> = {
  [Target.DEFAULT]: {
    [ChainId.ETHEREUM_SEPOLIA]: ['0x39421866645065c8d53e2d36906946f33465743d']
  },
  [Target.PUBLICATION_FEES]: {}
}

/**
 * The Wert network identifier for each chain the server can be configured against. Clients must send
 * exactly the network that matches the chain the target signs on.
 */
const NETWORK_BY_CHAIN_ID: Partial<Record<ChainId, string>> = {
  [ChainId.ETHEREUM_MAINNET]: 'ethereum',
  [ChainId.ETHEREUM_SEPOLIA]: 'sepolia',
  [ChainId.MATIC_MAINNET]: 'polygon',
  [ChainId.MATIC_AMOY]: 'amoy'
}

/**
 * The commodity (token) each target settles in, per configured chain. Production flows settle in
 * `MANA`; the testnets use Wert test tokens (`TTS` for Sepolia name purchases, `TT` for Amoy
 * publication fees).
 */
const COMMODITY_BY_TARGET_AND_CHAIN: Record<Target, Partial<Record<ChainId, string>>> = {
  [Target.DEFAULT]: {
    [ChainId.ETHEREUM_MAINNET]: 'MANA',
    [ChainId.ETHEREUM_SEPOLIA]: 'TTS'
  },
  [Target.PUBLICATION_FEES]: {
    [ChainId.MATIC_MAINNET]: 'MANA',
    [ChainId.MATIC_AMOY]: 'TT'
  }
}

/**
 * Parses and validates a comma-separated list of contract addresses coming from the environment.
 * Meant to run once at startup: it throws on any malformed entry so a typo surfaces on boot instead
 * of silently widening (or quietly failing to widen) the allowlist at request time.
 *
 * @throws {Error} When an entry is not a 20-byte hex address.
 */
export function parseAllowedContracts(envValue: string | undefined, envVarName: string): string[] {
  return (envValue ?? '')
    .split(',')
    .map(address => address.trim())
    .filter(Boolean)
    .map(address => {
      if (!ADDRESS_REGEX.test(address)) {
        throw new Error(`${envVarName} contains an invalid contract address: "${address}"`)
      }
      return address.toLowerCase()
    })
}

/**
 * Builds the case-insensitive set of allowed contract addresses for a target from the addresses
 * resolved via `decentraland-transactions` (and the well-known additions) plus the addresses the
 * deployment allowlisted for that target.
 */
function buildAllowedAddresses(baseAddresses: string[], extraAddresses: string[]): Set<string> {
  return new Set([...baseAddresses, ...extraAddresses].map(address => address.toLowerCase()))
}

/**
 * Resolves the 4-byte function selector for a function name from a contract ABI.
 */
function getFunctionSelector(abi: object[], functionName: string): string {
  const fragment = new Interface(abi as ConstructorParameters<typeof Interface>[0]).getFunction(functionName)
  if (!fragment) {
    throw new Error(`The function "${functionName}" was not found in the provided ABI`)
  }
  return fragment.selector.toLowerCase()
}

/**
 * Resolves the signing rules for the given target. Contract addresses, selectors, commodity and
 * network are derived from `decentraland-transactions` and the chain ids the server is configured
 * for, so they stay in sync with the official Decentraland deployments.
 */
function getRulesForTarget(target: Target, allowedContracts: WertAllowedContracts): WertTargetRules {
  switch (target) {
    case Target.PUBLICATION_FEES: {
      const chainId = getPolygonChainId()
      const contract = getContract(ContractName.CollectionManager, chainId)
      const additionalAddresses = ADDITIONAL_ALLOWED_CONTRACTS[Target.PUBLICATION_FEES][chainId] ?? []
      const commodity = COMMODITY_BY_TARGET_AND_CHAIN[Target.PUBLICATION_FEES][chainId]
      return {
        allowedContractAddresses: buildAllowedAddresses(
          [contract.address, ...additionalAddresses],
          allowedContracts[Target.PUBLICATION_FEES]
        ),
        allowedFunctionSelectors: new Set([getFunctionSelector(contract.abi, 'createCollection')]),
        allowedCommodities: new Set(commodity ? [commodity] : []),
        allowedNetwork: NETWORK_BY_CHAIN_ID[chainId]
      }
    }
    case Target.DEFAULT:
    default: {
      const chainId = getEthereumChainId()
      const contract = getContract(ContractName.DCLControllerV2, chainId)
      const additionalAddresses = ADDITIONAL_ALLOWED_CONTRACTS[Target.DEFAULT][chainId] ?? []
      const commodity = COMMODITY_BY_TARGET_AND_CHAIN[Target.DEFAULT][chainId]
      return {
        allowedContractAddresses: buildAllowedAddresses([contract.address, ...additionalAddresses], allowedContracts[Target.DEFAULT]),
        allowedFunctionSelectors: new Set([getFunctionSelector(contract.abi, 'register')]),
        allowedCommodities: new Set(commodity ? [commodity] : []),
        allowedNetwork: NETWORK_BY_CHAIN_ID[chainId]
      }
    }
  }
}

/**
 * Asserts that a Wert message only asks the server to sign a transaction against an allowlisted
 * Decentraland contract and function, for the commodity and network the target settles in. The
 * signature the server produces authorizes Wert to broadcast `sc_input_data` to `sc_address`, so
 * every field that ends up signed is pinned here — without this check an authenticated user could
 * obtain a Decentraland-signed order for an arbitrary call, token or network.
 *
 * @param message - The Wert message to be signed.
 * @param target - The signing target (defaults to {@link Target.DEFAULT} when not provided).
 * @param allowedContracts - Extra contract addresses the deployment allowlists per target.
 * @throws {InvalidWertMessageError} When any signed field is outside the allowlist.
 */
export function validateWertMessage(
  message: WertMessage,
  target?: Target,
  allowedContracts: WertAllowedContracts = EMPTY_WERT_ALLOWED_CONTRACTS
): void {
  const effectiveTarget = target === Target.PUBLICATION_FEES ? Target.PUBLICATION_FEES : Target.DEFAULT
  const rules = getRulesForTarget(effectiveTarget, allowedContracts)

  const scAddress = typeof message.sc_address === 'string' ? message.sc_address.toLowerCase() : undefined
  if (!scAddress || !ADDRESS_REGEX.test(scAddress) || !rules.allowedContractAddresses.has(scAddress)) {
    throw new InvalidWertMessageError(`The contract address "${message.sc_address}" is not allowed for the "${effectiveTarget}" target`)
  }

  const scInputData = message.sc_input_data
  if (typeof scInputData !== 'string' || !HEX_CALLDATA_REGEX.test(scInputData) || scInputData.length < SELECTOR_LENGTH) {
    throw new InvalidWertMessageError(`The calldata is not valid hex for the "${effectiveTarget}" target`)
  }
  const selector = scInputData.slice(0, SELECTOR_LENGTH).toLowerCase()
  if (!rules.allowedFunctionSelectors.has(selector)) {
    throw new InvalidWertMessageError(`The requested contract call is not allowed for the "${effectiveTarget}" target`)
  }

  if (!message.network || message.network !== rules.allowedNetwork) {
    throw new InvalidWertMessageError(`The network "${message.network}" is not allowed for the "${effectiveTarget}" target`)
  }

  if (!message.commodity || !rules.allowedCommodities.has(message.commodity)) {
    throw new InvalidWertMessageError(`The commodity "${message.commodity}" is not allowed for the "${effectiveTarget}" target`)
  }
}
