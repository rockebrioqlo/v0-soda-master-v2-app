/**
 * Sesión W3 (F69): el cierre de caja exige un monto escrito. `efectivo_contado` vacío, omitido, nulo, negativo,
 * decimal o texto → 400 y la caja sigue abierta; 0 escrito a propósito es válido; cierre exacto con diferencia 0;
 * mesero y cocina 403; segundo cierre 409; cierres simultáneos: uno 200 y el resto 409 (nunca 500).
 * Solo corre si no hay una caja abierta ajena (cada caso abre y cierra la suya).
 */
const L = require('./lib.cjs')
const { check, api, eq } = L

exports.correr = async function (ctx) {
  const { carlos, maria, ezio, db } = ctx
  if (ctx.cajaAjena) {
    console.log('\n[caja-cierre] (omitido: hay una caja abierta ajena, no se toca)')
    return
  }
  console.log('\n[caja-cierre] monto obligatorio (F69)')
  const abrir = async (fondo = 1000) => {
    const r = await api(carlos, 'POST', '/api/caja', { fondo_inicial: fondo, notas: ctx.marca })
    const id = (r.json.caja && r.json.caja.id) || r.json.id
    if (!id) throw new Error(`no se pudo abrir la caja (${r.status})`)
    return id
  }
  const cerrar = (id, body) => api(carlos, 'POST', '/api/caja/cerrar', { caja_id: id, ...body })
  const estado = async (id) => (await db`SELECT estado, efectivo_contado::float AS c, diferencia::float AS d FROM soda_master.cajas WHERE id=${id}::uuid`)[0]
  let id = null
  try {
    id = await abrir(1000)
    const malos = [
      ['omitido', {}],
      ['nulo', { efectivo_contado: null }],
      ['vacío (texto)', { efectivo_contado: '' }],
      ['negativo', { efectivo_contado: -1 }],
      ['decimal', { efectivo_contado: 10.5 }],
      ['texto', { efectivo_contado: 'abc' }],
    ]
    for (const [nombre, body] of malos) {
      const r = await cerrar(id, body)
      check(`efectivo_contado ${nombre} → 400 y la caja sigue abierta`, r.status === 400 && (await estado(id)).estado === 'abierta', r)
    }
    check('mesero y cocina no cierran la caja → 403', (await api(maria, 'POST', '/api/caja/cerrar', { caja_id: id, efectivo_contado: 1000 })).status === 403 && (await api(ezio, 'POST', '/api/caja/cerrar', { caja_id: id, efectivo_contado: 1000 })).status === 403)
    const cero = await cerrar(id, { efectivo_contado: 0, notas: ctx.marca })
    const e0 = await estado(id)
    check('0 escrito a propósito es válido: cierra con faltante igual al esperado', cero.status === 200 && Number(cero.json.diferencia) === -1000 && e0.estado === 'cerrada' && e0.c === 0, cero)
    check('segundo cierre de la misma caja → 409', (await cerrar(id, { efectivo_contado: 1000 })).status === 409)

    id = await abrir(2500)
    const ok = await cerrar(id, { efectivo_contado: 2500, notas: ctx.marca })
    check('cierre exacto: diferencia 0', ok.status === 200 && Number(ok.json.diferencia) === 0 && (await estado(id)).d === 0, ok)

    for (let ronda = 1; ronda <= 3; ronda++) {
      id = await abrir(1000)
      const rs = await Promise.all([1, 2, 3].map(() => cerrar(id, { efectivo_contado: 1000, notas: ctx.marca })))
      const n200 = rs.filter((r) => r.status === 200).length
      const n409 = rs.filter((r) => r.status === 409).length
      const cierres = Number((await db`SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE caja_id=${id}::uuid AND tipo='cierre'`)[0].n)
      check(`carrera ronda ${ronda}: 3 cierres simultáneos → 1 gana, 2 dan 409 (nunca 500) y un solo movimiento de cierre`, n200 === 1 && n409 === 2 && cierres === 1, rs.map((r) => r.status))
    }
  } finally {
    const ab = await db`SELECT id::text AS id FROM soda_master.cajas WHERE estado='abierta'`
    for (const c of ab) await cerrar(c.id, { efectivo_contado: 1000, notas: ctx.marca })
  }
  check('no quedó ninguna caja abierta', Number((await db`SELECT count(*)::int AS n FROM soda_master.cajas WHERE estado='abierta'`)[0].n) === 0)
}
