/**
 * Sesión 29 (W6b): cobro en efectivo con la caja cerrada («sin caja», emergencia).
 *
 * Cubre: el efectivo sin el flag sigue dando 409 CAJA_CERRADA; el flag solo con efectivo, con un motivo de la lista y
 * sin campos extra (400); mesero y cocina 403; el cobro sin caja deja el pago, una fila pendiente en `cobros_sin_caja`
 * y una entrada `cobro_sin_caja` en `auditoria_admin`, y NO toca la caja; con una caja abierta el flag da 409
 * CAJA_ABIERTA; `GET /api/caja` informa lo pendiente; la apertura exige confirmar el monto neto (409
 * SIN_CAJA_REQUERIDO / SIN_CAJA_CAMBIO) y asigna TODO en su transacción (movimientos `venta_efectivo` y `vuelto`, esperado
 * = fondo + neto, auditoría `caja_asigna_sin_caja`); el cierre cuadra con diferencia 0; una segunda caja no reasigna
 * nada (sin doble conteo); el cobro de pérdidas con efectivo sigue pidiendo caja; y carreras de 3 rondas entre cobros
 * sin caja y la apertura (nunca un pendiente con una caja abierta, nunca un pago en dos cajas, nunca 500).
 * Solo corre si no hay una caja abierta ajena ni cobros sin caja pendientes ajenos (no se tocan).
 */
const fs = require('fs')
const path = require('path')
const L = require('./lib.cjs')
const { check, api, enviar, it } = L

exports.nombre = 'cobro-sin-caja'

const RAIZ = path.resolve(__dirname, '..', '..')
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8')

