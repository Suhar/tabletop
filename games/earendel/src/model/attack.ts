import * as Type from 'typebox'
import { AxialCoordinates } from '@tabletop/common'
import { Piece } from './pieces.js'

export type PendingAttack = Type.Static<typeof PendingAttack>
export const PendingAttack = Type.Object({
    playerId: Type.String(),
    fighterCoords: AxialCoordinates,
    targets: Type.Array(AxialCoordinates)
})

// What firing on a stronger fighter cost the shooter (rules.md, Attack). No levelAfter: it was
// destroyed.
export type ShotRecoil = Type.Static<typeof ShotRecoil>
export const ShotRecoil = Type.Object({
    piece: Piece,
    levelAfter: Type.Optional(Type.Number())
})
