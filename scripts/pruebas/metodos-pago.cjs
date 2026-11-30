/**
 * Sesión 27 (W2): métodos de pago `transferencia`, `tarjeta_manual` y `wibo` ("pagado con Wibo").
 *
 * Qué comprueba (lo llama `cobro.cjs`; también `--modulo=cobro`):
 *  - el cobro con cada método nuevo sin caja abierta (ninguno la necesita) y que ninguno escribe en `movimientos_caja`;
 *  - validación (400): método inválido, `wibo` sin referencia, referencia con espacios o con forma de número de tarjeta,
 *    demasiado larga o con caracteres raros, `wibo` con propina, métodos sin efectivo con `efectivo_recibido`;
 *  - monto manipulado (409 con el monto del servidor), doble cobro (409 y una sola fila de auditoría);
 *  - roles: mesero y cocina 403, sin sesión 401;
 *  - `wibo` deja una fila en `auditoria_admin` (acción `cobro_wibo`) con solo orden, pago, monto y referencia;
 *  - cobro parcial por ítem y por cantidad, y cuenta dividida, con métodos nuevos;
 *  - caja: efectivo mezclado con los métodos nuevos, el efectivo esperado solo cuenta el efectivo y el cierre queda con diferencia 0;
 *  - cobro de pérdidas: acepta transferencia, rechaza `wibo` y un método inválido (400), sin caja para los no efectivo;
 *  - reportes: `GET /api/reportes/metodos-pago` separa lo pagado con Wibo (`origen`) y suma `tarjeta` a `tarjeta_manual`;
 *  - el CHECK `pagos_metodo_check` de la base y el de `scripts/sql/esquema-base.sql` coinciden con `lib/metodos-pago.ts`;
 *  - carrera de 3 rondas: cobros simultáneos de la misma orden con métodos distintos, gana uno solo.
 * Los cobros con `wibo` se hacen con el cajero real (la fila de auditoría es de solo adición, como las demás pruebas).
 */
const fs = require('fs')
const path = require('path')
const L = require('./lib.cjs')
const { check, api, sleep, enviar, it } = L

exports.nombre = 'metodos-pago'

const RAIZ = path.resolve(__dirname, '..', '..')

async function importarMetodos() {
  return import('file:///' + path.join(RAIZ, 'lib', 'metodos-pago.ts').split(path.sep).join('/'))
}