exports.correr = async function (ctx) {
  const { f, mesa, admin, maria, carlos, ezio, db } = ctx
  const pagar = (ses, body) => api(ses, 'POST', '/api/pagos', body)
  const abrir = (ses, body) => api(ses, 'POST', '/api/caja', body)
  const cerrar = (id, contado) => api(carlos, 'POST', '/api/caja/cerrar', { caja_id: id, efectivo_contado: contado, notas: ctx.marca })
  const orden = async (n, items) => (await enviar(maria, { mesa_id: mesa[n], items })).json
  const pendientes = async () => (await db`
    SELECT count(*)::int AS n, COALESCE(SUM(efectivo_recibido - vuelto), 0)::float AS neto
    FROM soda_master.cobros_sin_caja WHERE caja_id IS NULL`)[0]
  const filaSinCaja = async (pagoId) => (await db`
    SELECT efectivo_recibido::float AS rec, vuelto::float AS vuelto, motivo, caja_id::text AS caja_id, asignado_en
    FROM soda_master.cobros_sin_caja WHERE pago_id = ${pagoId}::uuid`)[0]
  const movsDePago = (pagoId) => db`
    SELECT tipo, monto::float AS monto, caja_id::text AS caja_id FROM soda_master.movimientos_caja
    WHERE pago_id = ${pagoId}::uuid ORDER BY tipo`
  const auditoria = (accion, entidadId) => db`
    SELECT usuario_id::text AS usuario_id, detalles FROM soda_master.auditoria_admin
    WHERE accion = ${accion} AND entidad_id = ${entidadId}::uuid`
  const abiertas = async () => Number((await db`SELECT count(*)::int AS n FROM soda_master.cajas WHERE estado = 'abierta'`)[0].n)
  const idCaja = (r) => (r.json && (r.json.id || (r.json.caja && r.json.caja.id))) || null

  if (ctx.cajaAjena) {
    console.log('\n[cobro-sin-caja] (omitido: hay una caja abierta ajena, no se toca)')
    return
  }
  const previos = await pendientes()
  if (previos.n > 0) {
    console.log('\n[cobro-sin-caja] (omitido: hay cobros sin caja pendientes ajenos, no se tocan)')
    return
  }

  await L.limpiarMesas(ctx)
  await L.reponer(ctx, L.BIG)

  // ───────────── estático ─────────────
  console.log('\n[cobro-sin-caja] el código (comprobación estática)')
  const dbts = leer('lib', 'db.ts')
  const ruta = leer('app', 'api', 'pagos', 'route.ts')
  const rutaCaja = leer('app', 'api', 'caja', 'route.ts')
  const panel = leer('components', 'cobro', 'panel-metodo-pago.tsx')
  const layout = leer('components', 'main-layout.tsx')
  const cajaPage = leer('components', 'caja-page.tsx')
  check('el cobro sin caja se comprueba en el servidor con los permisos de la sesión (PERMISO_COBRO_SIN_CAJA, sesión 29)', /tienePermisoSesion\(s\.usuario, PERMISO_COBRO_SIN_CAJA\)/.test(ruta) && /sin_caja: z\.object\(\{ motivo: z\.enum\(MOTIVOS_SIN_CAJA\) \}\)\.strict\(\)/.test(ruta))
  check('el cobro sin caja y la apertura comparten el candado de la transacción (pg_advisory_xact_lock con LOCK_CAJA)', (dbts.match(/pg_advisory_xact_lock\(\$\{LOCK_CAJA\}::bigint\)/g) || []).length === 2)
  check('abrirCaja es UNA transacción (sql.transaction) que asigna los pendientes', /async abrirCaja[\s\S]*?sql\.transaction\(consultas\)[\s\S]*?async registrarMovimientoCaja/.test(dbts))
  check('la apertura de caja pide la confirmación y responde 409 con los códigos SIN_CAJA_*', /SIN_CAJA_REQUERIDO/.test(rutaCaja) && /SIN_CAJA_CAMBIO/.test(rutaCaja))
  check('el panel pide la confirmación del cobro sin caja con casilla y motivo; el efectivo ya no se desactiva', /Confirmo que cobro este efectivo sin caja/.test(panel) && /Cobro en efectivo sin caja/.test(panel) && !/disabled=\{efectivoSinCaja\}/.test(panel))
  check('el aviso de pendientes está en el layout y la apertura de Caja exige confirmarlos', /<AvisoSinCaja \/>/.test(layout) && /caja-confirma-sin-caja/.test(cajaPage) && /confirmar_sin_caja/.test(cajaPage))

  // ───────────── con la caja cerrada ─────────────
  console.log('\n[cobro-sin-caja] efectivo con la caja cerrada')
  const estado = await api(carlos, 'GET', '/api/caja')
  check('GET /api/caja con la caja cerrada informa sin_caja vacío', estado.status === 200 && estado.json.abierta === false && estado.json.sin_caja && estado.json.sin_caja.cantidad === 0 && estado.json.sin_caja.monto_neto === 0, estado.json)

  const o1 = await orden(2, [it(f.pP, 2)])
  const O1 = o1.orden.id
  const sin = { motivo: 'cambio_cajero' }
  const base1 = { orden_id: O1, metodo: 'efectivo', monto_esperado: 3000, efectivo_recibido: 5000 }
  const r0 = await pagar(carlos, base1)
  check('sin el flag: efectivo con la caja cerrada sigue dando 409 CAJA_CERRADA y no deja nada', r0.status === 409 && r0.json.codigo === 'CAJA_CERRADA' && (await pendientes()).n === 0, r0)
  const malos = [
    ['con tarjeta', { ...base1, metodo: 'tarjeta', efectivo_recibido: undefined, sin_caja: sin }],
    ['con transferencia', { ...base1, metodo: 'transferencia', efectivo_recibido: undefined, sin_caja: sin }],
    ['con un motivo que no está en la lista', { ...base1, sin_caja: { motivo: 'porque sí' } }],
    ['sin motivo', { ...base1, sin_caja: {} }],
    ['con un campo extra dentro', { ...base1, sin_caja: { motivo: 'otro', caja_id: ctx.marca } }],
    ['con un texto en vez del objeto', { ...base1, sin_caja: true }],
  ]
  for (const [nombre, body] of malos) {
    const r = await pagar(carlos, body)
    check(`sin_caja ${nombre} → 400 y no se cobra`, r.status === 400 && (await pendientes()).n === 0 && (await L.ordenRow(ctx, O1)).estado === 'en_cocina', r)
  }
  const rm = await pagar(maria, { ...base1, sin_caja: sin })
  const rc = await pagar(ezio, { ...base1, sin_caja: sin })
  check('mesero y cocina no cobran sin caja → 403 y no se cobra', rm.status === 403 && rc.status === 403 && (await pendientes()).n === 0, [rm.status, rc.status])

  const ok1 = await pagar(carlos, { ...base1, sin_caja: sin })
  const P1 = ok1.json.id
  check('cajero: efectivo sin caja → 201, vuelto 2.000, orden pagada y marcado sin_caja', ok1.status === 201 && ok1.json.sin_caja === true && Number(ok1.json.vuelto) === 2000 && ok1.json.orden_cerrada === true, ok1)
  const s1 = await filaSinCaja(P1)
  check('queda pendiente: recibido 5.000, vuelto 2.000, motivo, sin caja ni fecha de asignación', !!s1 && s1.rec === 5000 && s1.vuelto === 2000 && s1.motivo === 'cambio_cajero' && s1.caja_id === null && s1.asignado_en === null, s1)
  check('el cobro sin caja NO toca ninguna caja (cero movimientos del pago)', (await movsDePago(P1)).length === 0)
  const a1 = await auditoria('cobro_sin_caja', P1)
  check('auditoria_admin: una entrada cobro_sin_caja del cajero, con orden, pago, monto neto y motivo (sin datos personales)', a1.length === 1 && a1[0].usuario_id === carlos.id && a1[0].detalles.orden_id === O1 && a1[0].detalles.pago_id === P1 && Number(a1[0].detalles.monto_neto) === 3000 && a1[0].detalles.motivo === 'cambio_cajero' && Object.keys(a1[0].detalles).sort().join() === 'monto_neto,motivo,orden_id,pago_id', a1)
  const dc = await pagar(carlos, { ...base1, sin_caja: sin })
  check('doble cobro de la misma orden → 409 ORDEN_YA_PAGADA y un solo pendiente', dc.status === 409 && dc.json.codigo === 'ORDEN_YA_PAGADA' && (await pendientes()).n === 1, dc)

  // el administrador también puede; exacto y sin vuelto
  const o2 = await orden(3, [it(f.pP, 1)])
  const ok2 = await pagar(admin, { orden_id: o2.orden.id, metodo: 'efectivo', monto_esperado: 1500, sin_caja: { motivo: 'conteo_dinero' } })
  const P2 = ok2.json.id
  check('administrador: efectivo exacto sin caja → 201 y pendiente sin vuelto', ok2.status === 201 && (await filaSinCaja(P2)).vuelto === 0 && (await filaSinCaja(P2)).rec === 1500, ok2)

  // cobro parcial por ítems con vuelto
  const o3 = await orden(5, [it(f.pP, 1), it(f.pR, 1)])
  const O3 = o3.orden.id
  const it1 = o3.items[0] // el primero es el de 1.500 (el producto solo)
  const ok3 = await pagar(carlos, { orden_id: O3, metodo: 'efectivo', monto_esperado: 1500, efectivo_recibido: 2000, item_orden_ids: [it1.id], sin_caja: { motivo: 'otro' } })
  const P3 = ok3.json.id
  check('cobro parcial por ítems sin caja → 201, la orden sigue abierta y el pendiente guarda recibido 2.000 y vuelto 500', ok3.status === 201 && ok3.json.orden_cerrada === false && (await filaSinCaja(P3)).rec === 2000 && (await filaSinCaja(P3)).vuelto === 500, ok3)
  const ok3b = await pagar(carlos, { orden_id: O3, metodo: 'tarjeta', monto_esperado: 1000 })
  check('el resto de esa orden se cobra con tarjeta y no genera pendientes', ok3b.status === 201 && ok3b.json.orden_cerrada === true && (await pendientes()).n === 3, ok3b)
  const total = await pendientes()
  check('pendientes: 3 cobros por 3.000 + 1.500 + 1.500 = 6.000 de efectivo neto', total.n === 3 && total.neto === 6000, total)

  // el cobro de pérdidas en efectivo NO usa el cobro sin caja
  const o4 = await orden(6, [it(f.pP, 1)])
  await api(admin, 'POST', '/api/perdidas', { orden_id: o4.orden.id, motivo: ctx.marca })
  const per = (await db`SELECT id::text AS id FROM soda_master.perdidas_comanda WHERE orden_id = ${o4.orden.id}::uuid`)[0]
  const rp1 = await api(carlos, 'POST', '/api/perdidas/resolver', { perdida_id: per.id, metodo: 'efectivo' })
  const rp2 = await api(carlos, 'POST', '/api/perdidas/resolver', { perdida_id: per.id, metodo: 'efectivo', sin_caja: sin })
  check('cobro retroactivo de una pérdida en efectivo con la caja cerrada → 409 CAJA_CERRADA (y rechaza sin_caja con 400)', rp1.status === 409 && rp1.json.codigo === 'CAJA_CERRADA' && rp2.status === 400 && (await pendientes()).n === 3, [rp1.status, rp2.status])
  await api(carlos, 'POST', '/api/perdidas/resolver', { perdida_id: per.id, metodo: 'tarjeta' })

  const consulta = await api(carlos, 'GET', '/api/caja')
  const sc = consulta.json.sin_caja
  check('GET /api/caja con la caja cerrada: 3 pendientes, neto 6.000, con mesa, quién cobró y motivo', consulta.json.abierta === false && sc.cantidad === 3 && sc.monto_neto === 6000 && !!sc.desde && sc.items.length === 3 && sc.items.every((i) => i.pago_id && i.motivo && i.created_at && i.cobrado_por_nombre) && sc.items.some((i) => i.mesa_nombre), sc)
  check('mesero y cocina no ven la caja (GET /api/caja → 403)', (await api(maria, 'GET', '/api/caja')).status === 403 && (await api(ezio, 'GET', '/api/caja')).status === 403)

  // ───────────── apertura ─────────────
  console.log('\n[cobro-sin-caja] la apertura asigna lo pendiente')
  const sinConfirmar = await abrir(carlos, { fondo_inicial: 10000, notas: ctx.marca })
  check('abrir sin confirmar los pendientes → 409 SIN_CAJA_REQUERIDO con las cifras y no abre nada', sinConfirmar.status === 409 && sinConfirmar.json.codigo === 'SIN_CAJA_REQUERIDO' && sinConfirmar.json.sin_caja.cantidad === 3 && sinConfirmar.json.sin_caja.monto_neto === 6000 && (await abiertas()) === 0, sinConfirmar)
  const cambio = await abrir(carlos, { fondo_inicial: 10000, notas: ctx.marca, confirmar_sin_caja: 6001 })
  check('abrir confirmando otro monto → 409 SIN_CAJA_CAMBIO y no abre nada', cambio.status === 409 && cambio.json.codigo === 'SIN_CAJA_CAMBIO' && cambio.json.sin_caja.monto_neto === 6000 && (await abiertas()) === 0 && (await pendientes()).n === 3, cambio)
  const cero = await abrir(carlos, { fondo_inicial: 10000, notas: ctx.marca, confirmar_sin_caja: 0 })
  check('abrir confirmando 0 con pendientes → 409 y no abre nada', cero.status === 409 && (await abiertas()) === 0)
  const invalidos = await Promise.all([-1, 1.5, 'x'].map((v) => abrir(carlos, { fondo_inicial: 10000, confirmar_sin_caja: v })))
  check('confirmar_sin_caja negativo, decimal o texto → 400', invalidos.every((r) => r.status === 400) && (await abiertas()) === 0, invalidos.map((r) => r.status))
  check('mesero y cocina no abren la caja → 403', (await abrir(maria, { fondo_inicial: 1, confirmar_sin_caja: 6000 })).status === 403 && (await abrir(ezio, { fondo_inicial: 1, confirmar_sin_caja: 6000 })).status === 403)

  const ab = await abrir(carlos, { fondo_inicial: 10000, notas: ctx.marca, confirmar_sin_caja: 6000 })
  const C1 = idCaja(ab)
  check('abrir confirmando 6.000 → 201 y la respuesta dice cuánto se asignó', ab.status === 201 && !!C1 && ab.json.sin_caja_asignado.cantidad === 3 && ab.json.sin_caja_asignado.monto_neto === 6000 && ab.json.estado === 'abierta', ab)
  const pend = await pendientes()
  check('ya no quedan pendientes y todas las filas apuntan a la caja nueva con fecha de asignación', pend.n === 0 && (await db`SELECT count(*)::int AS n FROM soda_master.cobros_sin_caja WHERE caja_id = ${C1}::uuid AND asignado_en IS NOT NULL`)[0].n === 3)
  const m1 = await movsDePago(P1)
  const m2 = await movsDePago(P2)
  const m3 = await movsDePago(P3)
  check('cada pago tiene sus movimientos en esa caja: venta_efectivo por lo recibido y vuelto solo si hubo', m1.length === 2 && m1.find((m) => m.tipo === 'venta_efectivo').monto === 5000 && m1.find((m) => m.tipo === 'vuelto').monto === 2000 && m2.length === 1 && m2[0].monto === 1500 && m3.length === 2 && m3.find((m) => m.tipo === 'venta_efectivo').monto === 2000 && m3.find((m) => m.tipo === 'vuelto').monto === 500 && [...m1, ...m2, ...m3].every((m) => m.caja_id === C1), { m1, m2, m3 })
  const det = await api(carlos, 'GET', '/api/caja')
  check('GET /api/caja abierta: esperado = fondo 10.000 + neto 6.000 = 16.000, ventas 8.500 y vuelto 2.500; sin_caja no aparece', det.json.abierta === true && det.json.resumen.efectivo_esperado === 16000 && det.json.resumen.ventas_efectivo === 8500 && det.json.resumen.vuelto_entregado === 2500 && det.json.sin_caja === undefined, det.json.resumen)
  const aa = await auditoria('caja_asigna_sin_caja', C1)
  check('auditoria_admin: una entrada caja_asigna_sin_caja con cantidad 3, neto 6.000 y los 3 pagos', aa.length === 1 && aa[0].usuario_id === carlos.id && Number(aa[0].detalles.cantidad) === 3 && Number(aa[0].detalles.monto_neto) === 6000 && [P1, P2, P3].every((p) => aa[0].detalles.pagos.includes(p)), aa)

  // con la caja abierta: el flag no vale y el efectivo normal sigue igual
  const o5 = await orden(7, [it(f.pP, 1)])
  const rab = await pagar(carlos, { orden_id: o5.orden.id, metodo: 'efectivo', monto_esperado: 1500, sin_caja: sin })
  check('con la caja abierta el flag → 409 CAJA_ABIERTA y la orden sigue sin cobrar ni pendientes', rab.status === 409 && rab.json.codigo === 'CAJA_ABIERTA' && (await pendientes()).n === 0 && (await L.ordenRow(ctx, o5.orden.id)).estado === 'en_cocina', rab)
  const rn = await pagar(carlos, { orden_id: o5.orden.id, metodo: 'efectivo', monto_esperado: 1500 })
  const mn = await movsDePago(rn.json.id)
  check('con la caja abierta el efectivo normal entra a la caja (1 movimiento) y no genera pendiente', rn.status === 201 && rn.json.sin_caja === undefined && mn.length === 1 && mn[0].caja_id === C1 && !(await filaSinCaja(rn.json.id)))
  const segunda = await abrir(carlos, { fondo_inicial: 1 })
  check('abrir otra caja con una abierta → 409 CAJA_YA_ABIERTA (la transacción no deja nada)', segunda.status === 409 && (await abiertas()) === 1, segunda)

  const cier = await cerrar(C1, 10000 + 6000 + 1500)
  check('cierre con el efectivo exacto (fondo + sin caja + cobro normal): esperado 17.500 y diferencia 0', cier.status === 200 && Number(cier.json.esperado) === 17500 && Number(cier.json.diferencia) === 0, cier.json)

  // sin doble conteo: la caja siguiente no reasigna nada
  const ab2 = await abrir(carlos, { fondo_inicial: 500, notas: ctx.marca, confirmar_sin_caja: 0 })
  const C2 = idCaja(ab2)
  const otra = await db`SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE caja_id = ${C2}::uuid AND pago_id IS NOT NULL`
  const dobles = await db`SELECT pago_id::text AS id, count(*)::int AS n FROM soda_master.movimientos_caja WHERE tipo = 'venta_efectivo' AND pago_id = ANY(${[P1, P2, P3]}::uuid[]) GROUP BY pago_id`
  check('una caja nueva sin pendientes abre (confirmar 0 vale), no reasigna nada y cada pago sigue con UN solo venta_efectivo (sin doble conteo)', ab2.status === 201 && ab2.json.sin_caja_asignado.cantidad === 0 && otra[0].n === 0 && dobles.length === 3 && dobles.every((d) => d.n === 1), { ab2: ab2.json, dobles })
  check('esa caja cierra con diferencia 0', (await cerrar(C2, 500)).json.diferencia === 0)

  // ───────────── carreras ─────────────
  console.log('\n[cobro-sin-caja] carreras entre cobros sin caja y la apertura')
  for (let ronda = 1; ronda <= 3; ronda++) {
    await L.limpiarMesas(ctx)
    // un pendiente de partida y tres órdenes más que se cobran sin caja a la vez que se abre la caja
    const base = await orden(2, [it(f.pP, 1)])
    const pb = await pagar(carlos, { orden_id: base.orden.id, metodo: 'efectivo', monto_esperado: 1500, sin_caja: sin })
    const ordenes = []
    for (const n of [3, 5, 6]) ordenes.push((await orden(n, [it(f.pP, 1)])).orden.id)
    const antes = await pendientes()
    // retrasos de los cobros respecto de la apertura: 0 (los cobros suelen llegar primero), 450 ms y escalonados,
    // para que en unas rondas gane la apertura y en otras los cobros
    const retrasos = [[0, 0, 0], [450, 450, 450], [150, 450, 750]][ronda - 1]
    const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
    const tareas = [
      abrir(carlos, { fondo_inicial: 2000, notas: ctx.marca, confirmar_sin_caja: antes.neto }),
      ...ordenes.map((id, i) => dormir(retrasos[i]).then(() => pagar(carlos, { orden_id: id, metodo: 'efectivo', monto_esperado: 1500, sin_caja: sin }))),
    ]
    const rs = await Promise.all(tareas)
    const [rab2, ...rpagos] = rs
    check(`ronda ${ronda}: ninguna respuesta es 500 (apertura 201 o 409; cada cobro 201 o 409)`, rs.every((r) => [201, 409].includes(r.status)), rs.map((r) => [r.status, r.json && r.json.codigo]))
    check(`ronda ${ronda}: los cobros rechazados dan CAJA_ABIERTA (la caja ganó) y no dejan pago ni pendiente`, (await Promise.all(rpagos.map(async (r, i) => {
      if (r.status === 201) return true
      const ps = await db`SELECT count(*)::int AS n FROM soda_master.pagos WHERE orden_id = ${ordenes[i]}::uuid`
      return r.json.codigo === 'CAJA_ABIERTA' && ps[0].n === 0
    }))).every(Boolean), rpagos.map((r) => [r.status, r.json && r.json.codigo]))
    let cajaId = rab2.status === 201 ? idCaja(rab2) : null
    console.log(`  · ronda ${ronda}: apertura ${rab2.status}, cobros ${rpagos.map((r) => r.status).join('/')}`)
    if (!cajaId) {
      check(`ronda ${ronda}: si la apertura perdió, fue por SIN_CAJA_CAMBIO (llegaron cobros antes) y sigue sin haber caja`, rab2.json.codigo === 'SIN_CAJA_CAMBIO' && (await abiertas()) === 0, rab2)
      const ahora = await pendientes()
      const reab = await abrir(carlos, { fondo_inicial: 2000, notas: ctx.marca, confirmar_sin_caja: ahora.neto })
      cajaId = idCaja(reab)
      check(`ronda ${ronda}: al confirmar de nuevo la cifra actual abre y asigna todo`, reab.status === 201 && reab.json.sin_caja_asignado.monto_neto === ahora.neto, reab)
    }
    const quedan = await pendientes()
    const abiertasN = await abiertas()
    check(`ronda ${ronda}: invariante: una sola caja abierta y ningún pendiente con la caja abierta`, abiertasN === 1 && quedan.n === 0, { abiertasN, quedan })
    // todo pago de esta ronda con flag (201) tiene su venta_efectivo en la caja, exactamente una vez
    const idsOk = [pb.json.id, ...rpagos.filter((r) => r.status === 201).map((r) => r.json.id)]
    const movs = await db`SELECT pago_id::text AS id, count(*)::int AS n, bool_and(caja_id = ${cajaId}::uuid) AS ok FROM soda_master.movimientos_caja
      WHERE tipo = 'venta_efectivo' AND pago_id = ANY(${idsOk}::uuid[]) GROUP BY pago_id`
    check(`ronda ${ronda}: cada cobro sin caja que se registró quedó en la caja nueva UNA vez (${idsOk.length} pagos)`, movs.length === idsOk.length && movs.every((m) => m.n === 1 && m.ok), movs)
    const esperado = 2000 + idsOk.length * 1500
    const cc = await cerrar(cajaId, esperado)
    check(`ronda ${ronda}: el cierre cuadra: esperado ${esperado} y diferencia 0`, cc.status === 200 && Number(cc.json.esperado) === esperado && Number(cc.json.diferencia) === 0, cc.json)
    // las órdenes cuyo cobro perdió la carrera se cobran con tarjeta para dejar las mesas libres
    for (let i = 0; i < ordenes.length; i++) if (rpagos[i].status !== 201) await pagar(carlos, { orden_id: ordenes[i], metodo: 'tarjeta', monto_esperado: 1500 })
  }

  console.log('\n[cobro-sin-caja] dos aperturas a la vez con pendientes')
  for (let ronda = 1; ronda <= 3; ronda++) {
    await L.limpiarMesas(ctx)
    const o = await orden(2, [it(f.pP, 1)])
    await pagar(carlos, { orden_id: o.orden.id, metodo: 'efectivo', monto_esperado: 1500, sin_caja: sin })
    const rs = await Promise.all([1, 2, 3].map(() => abrir(carlos, { fondo_inicial: 1000, notas: ctx.marca, confirmar_sin_caja: 1500 })))
    const ganadoras = rs.filter((r) => r.status === 201)
    const idc = ganadoras[0] && idCaja(ganadoras[0])
    const asignadas = idc ? Number((await db`SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE caja_id = ${idc}::uuid AND tipo = 'venta_efectivo'`)[0].n) : -1
    check(`ronda ${ronda}: 3 aperturas simultáneas → 1×201 y 2×409 (nunca 500), una sola caja abierta y el pendiente asignado una vez`, ganadoras.length === 1 && rs.filter((r) => r.status === 409).length === 2 && (await abiertas()) === 1 && (await pendientes()).n === 0 && asignadas === 1, rs.map((r) => [r.status, r.json && r.json.codigo]))
    if (idc) await cerrar(idc, 1000 + 1500)
  }

  // ───────────── limpieza ─────────────
  await L.limpiarMesas(ctx)
  // lo que pudiera quedar pendiente de esta prueba se asigna y cierra con diferencia 0 (nunca queda efectivo huérfano)
  const resto = await pendientes()
  if (resto.n > 0 && (await abiertas()) === 0) {
    const r = await abrir(carlos, { fondo_inicial: 0, notas: ctx.marca, confirmar_sin_caja: resto.neto })
    if (idCaja(r)) await cerrar(idCaja(r), resto.neto)
  }
  const huerfano = await pendientes()
  check('al terminar no queda efectivo sin caja pendiente ni una caja abierta por la prueba', huerfano.n === 0 && (await abiertas()) === 0, huerfano)
}
