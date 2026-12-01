/**
 * Sesión 30 (F79): el cierre de caja es atómico. El esperado y el cierre van en UNA transacción que toma la fila de la
 * caja con `FOR UPDATE`, y los cobros en efectivo, los cobros retroactivos y los retiros/depósitos la toman con
 * `FOR SHARE`: un movimiento concurrente o entra antes y se cuenta en el esperado, o ve la caja cerrada y responde 409
 * (`CAJA_CERRADA` / `CAJA_NO_ABIERTA`); nunca queda en una caja ya cerrada sin contarse.
 *
 * Invariante que se comprueba en la base tras cada carrera: el esperado RECALCULADO desde los movimientos
 * (fondo + venta_efectivo + deposito − vuelto − retiro) es igual a `efectivo_contado − diferencia` guardado al cerrar.
 * Si un movimiento hubiera entrado después de calcular el esperado, no coincidirían.
 *
 * Cubre: un cobro en curso (transacción real con `FOR SHARE` y una espera) que el cierre debe esperar y contar; el cobro
 * que llega con la caja ya cerrada (409); carreras de 3 rondas cobro en efectivo + retiro + depósito contra el cierre;
 * cierres dobles con contados distintos; cobro sin caja contra el cierre; y comprobaciones estáticas del código.
 * Solo corre si no hay una caja abierta ajena ni cobros sin caja pendientes ajenos.
 */
const fs = require('fs')
const path = require('path')
const L = require('./lib.cjs')
const { check, api, enviar, it, sleep } = L

exports.nombre = 'caja-atomica'

const RAIZ = path.resolve(__dirname, '..', '..')

