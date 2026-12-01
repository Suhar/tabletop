import type { AxialCoordinates } from '@tabletop/common'
import { type EarendelBoard, getHex, neighborsOf, neighborsThrough } from '../model/board.js'
import {
    CARRIER_LEVEL,
    type Piece,
    PIECE_POWER,
    PieceLevel,
    PieceType,
    powerOf
} from '../model/pieces.js'
import { shieldedByBastion } from './specials.js'
import { relayStationsOf } from './lineOfSight.js'
import { ruleInForce } from './rules.js'
import { TechnologyEffectKind } from '../model/technology.js'
import type { ShotRecoil } from '../model/attack.js'

export enum AttackOutcome {
    Destroyed = 'destroyed',
    Damaged = 'damaged'
}

function fighterPowerAmong(
    board: EarendelBoard,
    hexes: AxialCoordinates[],
    playerId: string
): number {
    return hexes.reduce((total, coords) => {
        const piece = getHex(board, coords)?.piece
        return piece?.playerId === playerId && piece.type === PieceType.Fighter
            ? total + powerOf(piece)
            : total
    }, 0)
}

// The piece's own fighters beside it, a gate pair counting as one place (rules.md, Escort).
export function escortPower(board: EarendelBoard, coords: AxialCoordinates): number {
    const piece = getHex(board, coords)?.piece
    if (!piece) return 0
    return fighterPowerAmong(board, neighborsThrough(board, coords), piece.playerId)
}

// A gate does not carry an attack, so only the attacker's fighters on adjacent hexes count.
export function attackingPower(
    board: EarendelBoard,
    coords: AxialCoordinates,
    attackerId: string
): number {
    return fighterPowerAmong(board, neighborsOf(coords), attackerId)
}

export function escortHolds(
    board: EarendelBoard,
    coords: AxialCoordinates,
    attackerId: string
): boolean {
    const escort = escortPower(board, coords)
    return escort > 0 && attackingPower(board, coords, attackerId) <= escort
}

export function attackOutcome(attacker: Piece, target: Piece): AttackOutcome | undefined {
    // A torpedo takes one station or bastion, whoever owns it, and nothing else (rules.md,
    // Gamma Torpedo).
    if (attacker.torpedo) {
        return target.type === PieceType.Station || target.type === PieceType.Bastion
            ? AttackOutcome.Destroyed
            : undefined
    }
    if (attacker.playerId === target.playerId) return undefined
    // A station is a structure, not a ship: only a torpedo removes one, as with a bastion.
    if (target.type === PieceType.Station || target.type === PieceType.Bastion) return undefined
    // A carrier takes a fighter of its own level to touch.
    if (target.type === PieceType.Carrier && powerOf(attacker) < CARRIER_LEVEL) return undefined
    // Terraformers and relays are out of the fight entirely, like stations.
    if (target.type === PieceType.Terraformer || target.type === PieceType.Relay) return undefined

    const level = target.level ?? PIECE_POWER[PieceType.Fighter]
    return target.type === PieceType.Fighter && level > PieceLevel.One
        ? AttackOutcome.Damaged
        : AttackOutcome.Destroyed
}

export function shotRecoils(attacker: Piece, target: Piece): boolean {
    return (
        !attacker.torpedo &&
        target.type === PieceType.Fighter &&
        powerOf(target) > powerOf(attacker)
    )
}

export function shotRecoilsAt(
    board: EarendelBoard,
    attackerCoords: AxialCoordinates,
    targetCoords: AxialCoordinates
): boolean {
    const attacker = getHex(board, attackerCoords)?.piece
    const target = getHex(board, targetCoords)?.piece
    return attacker !== undefined && target !== undefined && shotRecoils(attacker, target)
}

export function canAttack(attacker: Piece, target: Piece): boolean {
    return attackOutcome(attacker, target) !== undefined
}

export function attackOutcomeAt(
    board: EarendelBoard,
    attackerCoords: AxialCoordinates,
    targetCoords: AxialCoordinates
): AttackOutcome | undefined {
    const attacker = getHex(board, attackerCoords)?.piece
    const target = getHex(board, targetCoords)?.piece
    if (!attacker || !target) return undefined
    // A torpedo is a blast, not a shot: neither an escort nor a relay's cover turns it. Under
    // No Quarter (rules.md, Elevated technologies) fighters' escorts protect nobody; a
    // bastion's shield holds regardless.
    if (!attacker.torpedo) {
        if (
            !ruleInForce(board, TechnologyEffectKind.NoQuarter) &&
            escortHolds(board, targetCoords, attacker.playerId)
        ) {
            return undefined
        }
        if (shieldedByBastion(board, targetCoords)) return undefined
        if (relayStationsOf(board, targetCoords).length > 0) return undefined
    }

    return attackOutcome(attacker, target)
}

// The stations, and bastions, a torpedo placed at coords could take with it.
export function torpedoTargets(board: EarendelBoard, coords: AxialCoordinates): AxialCoordinates[] {
    return neighborsOf(coords).filter((neighbor) => {
        const type = getHex(board, neighbor)?.piece?.type
        return type === PieceType.Station || type === PieceType.Bastion
    })
}

export function isTorpedoAt(board: EarendelBoard, coords: AxialCoordinates): boolean {
    return getHex(board, coords)?.piece?.torpedo === true
}

export function attackableTargets(
    board: EarendelBoard,
    coords: AxialCoordinates,
    playerId: string
): AxialCoordinates[] {
    const attacker = getHex(board, coords)?.piece
    if (attacker?.type !== PieceType.Fighter || attacker.playerId !== playerId) return []

    return neighborsOf(coords).filter(
        (neighbor) => attackOutcomeAt(board, coords, neighbor) !== undefined
    )
}

export type ShotResult = {
    target: Piece
    damaged: boolean
    levelAfter?: number
    spent?: Piece
    recoil?: ShotRecoil
}

// A Railgun shot (destroyOutright) destroys whatever it could damage, and never recoils.
export function resolveShot(
    board: EarendelBoard,
    attackerCoords: AxialCoordinates,
    targetCoords: AxialCoordinates,
    destroyOutright = false
): ShotResult | undefined {
    const hex = getHex(board, targetCoords)
    const target = hex?.piece
    if (!hex || !target) return undefined

    const outcome = attackOutcomeAt(board, attackerCoords, targetCoords)
    if (!outcome) return undefined

    // A torpedo goes with its target.
    const attackerHex = getHex(board, attackerCoords)
    const attacker = attackerHex?.piece
    if (attackerHex && attacker?.torpedo) {
        attackerHex.piece = undefined
        hex.piece = undefined
        return { target, damaged: false, spent: attacker }
    }

    const recoil =
        attackerHex && attacker && !destroyOutright && shotRecoils(attacker, target)
            ? recoilOn(attackerHex, attacker)
            : undefined

    const damaged = outcome === AttackOutcome.Damaged && !destroyOutright
    if (damaged) {
        const levelAfter = (target.level ?? PieceLevel.Two) - 1
        hex.piece = { ...target, level: levelAfter }
        return { target, damaged: true, levelAfter, ...(recoil ? { recoil } : {}) }
    }

    hex.piece = undefined
    return { target, damaged: false, ...(recoil ? { recoil } : {}) }
}

function recoilOn(attackerHex: { piece?: Piece }, attacker: Piece): ShotRecoil {
    const levelAfter = powerOf(attacker) - 1
    if (levelAfter < PieceLevel.One) {
        attackerHex.piece = undefined
        return { piece: attacker }
    }
    attackerHex.piece = { ...attacker, level: levelAfter }
    return { piece: attacker, levelAfter }
}
