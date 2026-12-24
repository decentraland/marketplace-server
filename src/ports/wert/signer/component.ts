import { signSmartContractData } from '@wert-io/widget-sc-signer'
import { Target } from '../types'
import { IWertSignerComponent, WertMessage } from './types'
import { EMPTY_WERT_ALLOWED_CONTRACTS, validateWertMessage, WertAllowedContracts } from './validation'

export function createWertSigner({
  privateKey,
  publicationFeesPrivateKey,
  allowedContracts = EMPTY_WERT_ALLOWED_CONTRACTS
}: {
  privateKey: string
  publicationFeesPrivateKey: string
  allowedContracts?: WertAllowedContracts
}): IWertSignerComponent {
  function signMessage(message: WertMessage, target?: Target): string {
    validateWertMessage(message, target, allowedContracts)
    const targetPrivateKey = target === Target.PUBLICATION_FEES ? publicationFeesPrivateKey : privateKey
    const signedData = signSmartContractData(message, targetPrivateKey)
    return signedData.signature
  }

  return {
    signMessage
  }
}