exports.correr = async function (ctx) {
  const { f, mesa, carlos, maria, db } = ctx
  if (ctx.cajaAjena) {
    console.log('\n[caja-atomica] (omitido: hay una caja abierta ajena, no se toca)')
    return
  }
  const pend0 = Number((await db`SELECT count(*)::int AS n FROM soda_master.cobros_sin_caja WHERE caja_id IS NULL`)[0].n)
  if (pend0 > 0) {
    console.log('\n[caja-atomica] (omitido: hay cobros sin caja pendientes ajenos, no se tocan)')
    return
  }
  const pagar = (body) => api(carlos, 'POST', '/api/pagos', body)
  const abrir = async (fondo = 1000, extra = {}) => {
    const r = await api(carlos, 'POST', '/api/caja', { fondo_inicial: fondo, notas: ctx.marca, ...extra })
    const id = (r.json.caja && r.json.caja.id) || r.json.id
    if (!id) throw new Error(`no se pudo abrir la caja (${r.status}): ${JSON.stringify(r.json)}`)
    return id
  }
  const cerrar = (id, contado) => api(carlos, 'POST', '/api/caja/cerrar', { caja_id: id, efectivo_contado: contado, notas: ctx.marca })
  const mov = (tipo, monto) => api(carlos, 'POST', '/api/caja/movimiento', { tipo, monto, descripcion: ctx.marca })
  const orden = async (n) => (await enviar(maria, { mesa_id: mesa[n], items: [it(f.pP, 1)] })).json.orden.id
  const filaCaja = async (id) => (await db`
    SELECT estado, efectivo_contado::float AS contado, diferencia::float AS dif, fondo_inicial::float AS fondo
    FROM soda_master.cajas WHERE id = ${id}::uuid`)[0]
  /** esperado recalculado desde los movimientos (igual que getCajaConResumen) */
  const esperadoReal = async (id) => Number((await db`
    SELECT (c.fondo_inicial + COALESCE(SUM(CASE WHEN m.tipo IN ('venta_efectivo','deposito') THEN m.monto
                                                WHEN m.tipo IN ('vuelto','retiro') THEN -m.monto ELSE 0 END), 0))::float AS e
    FROM soda_master.cajas c LEFT JOIN soda_master.movimientos_caja m ON m.caja_id = c.id
    WHERE c.id = ${id}::uuid GROUP BY c.id`)[0].e)
  const cuadra = async (id) => {
    const c = await filaCaja(id)
    return c.estado === 'cerrada' && Math.abs((c.contado - c.dif) - (await esperadoReal(id))) < 0.001
  }
  const nMov = async (id, pagoId) => Number((await db`
    SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE caja_id = ${id}::uuid AND pago_id = ${pagoId}::uuid`)[0].n)
  const abiertas = async () => Number((await db`SELECT count(*)::int AS n FROM soda_master.cajas WHERE estado = 'abierta'`)[0].n)
  const pendientes = async () => (await db`
    SELECT count(*)::int AS n, COALESCE(SUM(efectivo_recibido - vuelto), 0)::float AS neto
    FROM soda_master.cobros_sin_caja WHERE caja_id IS NULL`)[0]

  await L.limpiarMesas(ctx)
  await L.reponer(ctx, L.BIG)

  // ───────────── estático ─────────────
  console.log('\n[caja-atomica] el código (comprobación estática)')
  const dbts = fs.readFileSync(path.join(RAIZ, 'lib', 'db.ts'), 'utf8')
  const cuerpo = (ini, fin) => dbts.slice(dbts.indexOf(ini), dbts.indexOf(fin))
  const cerrarSrc = cuerpo('async cerrarCaja(', 'async getHistorialCajas(')
  const movSrc = cuerpo('async registrarMovimientoCaja(', 'async cerrarCaja(')
  check('cerrarCaja es UNA transacción: candado FOR UPDATE de la caja, assert y UPDATE con el esperado en SQL', /sql\.transaction\(\[/.test(cerrarSrc) && /estado = 'abierta' FOR UPDATE/.test(cerrarSrc) && /assert_cobro/.test(cerrarSrc) && /efectivo_contado = \$\{contado\}::numeric/.test(cerrarSrc) && !/getCajaConResumen/.test(cerrarSrc))
  check('cerrarCaja inserta el movimiento cierre en la misma transacción (no hay un INSERT fuera de sql.transaction)', (cerrarSrc.match(/INSERT INTO soda_master\.movimientos_caja/g) || []).length === 1 && cerrarSrc.indexOf('INSERT INTO soda_master.movimientos_caja') < cerrarSrc.indexOf(']))'))
  check('registrarMovimientoCaja es UN statement con la caja abierta tomada con FOR SHARE (sin leer la caja en otro await)', /FOR SHARE/.test(movSrc) && !/getCajaAbierta/.test(movSrc) && (movSrc.match(/await sql`/g) || []).length === 1)
  check('el cobro en efectivo y el retroactivo siguen tomando la caja abierta con FOR SHARE', (dbts.match(/FROM soda_master\.cajas WHERE estado = 'abierta' FOR SHARE/g) || []).length === 2)

  let cajaId = null
  const cerrarSueltas = async () => {
    for (const c of await db`SELECT id::text AS id FROM soda_master.cajas WHERE estado = 'abierta'`) await cerrar(c.id, 0)
  }
  try {
    // ───────────── cobro en curso: el cierre lo espera y lo cuenta ─────────────
    console.log('\n[caja-atomica] cobro en curso (transacción con FOR SHARE) contra el cierre')
    cajaId = await abrir(1000)
    // Simula un cobro lento: toma la caja con FOR SHARE, inserta su venta_efectivo y tarda 2,5 s en confirmar.
    const lento = db.transaction([
      db`SELECT id FROM soda_master.cajas WHERE id = ${cajaId}::uuid AND estado = 'abierta' FOR SHARE`,
      db`INSERT INTO soda_master.movimientos_caja (caja_id, tipo, monto, usuario_nombre, descripcion)
         VALUES (${cajaId}::uuid, 'venta_efectivo', 700, 'prueba', ${ctx.marca + ' cobro en curso'})`,
      db`SELECT pg_sleep(2.5)`,
    ])
    await sleep(500)
    const t0 = Date.now()
    const cierre = await cerrar(cajaId, 1000)
    const espera = Date.now() - t0
    await lento
    check('el cierre ESPERA al cobro en curso y lo cuenta: esperado 1.700, diferencia −700 (el cajero contó sin ese cobro)', cierre.status === 200 && Number(cierre.json.esperado) === 1700 && Number(cierre.json.diferencia) === -700 && espera >= 1500, { status: cierre.status, json: cierre.json, espera })
    check('invariante: el esperado recalculado coincide con contado − diferencia', await cuadra(cajaId))

    // ───────────── el cobro llega con la caja ya cerrada ─────────────
    console.log('\n[caja-atomica] cobro y movimientos con la caja ya cerrada')
    const o = await orden(2)
    const tarde = await pagar({ orden_id: o, metodo: 'efectivo', monto_esperado: 1500 })
    check('cobro en efectivo con la caja cerrada → 409 CAJA_CERRADA, sin pago ni movimiento', tarde.status === 409 && tarde.json.codigo === 'CAJA_CERRADA' && (await db`SELECT count(*)::int AS n FROM soda_master.pagos WHERE orden_id = ${o}::uuid`)[0].n === 0, tarde)
    const rr = await mov('retiro', 100)
    const rd = await mov('deposito', 100)
    check('retiro y depósito con la caja cerrada → 409 y nada insertado', rr.status === 409 && rd.status === 409 && (await esperadoReal(cajaId)) === 1700, [rr.status, rd.status])
    const otro = await cerrar(cajaId, 1700)
    check('cerrar de nuevo la caja cerrada → 409 y no cambia contado ni diferencia', otro.status === 409 && (await filaCaja(cajaId)).contado === 1000 && (await filaCaja(cajaId)).dif === -700, otro)
    await pagar({ orden_id: o, metodo: 'tarjeta', monto_esperado: 1500 })

    // ───────────── carreras reales: cobros + retiro + depósito contra el cierre ─────────────
    console.log('\n[caja-atomica] carreras: 3 cobros en efectivo + retiro + depósito contra el cierre')
    let ganoCobro = 0
    let ganoCierre = 0
    for (let ronda = 1; ronda <= 3; ronda++) {
      await L.limpiarMesas(ctx)
      cajaId = await abrir(1000)
      const ords = []
      for (const n of [2, 3, 5]) ords.push(await orden(n))
      // el cierre arranca a la vez (ronda 1), un poco antes que los cobros (2) o después (3): unas rondas lo gana el cierre y otras los cobros
      const retraso = [[0, 0, 0, 0, 0], [350, 350, 350, 350, 350], [0, 200, 500, 700, 900]][ronda - 1]
      const lanzar = (i, fn) => sleep(retraso[i]).then(fn)
      const tareas = [
        ...ords.map((id, i) => lanzar(i, () => pagar({ orden_id: id, metodo: 'efectivo', monto_esperado: 1500 }))),
        lanzar(3, () => mov('retiro', 200)),
        lanzar(4, () => mov('deposito', 300)),
      ]
      if (ronda === 2) tareas.unshift(cerrar(cajaId, 1000))
      else tareas.unshift(sleep(ronda === 1 ? 150 : 0).then(() => cerrar(cajaId, 1000)))
      const rs = await Promise.all(tareas)
      const [rc, ...resto] = rs
      const rp = resto.slice(0, 3)
      const [rret, rdep] = resto.slice(3)
      check(`ronda ${ronda}: ninguna respuesta es 500 (cierre 200; cobros 201 o 409 CAJA_CERRADA; movimientos 201 o 409)`, rc.status === 200 && rp.every((r) => r.status === 201 || (r.status === 409 && r.json.codigo === 'CAJA_CERRADA')) && [rret, rdep].every((r) => r.status === 201 || r.status === 409), rs.map((r) => [r.status, r.json && r.json.codigo]))
      const aceptados = rp.filter((r) => r.status === 201)
      const rechazados = rp.filter((r) => r.status !== 201)
      aceptados.length > 0 && ganoCobro++
      rechazados.length > 0 && ganoCierre++
      console.log(`  · ronda ${ronda}: cobros aceptados ${aceptados.length}, rechazados ${rechazados.length}; retiro ${rret.status}, depósito ${rdep.status}`)
      check(`ronda ${ronda}: cada cobro aceptado quedó en ESTA caja una vez (venta_efectivo) y cada rechazado no dejó pago ni movimiento`, (await Promise.all(rp.map(async (r, i) => {
        if (r.status === 201) return (await nMov(cajaId, r.json.id)) === 1
        return Number((await db`SELECT count(*)::int AS n FROM soda_master.pagos WHERE orden_id = ${ords[i]}::uuid`)[0].n) === 0
      }))).every(Boolean), rp.map((r) => r.status))
      const retiros = Number((await db`SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE caja_id = ${cajaId}::uuid AND tipo = 'retiro' AND descripcion = ${ctx.marca}`)[0].n)
      const depositos = Number((await db`SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE caja_id = ${cajaId}::uuid AND tipo = 'deposito' AND descripcion = ${ctx.marca}`)[0].n)
      check(`ronda ${ronda}: el retiro y el depósito están en la caja si respondieron 201 y no están si respondieron 409`, retiros === (rret.status === 201 ? 1 : 0) && depositos === (rdep.status === 201 ? 1 : 0), { retiros, depositos })
      check(`ronda ${ronda}: invariante: el esperado recalculado coincide con contado − diferencia (ningún movimiento fuera del cierre)`, await cuadra(cajaId), { caja: await filaCaja(cajaId), esperado: await esperadoReal(cajaId) })
      for (let i = 0; i < ords.length; i++) if (rp[i].status !== 201) await pagar({ orden_id: ords[i], metodo: 'tarjeta', monto_esperado: 1500 })
    }
    console.log(`  · ganó algún cobro en ${ganoCobro} ronda(s); el cierre dejó fuera a algún cobro en ${ganoCierre} ronda(s)`)

    // ───────────── cierres dobles con contados distintos ─────────────
    console.log('\n[caja-atomica] cierres simultáneos con contados distintos')
    for (let ronda = 1; ronda <= 3; ronda++) {
      await L.limpiarMesas(ctx)
      cajaId = await abrir(1000)
      const contados = [1000, 1100, 1200]
      const rs = await Promise.all(contados.map((c) => cerrar(cajaId, c)))
      const ganadora = rs.findIndex((r) => r.status === 200)
      const c = await filaCaja(cajaId)
      const cierres = Number((await db`SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE caja_id = ${cajaId}::uuid AND tipo = 'cierre'`)[0].n)
      check(`ronda ${ronda}: 3 cierres con contados distintos → 1×200 y 2×409; queda el contado y la diferencia del ganador y un solo movimiento de cierre`, rs.filter((r) => r.status === 200).length === 1 && rs.filter((r) => r.status === 409).length === 2 && c.contado === contados[ganadora] && c.dif === contados[ganadora] - 1000 && cierres === 1, { estados: rs.map((r) => r.status), c, cierres })
      check(`ronda ${ronda}: invariante del esperado`, await cuadra(cajaId))
    }

    // ───────────── cobro sin caja contra el cierre ─────────────
    console.log('\n[caja-atomica] cobro sin caja contra el cierre')
    const sin = { motivo: 'conteo_dinero' }
    for (let ronda = 1; ronda <= 3; ronda++) {
      await L.limpiarMesas(ctx)
      cajaId = await abrir(1000)
      const o2 = await orden(2)
      const retraso = [0, 250, 600][ronda - 1]
      const [rc, rp] = await Promise.all([cerrar(cajaId, 1000), sleep(retraso).then(() => pagar({ orden_id: o2, metodo: 'efectivo', monto_esperado: 1500, efectivo_recibido: 2000, sin_caja: sin }))])
      const pend = await pendientes()
      check(`ronda ${ronda}: el cierre da 200; el cobro sin caja da 201 (la caja ya estaba cerrada) o 409 CAJA_ABIERTA (aún abierta), nunca 500`, rc.status === 200 && (rp.status === 201 || (rp.status === 409 && rp.json.codigo === 'CAJA_ABIERTA')), [rc.status, rp.status, rp.json && rp.json.codigo])
      check(`ronda ${ronda}: ${rp.status === 201 ? 'quedó UN pendiente de 1.500 neto y la caja cerrada no lo cuenta' : 'no quedó ningún pendiente'} y la caja cuadra`, (rp.status === 201 ? pend.n === 1 && pend.neto === 1500 && (await esperadoReal(cajaId)) === 1000 : pend.n === 0) && (await cuadra(cajaId)), { pend, esperado: await esperadoReal(cajaId) })
      if (rp.status === 201) {
        // la próxima caja lo asigna y cuadra con diferencia 0
        const sig = await abrir(500, { confirmar_sin_caja: pend.neto })
        const cc = await cerrar(sig, 500 + pend.neto)
        check(`ronda ${ronda}: la caja siguiente asigna el pendiente y cierra con esperado ${500 + pend.neto} y diferencia 0`, cc.status === 200 && Number(cc.json.diferencia) === 0 && (await pendientes()).n === 0, cc.json)
      } else {
        await pagar({ orden_id: o2, metodo: 'tarjeta', monto_esperado: 1500 })
      }
    }
  } finally {
    await L.limpiarMesas(ctx)
    await cerrarSueltas()
    const resto = await pendientes()
    if (resto.n > 0 && (await abiertas()) === 0) {
      const id = await abrir(0, { confirmar_sin_caja: resto.neto })
      await cerrar(id, resto.neto)
    }
  }
  check('al terminar no queda caja abierta ni cobros sin caja pendientes', (await abiertas()) === 0 && (await pendientes()).n === 0)
}
