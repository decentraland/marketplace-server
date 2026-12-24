import { RequestError, rejectCanonicalField, rejectIfSigner, requireCanonicalField, requireSigner } from '@dcl/crypto-middleware'

/** The intent the explorer auto-signs on every realm connect (the comms handshake). */
const EXPLORER_COMMS_HANDSHAKE_INTENT = 'dcl:explorer:comms-handshake'

/**
 * `@dcl/crypto-middleware` 6.0.0 stopped canonicalizing metadata: it now reaches the validator
 * exactly as the client signed it, so a plain `===` on `signer` or `intent` reads a re-spelled
 * value as something the request is not. The predicates below refuse a non-canonical value instead
 * of folding it, so the comparison that follows is meaningful. Nothing here rewrites what arrived.
 */
const isNotKernelSceneSigner = rejectIfSigner('decentraland-kernel-scene')
const isNotCommsHandshake = rejectCanonicalField('intent', EXPLORER_COMMS_HANDSHAKE_INTENT)

export function validateNotKernelSceneSigner(metadata: Record<string, any> | undefined) {
  if (metadata && !isNotKernelSceneSigner(metadata)) {
    throw new RequestError('Invalid signer', 400)
  }
  // The explorer auto-signs the comms-handshake intent on every realm connect over a payload that
  // binds neither host nor body. None of the routes guarded by this validator mints a comms
  // credential, so refuse it (folding-safe). Routes on `validateAuthMetadata` are a separate gate
  // and already refuse the handshake through their signer allowlist (it is signed as `dcl:explorer`),
  // whether or not they also pin an intent.
  if (metadata && !isNotCommsHandshake(metadata)) {
    throw new RequestError('Invalid auth intent to perform this operation', 400)
  }
  return true
}

export function validateAuthMetadata(signer: string | string[], intent: string | undefined) {
  // Built once, outside the returned validator: both helpers throw at construction on a
  // non-canonical value, so a bad route definition fails at startup rather than per request.
  const isAllowedSigner = requireSigner(...(Array.isArray(signer) ? signer : [signer]))
  const isAllowedIntent = intent ? requireCanonicalField('intent', intent) : undefined

  return (metadata: Record<string, any> | undefined) => {
    if (!metadata || !isAllowedSigner(metadata)) {
      throw new RequestError('Invalid auth signer', 400)
    }

    if (isAllowedIntent && !isAllowedIntent(metadata)) {
      throw new RequestError('Invalid auth intent to perform this operation', 400)
    }

    return true
  }
}
