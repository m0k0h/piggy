import { describe, expect, it } from 'vitest'
import type { AppState, Lineup, Match, Payment, Player, Serve } from '../../types'
import { allPlayers, balances, currentSet, matchStatus, participants, pot, tally, tileName, upcomingMatches } from '../stats'

const stamp = { createdAt: '2025-10-01T10:00', updatedAt: '2025-10-01T10:00', deletedAt: null }

const player = (id: string, name: string, number = ''): Player => ({
  id,
  name,
  number,
  externalId: null,
  ...stamp,
})

const serve = (id: string, playerId: string, result: Serve['result'], set = 1): Serve => ({
  id,
  matchId: 'm1',
  playerId,
  result,
  set,
  ...stamp,
})

const payment = (id: string, playerId: string, amount: number): Payment => ({
  id,
  playerId,
  amount,
  note: '',
  ...stamp,
})

const match = (id: string, date: string, opponent = 'Rival'): Match => ({
  id,
  date,
  opponent,
  venue: '',
  home: true,
  externalId: null,
  ...stamp,
})

const lineup = (matchId: string, status: Lineup['status'], roster: string[] = []): Lineup => ({
  id: matchId,
  matchId,
  roster,
  status,
  ...stamp,
})

const byId = <T extends { id: string }>(rows: T[]) => Object.fromEntries(rows.map((r) => [r.id, r]))

const state = (rows: Partial<AppState>, fine = 1): AppState => ({
  players: {},
  matches: {},
  lineups: {},
  serves: {},
  payments: {},
  team: { id: 'team', name: 'Equipo', fineAmount: fine, logo: '', ...stamp },
  ...rows,
})

describe('tally', () => {
  it('cuenta dentro y fallos', () => {
    const result = tally([serve('1', 'p1', 'in'), serve('2', 'p1', 'in'), serve('3', 'p1', 'error')])
    expect(result).toEqual({ attempts: 3, errors: 1, in: 2, ratio: 2 / 3 })
  })

  it('deja el ratio en null si no hubo saques', () => {
    expect(tally([]).ratio).toBeNull()
  })
})

describe('balances', () => {
  const base = state({
    players: byId([player('p1', 'Anna'), player('p2', 'Marta')]),
    serves: byId([
      serve('s1', 'p1', 'error'),
      serve('s2', 'p1', 'error'),
      serve('s3', 'p1', 'in'),
      serve('s4', 'p2', 'error'),
    ]),
    payments: byId([payment('pay1', 'p1', 1)]),
  })

  it('resta lo ya pagado a cada jugadora', () => {
    const rows = balances(base)
    const anna = rows.find((r) => r.player.name === 'Anna')
    const marta = rows.find((r) => r.player.name === 'Marta')
    expect(anna).toMatchObject({ owed: 2, paid: 1, pending: 1 })
    expect(marta).toMatchObject({ owed: 1, paid: 0, pending: 1 })
  })

  it('aplica el importe por fallo del equipo', () => {
    const caro = { ...base, team: { ...base.team, fineAmount: 2.5 } }
    expect(balances(caro)[0].owed).toBe(5)
  })

  it('mantiene a quien deja el equipo mientras siga debiendo, para que cuadre la hucha', () => {
    const conBaja = state({
      players: byId([player('p1', 'Anna'), { ...player('p2', 'Marta'), deletedAt: '2025-10-02T10:00' }]),
      serves: byId([serve('s1', 'p1', 'error'), serve('s2', 'p2', 'error'), serve('s3', 'p2', 'error')]),
    })
    const rows = balances(conBaja)
    expect(rows.map((r) => r.player.name).sort()).toEqual(['Anna', 'Marta'])
    expect(rows.reduce((sum, r) => sum + r.pending, 0)).toBe(pot(conBaja).pending)
  })

  it('deja de listar a quien se fue una vez ha pagado', () => {
    const saldada = state({
      players: byId([{ ...player('p2', 'Marta'), deletedAt: '2025-10-02T10:00' }]),
      serves: byId([serve('s1', 'p2', 'error')]),
      payments: byId([payment('pay1', 'p2', 1)]),
    })
    expect(balances(saldada)).toHaveLength(0)
  })

  it('ignora los saques borrados', () => {
    const conBorrados = state({
      players: byId([player('p1', 'Anna')]),
      serves: byId([serve('s1', 'p1', 'error'), { ...serve('s2', 'p1', 'error'), deletedAt: '2025-10-02T10:00' }]),
    })
    expect(balances(conBorrados)[0].owed).toBe(1)
  })
})