exports.correr = async function (ctx) {
  const { f, mesa, admin, maria, carlos, ezio, db } = ctx
  const M = await importarMetodos()
  const sinCaja = !ctx.cajaAjena
  const pagar = (ses, body) => api(ses, 'POST', '/api/pagos', body)
  const orden = async (n, items) => (await enviar(maria, { mesa_id: mesa[n], items })).json
  const REF = () => 'PW2-' + Math.random().toString(36).slice(2, 8).toUpperCase()
  const movs = async (pagoId) => Number((await db`SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE pago_id = ${pagoId}::uuid`)[0].n)
  const fechaHoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }) // aaaa-mm-dd
  const reporte = async () => {
    const r = await api(admin, 'GET', `/api/reportes/metodos-pago?desde=${fechaHoy}&hasta=${fechaHoy}`)
    const por = {}
    for (const m of Array.isArray(r.json) ? r.json : []) por[m.metodo] = m
    return { status: r.status, filas: Array.isArray(r.json) ? r.json : [], por }
  }
  const total = (rep, m) => (rep.por[m] ? rep.por[m].total : 0)
  const antes = await reporte()

  await L.limpiarMesas(ctx)
  await L.reponer(ctx, L.BIG)

  console.log('\n[metodos-pago] la lista de métodos y el CHECK de la base')
  const defCheck = (await db`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = to_regclass('soda_master.pagos') AND conname = 'pagos_metodo_check'`)[0]
  const enBase = defCheck ? [...defCheck.d.matchAll(/'([a-z_]+)'::character varying/g)].map((x) => x[1]).sort() : []
  const enCodigo = [...M.METODOS_PAGO].sort()
  check('el CHECK pagos_metodo_check de la base admite exactamente los métodos de lib/metodos-pago.ts', JSON.stringify(enBase) === JSON.stringify(enCodigo), { enBase, enCodigo })
  const sqlBase = fs.readFileSync(path.join(RAIZ, 'scripts', 'sql', 'esquema-base.sql'), 'utf8')
  const lineaBase = (sqlBase.match(/CONSTRAINT pagos_metodo_check CHECK \(metodo IN \(([^)]*)\)\)/) || [])[1] || ''
  const enScript = [...lineaBase.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort()
  check('el CHECK de scripts/sql/esquema-base.sql coincide con la lista del código', JSON.stringify(enScript) === JSON.stringify(enCodigo), { enScript })
  check('solo el efectivo mueve la caja y solo wibo exige referencia y rol', M.mueveCaja('efectivo') && ['tarjeta', 'tarjeta_manual', 'transferencia', 'wibo'].every((m) => !M.mueveCaja(m)) && M.ROLES_METODO_WIBO.join() === 'admin,cajero')

  console.log('\n[metodos-pago] cada método nuevo sin caja abierta')
  if (sinCaja) {
    const o = await orden(2, [it(f.pP, 1)])
    const ef = await pagar(carlos, { orden_id: o.orden.id, metodo: 'efectivo', monto_esperado: 1500 })
    check('efectivo sin caja → 409 CAJA_CERRADA (el efectivo sí la necesita)', ef.status === 409 && ef.json.codigo === 'CAJA_CERRADA', ef)
    const tr = await pagar(carlos, { orden_id: o.orden.id, metodo: 'transferencia', monto_esperado: 1500 })
    check('transferencia sin caja y sin referencia: 201, orden cerrada, método transferencia', tr.status === 201 && tr.json.orden_cerrada === true && tr.json.metodo === 'transferencia', tr)
    check('la transferencia no escribe en movimientos_caja', (await movs(tr.json.id)) === 0)
    const o2 = await orden(3, [it(f.pP, 1)])
    const tm = await pagar(carlos, { orden_id: o2.orden.id, metodo: 'tarjeta_manual', monto_esperado: 1500, referencia: 'V-1234' })
    check('tarjeta manual con n.º de voucher: 201 y la referencia queda guardada', tm.status === 201 && tm.json.metodo === 'tarjeta_manual' && tm.json.referencia === 'V-1234', tm)
    check('la tarjeta manual no escribe en movimientos_caja', (await movs(tm.json.id)) === 0)
    const o3 = await orden(5, [it(f.pP, 1)])
    const ref3 = REF()
    const wb = await pagar(carlos, { orden_id: o3.orden.id, metodo: 'wibo', monto_esperado: 1500, referencia: ref3 })
    check('pagado con Wibo (cajero, con referencia): 201 y orden cerrada', wb.status === 201 && wb.json.metodo === 'wibo' && wb.json.orden_cerrada === true && wb.json.referencia === ref3, wb)
    check('lo pagado con Wibo no escribe en movimientos_caja ni lleva vuelto', (await movs(wb.json.id)) === 0 && (wb.json.vuelto === null || wb.json.vuelto === undefined))
    const aud = await db`SELECT usuario_id, usuario_rol, accion, entidad, detalles FROM soda_master.auditoria_admin WHERE entidad = 'pago' AND entidad_id = ${wb.json.id}::uuid`
    const det = aud[0] ? aud[0].detalles : {}
    check('Wibo deja una fila en auditoria_admin (cobro_wibo) con quién cobró, orden, pago, monto y referencia', aud.length === 1 && aud[0].accion === 'cobro_wibo' && aud[0].usuario_id === carlos.id && det.orden_id === o3.orden.id && det.pago_id === wb.json.id && Number(det.monto) === 1500 && det.referencia === ref3, aud)
    check('la auditoría de Wibo solo guarda orden, pago, monto y referencia (sin nombres ni datos personales)', JSON.stringify(Object.keys(det).sort()) === JSON.stringify(['monto', 'orden_id', 'pago_id', 'referencia']), Object.keys(det))
    const o4 = await orden(6, [it(f.pP, 1)])
    const tj = await pagar(carlos, { orden_id: o4.orden.id, metodo: 'tarjeta', monto_esperado: 1500 })
    check('el valor histórico "tarjeta" sigue siendo válido (201)', tj.status === 201 && tj.json.metodo === 'tarjeta', tj)
  } else {
    check('(omitido: hay una caja abierta ajena, no se toca)', true)
  }

  console.log('\n[metodos-pago] validación, monto manipulado, doble cobro y roles')
  const ov = await orden(7, [it(f.pP, 1)])
  const O = ov.orden.id
  const base = { orden_id: O, monto_esperado: 1500 }
  const malos = [
    ['método inventado', { ...base, metodo: 'bitcoin' }],
    ['método en mayúsculas', { ...base, metodo: 'Wibo' }],
    ['método vacío', { ...base, metodo: '' }],
    ['wibo sin referencia', { ...base, metodo: 'wibo' }],
    ['wibo con referencia vacía', { ...base, metodo: 'wibo', referencia: '' }],
    ['wibo con referencia de espacios', { ...base, metodo: 'wibo', referencia: '    ' }],
    ['wibo con referencia nula', { ...base, metodo: 'wibo', referencia: null }],
    ['wibo con un nombre de cliente como referencia', { ...base, metodo: 'wibo', referencia: 'Juan Perez' }],
    ['wibo con un número de tarjeta como referencia', { ...base, metodo: 'wibo', referencia: '4111111111111111' }],
    ['wibo con referencia de 2 caracteres', { ...base, metodo: 'wibo', referencia: 'W1' }],
    ['wibo con referencia de 41 caracteres', { ...base, metodo: 'wibo', referencia: 'A'.repeat(41) }],
    ['wibo con referencia con caracteres raros', { ...base, metodo: 'wibo', referencia: '<script>1</script>' }],
    ['wibo con propina', { ...base, metodo: 'wibo', referencia: REF(), propina: { tipo: 'porcentaje', valor: 10 } }],
    ['wibo con efectivo recibido', { ...base, metodo: 'wibo', referencia: REF(), efectivo_recibido: 5000 }],
    ['transferencia con efectivo recibido', { ...base, metodo: 'transferencia', efectivo_recibido: 5000 }],
    ['tarjeta manual con efectivo recibido', { ...base, metodo: 'tarjeta_manual', efectivo_recibido: 5000 }],
    ['transferencia con referencia con espacios', { ...base, metodo: 'transferencia', referencia: 'op 123' }],
    ['campo extra', { ...base, metodo: 'wibo', referencia: REF(), pagado_por_wibo: true }],
  ]
  const respuestas = []
  for (const [, b] of malos) respuestas.push(await pagar(carlos, b))
  malos.forEach(([nombre], i) => check(`${nombre} → 400 DATOS_INVALIDOS`, respuestas[i].status === 400 && respuestas[i].json.codigo === 'DATOS_INVALIDOS', respuestas[i]))
  check('ninguno de los rechazados dejó un pago ni una fila de auditoría', Number((await db`SELECT count(*)::int AS n FROM soda_master.pagos WHERE orden_id = ${O}::uuid`)[0].n) === 0 && Number((await db`SELECT count(*)::int AS n FROM soda_master.auditoria_admin WHERE accion = 'cobro_wibo' AND detalles->>'orden_id' = ${O}`)[0].n) === 0)
  const mt = await pagar(carlos, { ...base, metodo: 'transferencia', monto_esperado: 1 })
  check('transferencia con monto manipulado → 409 MONTO_DISTINTO con el monto del servidor (1.500)', mt.status === 409 && mt.json.codigo === 'MONTO_DISTINTO' && mt.json.monto_servidor === 1500, mt)
  const mw = await pagar(carlos, { ...base, metodo: 'wibo', referencia: REF(), monto_esperado: 100 })
  check('pagado con Wibo con monto manipulado → 409 MONTO_DISTINTO y sin auditoría', mw.status === 409 && mw.json.codigo === 'MONTO_DISTINTO' && Number((await db`SELECT count(*)::int AS n FROM soda_master.auditoria_admin WHERE accion = 'cobro_wibo' AND detalles->>'orden_id' = ${O}`)[0].n) === 0, mw)
  const prohibidos = await Promise.all([
    pagar(maria, { ...base, metodo: 'wibo', referencia: REF() }),
    pagar(maria, { ...base, metodo: 'transferencia' }),
    pagar(ezio, { ...base, metodo: 'wibo', referencia: REF() }),
    pagar(ezio, { ...base, metodo: 'tarjeta_manual' }),
    pagar(null, { ...base, metodo: 'wibo', referencia: REF() }),
  ])
  check('mesero → 403 (wibo y transferencia), cocina → 403 (wibo y tarjeta manual), sin sesión → 401', prohibidos.map((r) => r.status).join() === '403,403,403,403,401', prohibidos.map((r) => r.status))
  check('el rechazo por rol no dejó pagos ni auditoría', Number((await db`SELECT count(*)::int AS n FROM soda_master.pagos WHERE orden_id = ${O}::uuid`)[0].n) === 0)
  const adminWibo = await pagar(admin, { ...base, metodo: 'wibo', referencia: REF() })
  check('el administrador también puede registrar Wibo (201)', adminWibo.status === 201 && adminWibo.json.cobrado_por === admin.id, adminWibo)
  const dobleW = await pagar(carlos, { ...base, metodo: 'wibo', referencia: REF() })
  check('doble cobro con Wibo → 409 ORDEN_YA_PAGADA y una sola fila de auditoría', dobleW.status === 409 && dobleW.json.codigo === 'ORDEN_YA_PAGADA' && Number((await db`SELECT count(*)::int AS n FROM soda_master.auditoria_admin WHERE accion = 'cobro_wibo' AND detalles->>'orden_id' = ${O}`)[0].n) === 1, dobleW)
  const dobleT = await pagar(carlos, { ...base, metodo: 'transferencia' })
  check('doble cobro con otro método sobre la orden pagada con Wibo → 409', dobleT.status === 409 && dobleT.json.codigo === 'ORDEN_YA_PAGADA', dobleT)

  console.log('\n[metodos-pago] cobro parcial y cuenta dividida con métodos nuevos')
  const op = await orden(9, [it(f.pP, 2), it(f.pR, 1)])
  const [iP, iR] = op.items
  const p1 = await pagar(carlos, { orden_id: op.orden.id, metodo: 'transferencia', monto_esperado: 1000, item_orden_ids: [iR.id], referencia: 'OP-9001' })
  check('parcial por ítem con transferencia: 201 y la orden sigue abierta', p1.status === 201 && p1.json.orden_cerrada === false && p1.json.metodo === 'transferencia', p1)
  const p2 = await pagar(carlos, { orden_id: op.orden.id, metodo: 'tarjeta_manual', monto_esperado: 1500, item_partials: [{ id: iP.id, cantidad: 1 }] })
  check('parcial por cantidad (1 de 2) con tarjeta manual: 201 y la orden sigue abierta', p2.status === 201 && p2.json.orden_cerrada === false, p2)
  const p3 = await pagar(carlos, { orden_id: op.orden.id, metodo: 'wibo', monto_esperado: 1500, referencia: REF() })
  check('el resto pagado con Wibo: 201 y la orden se cierra', p3.status === 201 && p3.json.orden_cerrada === true, p3)
  const filas = await db`SELECT metodo, monto::float AS m FROM soda_master.pagos WHERE orden_id = ${op.orden.id}::uuid ORDER BY created_at`
  check('la orden quedó con tres pagos de métodos distintos y Σ = 4.000', filas.map((x) => x.metodo).join() === 'transferencia,tarjeta_manual,wibo' && filas.reduce((s, x) => s + x.m, 0) === 4000, filas)
  const od = await orden(10, [it(f.pP, 2), it(f.pR, 1)])
  const dv = await pagar(carlos, { orden_id: od.orden.id, metodo: 'transferencia', monto_esperado: 4000, dividido_en: 3 })
  const suma = Array.isArray(dv.json.cuotas) ? dv.json.cuotas.reduce((s, c) => s + Number(c), 0) : -1
  check('cuenta dividida en 3 con transferencia: 201 y las cuotas suman el total', dv.status === 201 && dv.json.cuotas.length === 3 && suma === Number(dv.json.total_a_pagar), dv.json)
  await L.limpiarMesas(ctx)

  console.log('\n[metodos-pago] caja: efectivo mezclado con los métodos nuevos')
  if (sinCaja) {
    const fondo = 30000
    const caja = await api(carlos, 'POST', '/api/caja', { fondo_inicial: fondo, notas: ctx.marca })
    const cajaId = (caja.json.caja && caja.json.caja.id) || caja.json.id
    check('abrir caja con fondo 30.000', [200, 201].includes(caja.status) && !!cajaId, caja)
    let esperadoNeto = 0
    const casos = [
      ['efectivo exacto', { metodo: 'efectivo' }, 1500, 1500],
      ['efectivo con vuelto (recibido 5.000)', { metodo: 'efectivo', efectivo_recibido: 5000 }, 3000, 3000, 2],
      ['transferencia', { metodo: 'transferencia', referencia: 'OP-77' }, 1500, 0],
      ['tarjeta manual con propina 10 %', { metodo: 'tarjeta_manual', propina: { tipo: 'porcentaje', valor: 10 } }, 1500, 0],
      ['pagado con Wibo', { metodo: 'wibo', referencia: REF() }, 1500, 0],
      ['tarjeta histórica', { metodo: 'tarjeta' }, 1500, 0],
    ]
    const mesasCaja = [2, 3, 5, 6, 7, 8]
    for (let i = 0; i < casos.length; i++) {
      const [nombre, extra, monto, entraEfectivo, cant = 1] = casos[i]
      const o = await orden(mesasCaja[i], [it(f.pP, cant)])
      const r = await pagar(carlos, { orden_id: o.orden.id, monto_esperado: monto, ...extra })
      const filasCaja = await db`SELECT tipo, monto::float AS m FROM soda_master.movimientos_caja WHERE pago_id = ${r.json.id}::uuid ORDER BY tipo`
      const neto = filasCaja.reduce((s, x) => s + (x.tipo === 'venta_efectivo' ? x.m : x.tipo === 'vuelto' ? -x.m : 0), 0)
      check(`${nombre}: 201 y su efecto en el efectivo de caja es ${entraEfectivo}`, r.status === 201 && neto === entraEfectivo && (extra.metodo === 'efectivo' ? filasCaja.length >= 1 : filasCaja.length === 0), { status: r.status, filasCaja })
      esperadoNeto += neto
    }
    const detalle = await api(carlos, 'GET', '/api/caja/' + cajaId)
    const resumen = (detalle.json && (detalle.json.resumen || (detalle.json.caja && detalle.json.caja.resumen))) || {}
    check(`el efectivo esperado de la caja es fondo + efectivo (${fondo + esperadoNeto}), sin transferencia, tarjeta ni Wibo`, Number(resumen.efectivo_esperado) === fondo + esperadoNeto && Number(resumen.ventas_efectivo) === 6500, resumen)
    const cierre = await api(carlos, 'POST', '/api/caja/cerrar', { caja_id: cajaId, efectivo_contado: fondo + esperadoNeto, notas: ctx.marca })
    check('cierre de caja tras mezclar métodos: esperado = contado y diferencia 0', cierre.status === 200 && Number(cierre.json.diferencia) === 0 && Number(cierre.json.esperado) === fondo + esperadoNeto, cierre.json)
    await L.limpiarMesas(ctx)
  } else {
    check('(omitido: hay una caja abierta ajena, no se toca)', true)
  }

  console.log('\n[metodos-pago] cobro de pérdidas con métodos nuevos')
  const registrarPerdida = async (n) => {
    const o = await orden(n, [it(f.pP, 1)])
    const p = await api(admin, 'POST', '/api/perdidas', { orden_id: o.orden.id, motivo: ctx.marca })
    return (p.json && (p.json.id || (p.json.perdida && p.json.perdida.id))) || null
  }
  const resolver = (ses, body) => api(ses, 'POST', '/api/perdidas/resolver', body)
  const pid = await registrarPerdida(2)
  check('se registró la pérdida de prueba', !!pid)
  const rw = await resolver(carlos, { perdida_id: pid, metodo: 'wibo', referencia: REF() })
  check('cobro retroactivo con wibo → 400 (no existe para pérdidas) y la pérdida sigue sin resolver', rw.status === 400 && (await db`SELECT resuelto FROM soda_master.perdidas_comanda WHERE id = ${pid}::uuid`)[0].resuelto === false, rw)
  const rb = await resolver(carlos, { perdida_id: pid, metodo: 'bitcoin' })
  check('cobro retroactivo con un método inventado → 400 (ya no cae a efectivo)', rb.status === 400, rb)
  const rm = await resolver(maria, { perdida_id: pid, metodo: 'transferencia' })
  check('mesero → 403 al cobrar una pérdida con transferencia', rm.status === 403, rm)
  const rt = await resolver(carlos, { perdida_id: pid, metodo: 'transferencia', referencia: 'OP-5150' })
  const pagoPerd = rt.json && rt.json.pago_id ? (await db`SELECT metodo, monto::float AS m FROM soda_master.pagos WHERE id = ${rt.json.pago_id}::uuid`)[0] : null
  check('cobro retroactivo con transferencia: 201, pago con método transferencia y sin movimiento de caja', rt.status === 201 && pagoPerd && pagoPerd.metodo === 'transferencia' && (await movs(rt.json.pago_id)) === 0, rt)
  const pid2 = await registrarPerdida(3)
  const rtm = await resolver(carlos, { perdida_id: pid2, metodo: 'tarjeta_manual' })
  check('cobro retroactivo con tarjeta manual: 201 y sin movimiento de caja', rtm.status === 201 && (await movs(rtm.json.pago_id)) === 0, rtm)
  if (sinCaja) {
    const pid3 = await registrarPerdida(5)
    const re = await resolver(carlos, { perdida_id: pid3, metodo: 'efectivo' })
    check('cobro retroactivo en efectivo sin caja abierta → 409 CAJA_CERRADA (sigue igual)', re.status === 409, re)
    await resolver(carlos, { perdida_id: pid3, metodo: 'transferencia' })
  }
  await L.limpiarMesas(ctx)

  console.log('\n[metodos-pago] carrera: cobros simultáneos de la misma orden con métodos distintos (3 rondas)')
  let cajaCarrera = null
  if (sinCaja) {
    const c = await api(carlos, 'POST', '/api/caja', { fondo_inicial: 1000, notas: ctx.marca })
    cajaCarrera = (c.json.caja && c.json.caja.id) || c.json.id
  }
  let rondasOk = 0
  const detalleRondas = []
  for (let k = 0; k < 3; k++) {
    const o = await orden(6, [it(f.pP, 1)])
    const intentos = [
      { metodo: 'transferencia' },
      { metodo: 'tarjeta_manual' },
      { metodo: 'wibo', referencia: REF() },
      { metodo: 'tarjeta' },
      ...(cajaCarrera ? [{ metodo: 'efectivo' }] : []),
    ]
    const rs = await Promise.all(intentos.map((b, i) => sleep(i * 12 * k).then(() => pagar(carlos, { orden_id: o.orden.id, monto_esperado: 1500, ...b }))))
    const ganadores = rs.map((r, i) => ({ r, b: intentos[i] })).filter((x) => x.r.status === 201)
    const otros = rs.filter((r) => r.status !== 201)
    const pagos = await db`SELECT id, metodo FROM soda_master.pagos WHERE orden_id = ${o.orden.id}::uuid`
    const audW = Number((await db`SELECT count(*)::int AS n FROM soda_master.auditoria_admin WHERE accion = 'cobro_wibo' AND detalles->>'orden_id' = ${o.orden.id}`)[0].n)
    const movC = pagos.length === 1 ? await movs(pagos[0].id) : -1
    const metodoGanador = ganadores[0] && ganadores[0].b.metodo
    const ok =
      ganadores.length === 1 &&
      otros.every((r) => r.status === 409) &&
      pagos.length === 1 &&
      pagos[0].metodo === metodoGanador &&
      audW === (metodoGanador === 'wibo' ? 1 : 0) &&
      (metodoGanador === 'efectivo' ? movC >= 1 : movC === 0) &&
      (await L.ordenRow(ctx, o.orden.id)).estado === 'pagado'
    if (ok) rondasOk++
    else detalleRondas.push({ k, estados: rs.map((r) => r.status), pagos, audW, movC })
    await L.limpiarMesas(ctx)
  }
  check(`5 cobros a la vez con métodos distintos: gana uno solo, el resto 409, y caja y auditoría quedan coherentes con el ganador (${rondasOk}/3)`, rondasOk === 3, detalleRondas)
  if (cajaCarrera) {
    const cc = await api(carlos, 'GET', '/api/caja/' + cajaCarrera)
    const esp = Number((cc.json.resumen || {}).efectivo_esperado)
    const cierre = await api(carlos, 'POST', '/api/caja/cerrar', { caja_id: cajaCarrera, efectivo_contado: esp, notas: ctx.marca })
    check('la caja de la carrera cierra con diferencia 0', cierre.status === 200 && Number(cierre.json.diferencia) === 0, cierre.json)
  }

  console.log('\n[metodos-pago] reportes: Wibo separado de lo cobrado en SodaMaster')
  const despues = await reporte()
  const wiboAntes = total(antes, 'wibo')
  const wiboDespues = total(despues, 'wibo')
  const filaWibo = despues.por.wibo
  const nWibo = Number((await db`SELECT count(*)::int AS n FROM soda_master.pagos WHERE metodo = 'wibo' AND (created_at AT TIME ZONE 'America/Santiago')::date = ${fechaHoy}::date`)[0].n)
  const sumaWibo = Number((await db`SELECT COALESCE(SUM(monto),0)::float AS s FROM soda_master.pagos WHERE metodo = 'wibo' AND (created_at AT TIME ZONE 'America/Santiago')::date = ${fechaHoy}::date`)[0].s)
  check('el reporte responde 200 y trae la fila de Wibo con origen "wibo"', despues.status === 200 && !!filaWibo && filaWibo.origen === 'wibo', despues.filas)
  check('el total de Wibo del reporte es la suma de los pagos wibo de hoy y creció con esta prueba', wiboDespues === sumaWibo && filaWibo.cantidad_transacciones === nWibo && wiboDespues > wiboAntes, { wiboAntes, wiboDespues, sumaWibo })
  check('todas las demás filas del reporte tienen origen "sodamaster"', despues.filas.filter((m) => m.metodo !== 'wibo').every((m) => m.origen === 'sodamaster'))
  check('el reporte no muestra "tarjeta" aparte: se suma a "tarjeta_manual"', !despues.por.tarjeta && despues.por.tarjeta_manual && despues.por.tarjeta_manual.total >= total(antes, 'tarjeta_manual'), despues.filas)
  check('transferencia y tarjeta manual aparecen en el reporte con lo cobrado hoy', !!despues.por.transferencia && despues.por.transferencia.total > total(antes, 'transferencia'))
  const sinSesion = await api(null, 'GET', '/api/reportes/metodos-pago')
  check('el reporte sin sesión → 401', sinSesion.status === 401)
  await L.limpiarMesas(ctx)
}
