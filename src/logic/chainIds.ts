import { ChainId, Network } from '@dcl/schemas'
import { SquidNetwork } from '../types'

export const getPolygonChainId = () => parseInt(process.env.POLYGON_CHAIN_ID || ChainId.MATIC_MAINNET.toString()) as ChainId

export const getEthereumChainId = () => parseInt(process.env.ETHEREUM_CHAIN_ID || ChainId.ETHEREUM_MAINNET.toString()) as ChainId

export const getNetworkChainId = (network: Network | SquidNetwork) => {
  if (network === SquidNetwork.POLYGON || network === Network.MATIC) {
    return getPolygonChainId()
  } else {
    return getEthereumChainId()
  }
}

/**
 * The network a chain belongs to, for the chains a trade can be signed on (mainnet and Sepolia, Polygon
 * and Amoy, as `getRPCUrlByChainId` serves them); undefined for any other chain.
 */
export const getNetworkOfChainId = (chainId: number): Network.ETHEREUM | Network.MATIC | undefined => {
  switch (chainId) {
    case ChainId.ETHEREUM_MAINNET:
    case ChainId.ETHEREUM_SEPOLIA:
      return Network.ETHEREUM
    case ChainId.MATIC_MAINNET:
    case ChainId.MATIC_AMOY:
      return Network.MATIC
    default:
      return undefined
  }
}

export const getNetwork = (network: Network.ETHEREUM | Network.MATIC | SquidNetwork): Network.ETHEREUM | Network.MATIC => {
  if (network === SquidNetwork.POLYGON || network === Network.MATIC) {
    return Network.MATIC
  }
  return Network.ETHEREUM
}
