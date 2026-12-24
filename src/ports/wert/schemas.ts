import { JSONSchema } from '@dcl/schemas'
import { WertMessage } from './signer/types'
import { Target } from './types'

/**
 * Validation shape for the `POST /v1/wert/sign` body. Only the fields the handler depends on are
 * declared; the Wert session accepts many optional fields, so additional properties are allowed.
 */
type WertSignBody = {
  message: WertMessage
  session: { flow_type: string }
  target?: Target
}

// The object is authored structurally and cast once at the end: the default Ajv instance used by the
// schema validator ignores the OpenAPI `nullable` keyword that `JSONSchema` expects for optional
// fields, so `target` is expressed with `type: ['string', 'null']` (which Ajv honours at runtime) and
// that shape does not line up with the generated `JSONSchema<WertSignBody>` type.
export const WertSignBodySchema = {
  type: 'object',
  properties: {
    message: {
      type: 'object',
      properties: {
        address: { type: 'string' },
        commodity: { type: 'string' },
        commodity_amount: { type: 'number' },
        network: { type: 'string' },
        sc_address: { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' },
        sc_input_data: { type: 'string', pattern: '^0x([0-9a-fA-F]{2})+$' }
      },
      required: ['address', 'commodity', 'commodity_amount', 'network', 'sc_address', 'sc_input_data'],
      additionalProperties: false
    },
    session: {
      type: 'object',
      properties: {
        flow_type: { type: 'string', enum: ['simple', 'simple_full_restrict'] }
      },
      required: ['flow_type'],
      additionalProperties: true
    },
    // `type` includes `null` so an explicit `target: null` is accepted (the handler treats it as the
    // default target); null has to be an allowed type and enum member since the validator ignores
    // `nullable`.
    target: {
      type: ['string', 'null'],
      enum: [Target.DEFAULT, Target.PUBLICATION_FEES, null]
    }
  },
  required: ['message', 'session'],
  additionalProperties: false
} as unknown as JSONSchema<WertSignBody>