describe('pot', () => {
  it('suma la hucha de todo el equipo', () => {
    const result = pot(
      state({
        players: byId([player('p1', 'Anna')]),
        serves: byId([serve('s1', 'p1', 'error'), serve('s2', 'p1', 'error'), serve('s3', 'p1', 'in')]),
        payments: byId([payment('pay1', 'p1', 1)]),
      }),
    )
    expect(result).toEqual({ errors: 2, owed: 2, paid: 1, pending: 1, credit: 0 })
  })

  it('no resta lo pagado de más por una jugadora de la deuda de las demás', () => {
    // Ángela pagó 3 € y lleva 1 fallo: le quedan 2 € a favor. Marta debe 2 €.
    const s = state({
      players: byId([player('p1', 'Ángela'), player('p2', 'Marta')]),
      serves: byId([serve('s1', 'p1', 'error'), serve('s2', 'p2', 'error'), serve('s3', 'p2', 'error')]),
      payments: byId([payment('pay1', 'p1', 3)]),
    })
    const result = pot(s)
    expect(result).toMatchObject({ pending: 2, credit: 2 })
    const listed = balances(s).filter((r) => r.pending > 0)
    expect(listed.reduce((sum, r) => sum + r.pending, 0)).toBe(result.pending)
  })
})

describe('currentSet', () => {
  it('se queda con el set más alto anotado', () => {
    expect(currentSet([serve('1', 'p1', 'in', 1), serve('2', 'p1', 'in', 3)])).toBe(3)
    expect(currentSet([])).toBe(1)
  })
})

describe('estado del partido', () => {
  it('sin convocatoria el partido sigue programado', () => {
    const s = state({ matches: byId([match('m1', '2025-11-10T18:00')]) })
    expect(matchStatus(s, 'm1')).toBe('scheduled')
  })

  it('la convocatoria es la que dice si está en juego o cerrado', () => {
    const s = state({
      matches: byId([match('m1', '2025-11-10T18:00')]),
      lineups: byId([lineup('m1', 'finished', ['p1'])]),
    })
    expect(matchStatus(s, 'm1')).toBe('finished')
  })

  it('una convocatoria borrada devuelve el partido a programado', () => {
    const s = state({
      matches: byId([match('m1', '2025-11-10T18:00')]),
      lineups: byId([{ ...lineup('m1', 'live'), deletedAt: '2025-10-02T10:00' }]),
    })
    expect(matchStatus(s, 'm1')).toBe('scheduled')
  })
})

describe('upcomingMatches', () => {
  it('excluye los finalizados y ordena del más próximo al más lejano', () => {
    const s = state({
      matches: byId([
        match('a', '2025-11-10T18:00'),
        match('b', '2025-10-25T18:00'),
        match('c', '2025-09-01T18:00'),
      ]),
      lineups: byId([lineup('b', 'live'), lineup('c', 'finished')]),
    })
    expect(upcomingMatches(s).map((m) => m.id)).toEqual(['b', 'a'])
  })
})

describe('allPlayers', () => {
  it('ordena por dorsal, y por nombre si no tiene o empata', () => {
    const s = state({
      players: byId([
        player('p1', 'Bea', '10'),
        player('p2', 'Anna', '4'),
        player('p3', 'Clara'),
        player('p4', 'Dora'),
      ]),
    })
    expect(allPlayers(s).map((p) => p.name)).toEqual(['Anna', 'Bea', 'Clara', 'Dora'])
  })
})

describe('participants', () => {
  it('suma a la convocatoria cualquiera que llegara a sacar', () => {
    const s = state({
      players: byId([player('p1', 'Anna'), player('p2', 'Marta')]),
      matches: byId([match('m1', '2025-11-10T18:00')]),
      lineups: byId([lineup('m1', 'live', ['p1'])]),
      serves: byId([serve('s1', 'p2', 'error')]),
    })
    expect(participants(s, 'm1').map((p) => p.name)).toEqual(['Anna', 'Marta'])
  })
})

describe('nombre en las fichas de saque', () => {
  it('sale el nombre corto si lo tiene', () => {
    expect(tileName({ ...player('p1', 'María José Pérez'), shortName: 'Majo' })).toBe('Majo')
  })

  it('sin nombre corto, o con uno en blanco, sale solo el primer nombre', () => {
    expect(tileName(player('p1', 'Lucía García'))).toBe('Lucía')
    expect(tileName(player('p1', 'María José Pérez'))).toBe('María')
    expect(tileName({ ...player('p1', '  Ana  López '), shortName: '  ' })).toBe('Ana')
    expect(tileName(player('p1', 'Irene'))).toBe('Irene')
  })
})
