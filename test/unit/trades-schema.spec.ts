import Ajv from 'ajv'
import { ChainId, Network, TradeAssetType, TradeType } from '@dcl/schemas'
import { MAX_ALLOWED_PROOF_LENGTH, MAX_INT32, MAX_TIMESTAMP, TradeCreationSchema } from '../../src/ports/trades/schemas'

const validate = new Ajv({ allErrors: true }).compile(TradeCreationSchema as object)

const ADDRESS = '0x4c09495cd2d4e3d3fa2808eb655d013de426157b'
const PROOF_NODE = '0x' + '22'.repeat(32)

function body(checks: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) {
  return {
    signer: ADDRESS,
    network: Network.MATIC,
    chainId: ChainId.MATIC_MAINNET,
    type: TradeType.BID,
    signature: '0x' + 'ab'.repeat(65),
    checks: {
      uses: 1,
      expiration: Date.now() + 1000,
      effective: Date.now(),
      salt: '0x' + '11'.repeat(32),
      contractSignatureIndex: 0,
      signerSignatureIndex: 0,
      allowedRoot: '0x',
      allowedProof: [],
      externalChecks: [],
      ...checks
    },
    sent: [{ assetType: TradeAssetType.ERC20, contractAddress: ADDRESS, amount: '1', extra: '0x' }],
    received: [{ assetType: TradeAssetType.ERC721, contractAddress: ADDRESS, tokenId: '1', extra: '0x', beneficiary: ADDRESS }],
    ...overrides
  }
}

describe('when validating a trade posted for creation', () => {
  describe('and the body is well formed', () => {
    it('should accept it', () => {
      expect(validate(body())).toBe(true)
    })
  })

  describe.each([Network.ETHEREUM, Network.MATIC])('and the network is %s', network => {
    it('should accept it', () => {
      expect(validate(body({}, { network }))).toBe(true)
    })
  })

  describe('and the network is not one the marketplace serves', () => {
    it('should refuse it', () => {
      expect(validate(body({}, { network: 'NOT_A_NETWORK' }))).toBe(false)
      expect(validate(body({}, { network: '' }))).toBe(false)
    })
  })

  describe('and the network is a lowercase spelling of a served one', () => {
    it('should refuse it', () => {
      expect(validate(body({}, { network: 'matic' }))).toBe(false)
    })
  })

  describe('and the allowed proof is left out or null', () => {
    it('should accept it', () => {
      const { allowedProof: _omitted, ...withoutProof } = body().checks
      expect(validate(body({}, { checks: withoutProof }))).toBe(true)
      expect(validate(body({ allowedProof: null }))).toBe(true)
    })
  })

  describe('and the allowed proof holds bytes32 nodes', () => {
    it('should accept it', () => {
      expect(validate(body({ allowedProof: [PROOF_NODE, '0x' + 'AB'.repeat(32)] }))).toBe(true)
    })
  })

  describe('and an allowed proof node is not a bytes32', () => {
    it('should refuse it', () => {
      expect(validate(body({ allowedProof: ['not a proof node'] }))).toBe(false)
      expect(validate(body({ allowedProof: ['0x' + '22'.repeat(31)] }))).toBe(false)
      expect(validate(body({ allowedProof: ['0x' + '22'.repeat(33)] }))).toBe(false)
      expect(validate(body({ allowedProof: ['0x' + 'zz'.repeat(32)] }))).toBe(false)
    })
  })

  describe('and the allowed proof is longer than any allow-list needs', () => {
    it('should refuse it', () => {
      expect(validate(body({ allowedProof: Array(MAX_ALLOWED_PROOF_LENGTH).fill(PROOF_NODE) }))).toBe(true)
      expect(validate(body({ allowedProof: Array(MAX_ALLOWED_PROOF_LENGTH + 1).fill(PROOF_NODE) }))).toBe(false)
    })
  })

  describe('and the signer is left out', () => {
    let trade: Record<string, unknown>

    beforeEach(() => {
      trade = body()
      delete trade.signer
    })

    it('should refuse it', () => {
      expect(validate(trade)).toBe(false)
    })
  })

  describe.each([
    { check: 'uses', minimum: 1, maximum: MAX_INT32 },
    { check: 'contractSignatureIndex', minimum: 0, maximum: MAX_INT32 },
    { check: 'signerSignatureIndex', minimum: 0, maximum: MAX_INT32 },
    { check: 'expiration', minimum: 0, maximum: MAX_TIMESTAMP },
    { check: 'effective', minimum: 0, maximum: MAX_TIMESTAMP }
  ])('and the $check check', ({ check, minimum, maximum }) => {
    describe.each([minimum, maximum])('and it is %d, a limit of its range', value => {
      it('should accept it', () => {
        expect(validate(body({ [check]: value }))).toBe(true)
      })
    })

    describe.each([minimum - 1, minimum + 0.5, maximum + 1, Number.MAX_SAFE_INTEGER, `${minimum}`, null])('and it is %p', value => {
      it('should refuse it', () => {
        expect(validate(body({ [check]: value }))).toBe(false)
      })
    })
  })

  describe.each([
    { id: 'tokenId', assetType: TradeAssetType.ERC721 },
    { id: 'itemId', assetType: TradeAssetType.COLLECTION_ITEM }
  ])('and an asset carries its $id', ({ id, assetType }) => {
    let asset: Record<string, unknown>

    beforeEach(() => {
      asset = { assetType, contractAddress: ADDRESS, extra: '0x' }
    })

    describe.each(['0', '7', '105312291668557186697918027683670432318895095400549111254310977599', ((1n << 256n) - 1n).toString()])(
      'and it is %s',
      value => {
        it('should accept it both sent and received', () => {
          expect(validate(body({}, { sent: [{ ...asset, [id]: value }] }))).toBe(true)
          expect(validate(body({}, { received: [{ ...asset, [id]: value, beneficiary: ADDRESS }] }))).toBe(true)
        })
      }
    )

    describe.each([
      '',
      ' ',
      '1 ',
      ' 1',
      '1\n',
      '\u00a01',
      '\ufeff1',
      '\u0661',
      '01',
      '+1',
      '-1',
      '1.0',
      '1e2',
      '0x1',
      '1'.repeat(79),
      1,
      null
    ])('and it is %j', value => {
      it('should refuse it both sent and received', () => {
        expect(validate(body({}, { sent: [{ ...asset, [id]: value }] }))).toBe(false)
        expect(validate(body({}, { received: [{ ...asset, [id]: value, beneficiary: ADDRESS }] }))).toBe(false)
      })
    })
  })
})
