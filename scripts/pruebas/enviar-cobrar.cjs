/**
 * Sesión 28 (W6): botón «Enviar y Cobrar» del POS.
 *
 * El botón NO tiene endpoint propio: es `POST /api/ordenes/enviar` seguido de `POST /api/pagos` (dos transacciones,
 * como decidió el ROADMAP). Esta prueba ejecuta ese mismo recorrido por HTTP, con los mismos cuerpos que arma
 * `lib/cobro-cliente.ts`, y comprueba lo que la pantalla promete (lo llama `cobro.cjs`; también `--modulo=cobro`):
 *  - enviar y cobrar con cada método (efectivo con vuelto, transferencia, tarjeta manual y Wibo): la orden queda pagada
 *    y el KDS la sigue mostrando (etiqueta PAGADA) mientras haya ítems sin terminar;
 *  - caja cerrada con efectivo → 409 CAJA_CERRADA; el envío ya hecho queda pendiente y el reintento cobra UNA sola vez;
 *  - doble cobro 409, monto manipulado 409 (con el monto del servidor), método inválido y Wibo sin referencia 400;
 *  - un mesero envía bien y el cobro le da 403 (la orden queda pendiente); un mesero con rol adicional de cajero pasa
 *    la comprobación de rol (400 por el cuerpo inválido, no 403);
 *  - descuento + cobro parcial, y la venta híbrida (parte pagada con Wibo y el resto en SodaMaster);
 *  - cierre de caja con diferencia 0 tras mezclar los métodos;
 *  - carreras de 3 rondas: dos «Enviar y Cobrar» a la vez sobre la misma mesa y dos cobros a la vez del mismo ítem;
 *  - comprobaciones estáticas de las pantallas: el botón solo para quien puede cobrar, el diálogo comparte el panel
 *    de método con Pagos y nunca manda usuario ni rol.
 * Los cobros con `wibo` los hace el cajero real (la auditoría es de solo adición, como en `metodos-pago`).
 */
const fs = require('fs')
const path = require('path')
const L = require('./lib.cjs')
const { check, api, enviar, it } = L

exports.nombre = 'enviar-cobrar'

const RAIZ = path.resolve(__dirname, '..', '..')
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8')

exports.correr = async function (ctx) {
  const { f, mesa, admin, maria, carlos, ezio, db } = ctx
  const sinCaja = !ctx.cajaAjena
  const pagar = (ses, body) => api(ses, 'POST', '/api/pagos', body)
  const REF = () => 'EC-' + Math.random().toString(36).slice(2, 8).toUpperCase()
  const movs = async (pagoId) => Number((await db`SELECT count(*)::int AS n FROM soda_master.movimientos_caja WHERE pago_id = ${pagoId}::uuid`)[0].n)
  const pagosDe = (ordenId) => db`SELECT id, metodo, monto::float AS monto, referencia FROM soda_master.pagos WHERE orden_id = ${ordenId}::uuid ORDER BY created_at`
  const estado = async (ordenId) => ((await L.ordenRow(ctx, ordenId)) || {}).estado
  /** Lo que hace el botón: envía la comanda (abre la mesa) y devuelve la orden guardada con sus ítems. */
  const enviarComanda = async (ses, n, items) => (await enviar(ses, { mesa_id: mesa[n], items })).json
  const enKds = async (ordenId) => {
    const l = await api(ezio, 'GET', '/api/ordenes?kds=true')
    return Array.isArray(l.json) ? l.json.find((o) => o.id === ordenId) || null : null
  }

  await L.limpiarMesas(ctx)
  await L.reponer(ctx, L.BIG)

  // ───────────── estático: pantallas ─────────────
  console.log('\n[enviar-cobrar] las pantallas (comprobación estática)')
  const pos = leer('components', 'pos-page.tsx')
  const pagos = leer('components', 'pagos-page.tsx')
  const dialogo = leer('components', 'cobro', 'dialogo-enviar-cobrar.tsx')
  const panel = leer('components', 'cobro', 'panel-metodo-pago.tsx')
  const reglas = leer('lib', 'cobro-cliente.ts')
  const botones = (pos.match(/<Wallet [^>]*\/> Enviar y Cobrar/g) || []).length
  const bloquesGuardados = (pos.match(/\{puedeCobrar && \(\s*<div className="mt-2">\s*<Button[\s\S]*?Enviar y Cobrar/g) || []).length
  // Sesión 29: el botón depende del permiso `cobrar` (ticks o rol + temporales), no de una lista de roles.
  check('el POS y Pagos calculan el permiso de cobrar con `tienePermiso('cobrar')` (permisos efectivos de la sesión)', /const puedeCobrar = tienePermiso\('cobrar'\)/.test(pos) && /const puedeCobrar = tienePermiso\('cobrar'\)/.test(pagos) && /PERMISO_COBRO_PANTALLA = 'cobrar'/.test(reglas))
  check('«Enviar y Cobrar» aparece solo dentro de {puedeCobrar && …} (escritorio y cajón móvil)', bloquesGuardados === 2 && botones === 2, { bloquesGuardados, botones })
  check('el diálogo se monta solo al abrir (su estado nace limpio en cada mesa: F74 no aplica) y se pausa para el descuento', /\{showEnviarCobrar && currentComanda && \(\s*<DialogoEnviarCobrar/.test(pos) && /pausado=\{showDescuentoDialog\}/.test(pos))
  check('Pagos y el diálogo usan el MISMO panel de método y las mismas reglas (sin duplicar la validación de la referencia)', /PanelMetodoPago/.test(pagos) && /PanelMetodoPago/.test(dialogo) && !/referenciaPagoValida\(/.test(pagos) && !/referenciaPagoValida\(/.test(dialogo) && /motivoCobroNoConfirmable/.test(pagos) && /motivoCobroNoConfirmable/.test(dialogo))
  check('el panel compartido no ofrece Wibo en el POS (ya se preguntó) y, con la caja cerrada, el efectivo es un cobro sin caja con confirmación (W6b), ya no queda desactivado', /METODOS_COBRO_POS = \['efectivo', 'transferencia', 'tarjeta_manual'\]/.test(dialogo) && /Sin caja/.test(panel) && !/Abre la caja/.test(panel) && !/disabled=\{efectivoSinCaja\}/.test(panel))
  check('el diálogo cobra solo por crearPagoApi (nunca manda usuario, rol ni montos calculados por el servidor)', !/usuario_id|\busuario:|\brol:|fetch\('\/api\/pagos'/.test(dialogo) && !/usuario_id/.test(reglas))
  // Bloque «cobro en pantalla» (F77 y F74)
  const botonesDescuento = pos.match(/onClick=\{handleOpenDescuento\}[\s\S]{0,260}?<Percent/g) || []
  check('F77: los 2 botones de descuento del POS (escritorio y móvil) se deshabilitan sin id guardado y dicen por qué', botonesDescuento.length === 2 && botonesDescuento.every((b) => /!descuentoDisponible/.test(b) && /MENSAJE_DESCUENTO_SIN_ENVIAR/.test(b)), { n: botonesDescuento.length })
  check('F77: descuentoDisponible sale de isPersistedId y handleOpenDescuento no abre el diálogo con id temporal', /const descuentoDisponible = !!currentComanda && isPersistedId\(currentComanda\.id\)/.test(pos) && /const handleOpenDescuento = \(\) => \{[\s\S]{0,200}!isPersistedId\(currentComanda\.id\)\) \{\s*showToast\(MENSAJE_DESCUENTO_SIN_ENVIAR/.test(pos) && /Envía la comanda para aplicar un descuento/.test(pos))
  const efectoComanda = (pagos.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[selectedComandaId\]\)/) || [''])[0]
  check('F74: el efecto de selectedComandaId de Pagos reinicia el método a efectivo y la referencia a vacío', /setMetodoPago\('efectivo'\)/.test(efectoComanda) && /setReferenciaPago\(''\)/.test(efectoComanda), { efectoComanda: efectoComanda.length })
  const dTmp = await api(admin, 'POST', '/api/descuentos', { orden_id: 'tmp-123', tipo: 'porcentaje', valor: 10, motivo: ctx.marca })
  check('F77: el servidor sigue exigiendo el uuid de una orden guardada (id temporal → 400)', dTmp.status === 400, dTmp)
  check('el reintento del cobro no vuelve a enviar la comanda (onEnviar solo se llama al responder la pregunta de Wibo)', (dialogo.match(/onEnviar\(\)/g) || []).length === 1)

  // ───────────── cada método ─────────────
  console.log('\n[enviar-cobrar] enviar y cobrar con cada método')
  let cajaId = null
  if (sinCaja) {
    // Caja cerrada: el efectivo da 409 CAJA_CERRADA, la comanda ya enviada queda pendiente y el reintento cobra una sola vez.
    const o = await enviarComanda(admin, 2, [it(f.pP, 2)])
    const ordenId = o.orden.id
    check('el envío guarda la orden en una transacción (200, en cocina, 1 ítem de 2 unidades)', !!ordenId && o.items.length === 1 && (await estado(ordenId)) === 'en_cocina', o)
    const ef = await pagar(admin, { orden_id: ordenId, metodo: 'efectivo', monto_esperado: 3000, efectivo_recibido: 5000 })
    check('efectivo con la caja cerrada → 409 CAJA_CERRADA', ef.status === 409 && ef.json.codigo === 'CAJA_CERRADA', ef)
    check('el cobro fallido deja la comanda ENVIADA y pendiente (en_cocina, sin pagos ni ítems pagados): aparece en Pagos', (await estado(ordenId)) === 'en_cocina' && (await pagosDe(ordenId)).length === 0 && (await L.itemsDe(ctx, ordenId)).every((i) => !i.pagado))
    const reintentos = await Promise.all([
      pagar(admin, { orden_id: ordenId, metodo: 'transferencia', monto_esperado: 3000, referencia: 'OP-EC1' }),
      pagar(admin, { orden_id: ordenId, metodo: 'transferencia', monto_esperado: 3000, referencia: 'OP-EC1' }),
    ])
    const ok201 = reintentos.filter((r) => r.status === 201)
    const filas = await pagosDe(ordenId)
    check('el reintento (dos clics a la vez) cobra UNA sola vez: 1×201, el otro 409, una fila de pago', ok201.length === 1 && reintentos.filter((r) => r.status === 409).length === 1 && filas.length === 1 && filas[0].metodo === 'transferencia', { estados: reintentos.map((r) => r.status), filas })
    check('la orden quedó pagada y sin tocar la caja', (await estado(ordenId)) === 'pagado' && (await movs(ok201[0].json.id)) === 0)
    const enK = await enKds(ordenId)
    check('el KDS la sigue mostrando como pagada (etiqueta PAGADA) con los ítems sin terminar', !!enK && enK.estado === 'pagado', enK && { estado: enK.estado })
    await L.limpiarMesas(ctx)
    const caja = await api(carlos, 'POST', '/api/caja', { fondo_inicial: 20000, notas: ctx.marca })
    cajaId = (caja.json.caja && caja.json.caja.id) || caja.json.id
    check('se abre la caja con fondo 20.000 para seguir', [200, 201].includes(caja.status) && !!cajaId, caja)
  } else {
    check('(omitido: hay una caja abierta ajena, no se toca; el caso de caja cerrada no se puede probar)', true)
  }

  let efectivoNeto = 0
  const casos = [
    ['efectivo con vuelto (recibido 5.000, total 3.000)', 3, [it(f.pP, 2)], { metodo: 'efectivo', efectivo_recibido: 5000 }, 3000, 3000, 2000],
    ['transferencia con n.º de operación', 5, [it(f.pP, 1)], { metodo: 'transferencia', referencia: 'OP-9001' }, 1500, 0, 0],
    ['tarjeta manual con n.º de voucher', 6, [it(f.pP, 1)], { metodo: 'tarjeta_manual', referencia: 'V-5521' }, 1500, 0, 0],
    ['pagado con Wibo (referencia de retiro)', 7, [it(f.pP, 1)], { metodo: 'wibo', referencia: REF() }, 1500, 0, 0],
  ]
  for (const [nombre, n, items, extra, monto, entraEfectivo, vuelto] of casos) {
    if (extra.metodo === 'efectivo' && !cajaId) {
      check(`${nombre}: (omitido, sin caja propia)`, true)
      continue
    }
    const o = await enviarComanda(admin, n, items)
    const r = await pagar(admin, { orden_id: o.orden.id, monto_esperado: monto, ...extra })
    check(`${nombre}: 201, método registrado y orden cerrada`, r.status === 201 && r.json.metodo === extra.metodo && r.json.orden_cerrada === true, r)
    if (extra.metodo === 'efectivo') check(`${nombre}: vuelto ${vuelto}`, Number(r.json.vuelto) === vuelto, r.json)
    const filasCaja = await db`SELECT tipo, monto::float AS m FROM soda_master.movimientos_caja WHERE pago_id = ${r.json.id}::uuid`
    const neto = filasCaja.reduce((s, x) => s + (x.tipo === 'venta_efectivo' ? x.m : x.tipo === 'vuelto' ? -x.m : 0), 0)
    check(`${nombre}: efecto en el efectivo de caja = ${entraEfectivo}`, neto === entraEfectivo && (extra.metodo === 'efectivo' || filasCaja.length === 0), filasCaja)
    efectivoNeto += neto
    check(`${nombre}: la orden queda pagada y el KDS la muestra como PAGADA`, (await estado(o.orden.id)) === 'pagado' && (await enKds(o.orden.id))?.estado === 'pagado')
    check(`${nombre}: los ítems quedan marcados como pagados con ese pago`, (await L.itemsDe(ctx, o.orden.id)).every((i) => i.pagado === true))
  }

  // ───────────── rechazos ─────────────
  console.log('\n[enviar-cobrar] rechazos: doble cobro, monto manipulado, método, referencia y rol')
  const oR = await enviarComanda(admin, 8, [it(f.pP, 1)])
  const OR = oR.orden.id
  const malos = [
    ['método inválido', { orden_id: OR, metodo: 'bitcoin', monto_esperado: 1500 }],
    ['Wibo sin referencia', { orden_id: OR, metodo: 'wibo', monto_esperado: 1500 }],
    ['Wibo con referencia con espacios (un nombre de cliente)', { orden_id: OR, metodo: 'wibo', monto_esperado: 1500, referencia: 'Juan Perez' }],
    ['tarjeta manual con efectivo recibido', { orden_id: OR, metodo: 'tarjeta_manual', monto_esperado: 1500, efectivo_recibido: 2000 }],
    ['campo que el navegador nunca manda (usuario_id)', { orden_id: OR, metodo: 'transferencia', monto_esperado: 1500, usuario_id: admin.id }],
  ]
  for (const [nombre, b] of malos) {
    const r = await pagar(admin, b)
    check(`${nombre} → 400 DATOS_INVALIDOS`, r.status === 400 && r.json.codigo === 'DATOS_INVALIDOS', r)
  }
  const mm = await pagar(admin, { orden_id: OR, metodo: 'transferencia', monto_esperado: 1 })
  check('monto manipulado → 409 MONTO_DISTINTO con el monto del servidor (1.500)', mm.status === 409 && mm.json.codigo === 'MONTO_DISTINTO' && mm.json.monto_servidor === 1500, mm)
  const m403 = await pagar(maria, { orden_id: OR, metodo: 'transferencia', monto_esperado: 1500 })
  const m403w = await pagar(maria, { orden_id: OR, metodo: 'wibo', monto_esperado: 1500, referencia: REF() })
  check('mesero que fuerza el cobro → 403 (transferencia y Wibo)', m403.status === 403 && m403w.status === 403, [m403.status, m403w.status])
  check('lo rechazado no dejó pagos ni auditoría y la orden sigue enviada y pendiente', (await pagosDe(OR)).length === 0 && (await estado(OR)) === 'en_cocina' && Number((await db`SELECT count(*)::int AS n FROM soda_master.auditoria_admin WHERE accion = 'cobro_wibo' AND detalles->>'orden_id' = ${OR}`)[0].n) === 0)
  const tmp = await L.crearUsuarioPrueba(ctx, 'mesero', { roles_adicionales: ['cajero'] })
  const rolAdicional = await pagar(tmp.sesion, { orden_id: OR, metodo: 'bitcoin', monto_esperado: 1 })
  check('un mesero con rol adicional de cajero pasa la comprobación de rol (400 por el cuerpo, no 403)', rolAdicional.status === 400, rolAdicional)
  const meseroPuro = await pagar(maria, { orden_id: OR, metodo: 'bitcoin', monto_esperado: 1 })
  check('el mesero sin ese rol recibe 403 antes de mirar el cuerpo', meseroPuro.status === 403, meseroPuro)
  check('sin sesión → 401', (await pagar(null, { orden_id: OR, metodo: 'transferencia', monto_esperado: 1500 })).status === 401)
  const okR = await pagar(carlos, { orden_id: OR, metodo: 'tarjeta_manual', monto_esperado: 1500, referencia: 'V-0001' })
  check('el cajero cobra la orden que el mesero dejó pendiente (201)', okR.status === 201 && okR.json.cobrado_por === carlos.id, okR)
  const doble = await pagar(admin, { orden_id: OR, metodo: 'transferencia', monto_esperado: 1500 })
  check('doble cobro → 409 ORDEN_YA_PAGADA y una sola fila de pago', doble.status === 409 && doble.json.codigo === 'ORDEN_YA_PAGADA' && (await pagosDe(OR)).length === 1, doble)
  const mesaMesero = await enviarComanda(maria, 9, [it(f.pP, 1)])
  check('un mesero sí envía la comanda (200) aunque no pueda cobrarla: queda pendiente en Pagos', !!mesaMesero.orden && (await estado(mesaMesero.orden.id)) === 'en_cocina')
  await L.limpiarMesas(ctx)

  // ───────────── descuento + parcial + híbrida ─────────────
  console.log('\n[enviar-cobrar] descuento, cobro parcial y venta híbrida (Wibo + SodaMaster)')
  const oD = await enviarComanda(admin, 10, [it(f.pP, 1), it(f.pP, 1), it(f.pP, 1)])
  const OD = oD.orden.id
  const ids = oD.items.map((i) => i.id)
  const desc = await api(admin, 'POST', '/api/descuentos', { orden_id: OD, tipo: 'porcentaje', valor: 10, motivo: ctx.marca })
  check('el descuento del 10 % se aplica después del envío (la orden ya está guardada)', desc.status === 200 || desc.status === 201, desc)
  const sinPartes = await pagar(admin, { orden_id: OD, metodo: 'wibo', referencia: REF(), monto_esperado: 1350, item_orden_ids: [ids[0]] })
  check('venta híbrida: 1 de 3 ítems pagado con Wibo (parte del descuento prorrateada: 1.500 − 150 = 1.350) → 201, la orden sigue abierta', sinPartes.status === 201 && sinPartes.json.metodo === 'wibo' && sinPartes.json.orden_cerrada !== true && (await estado(OD)) !== 'pagado', sinPartes)
  check('lo pagado con Wibo no tocó la caja', (await movs(sinPartes.json.id)) === 0)
  const itemsTras = await L.itemsDe(ctx, OD)
  check('solo el ítem marcado quedó pagado', itemsTras.filter((i) => i.pagado).length === 1 && itemsTras.find((i) => i.id === ids[0]).pagado === true)
  const resto = await pagar(admin, { orden_id: OD, metodo: 'transferencia', referencia: 'OP-HIB', monto_esperado: 2700 })
  check('el resto se cobra en SodaMaster con el descuento que faltaba (3.000 − 300 = 2.700) → 201 y orden cerrada', resto.status === 201 && resto.json.orden_cerrada === true, resto)
  const filasD = await pagosDe(OD)
  check('cada parte quedó separada por cómo se pagó (wibo 1.350 + transferencia 2.700) y la suma es el total con descuento (4.050)', filasD.map((x) => x.metodo).join() === 'wibo,transferencia' && filasD.reduce((s, x) => s + x.monto, 0) === 4050, filasD)
  const oP = await enviarComanda(admin, 2, [it(f.pP, 1), it(f.pP, 1)])
  const parcial = await pagar(carlos, { orden_id: oP.orden.id, metodo: 'tarjeta_manual', monto_esperado: 1500, item_orden_ids: [oP.items[0].id] })
  check('cobro parcial de un ítem con tarjeta manual → 201, la orden queda abierta con el otro ítem pendiente', parcial.status === 201 && (await estado(oP.orden.id)) !== 'pagado' && (await L.itemsDe(ctx, oP.orden.id)).filter((i) => !i.pagado).length === 1, parcial)
  const parcial2 = await pagar(carlos, { orden_id: oP.orden.id, metodo: 'transferencia', monto_esperado: 1500 })
  check('el resto se cobra después (otra vez 201) y la orden se cierra', parcial2.status === 201 && (await estado(oP.orden.id)) === 'pagado', parcial2)
  await L.limpiarMesas(ctx)

  // ───────────── caja ─────────────
  if (cajaId) {
    console.log('\n[enviar-cobrar] cierre de caja tras mezclar métodos')
    const detalle = await api(carlos, 'GET', '/api/caja/' + cajaId)
    const esperado = Number(((detalle.json && (detalle.json.resumen || (detalle.json.caja && detalle.json.caja.resumen))) || {}).efectivo_esperado)
    check(`el efectivo esperado es fondo + efectivo neto (${20000 + efectivoNeto}); transferencia, tarjeta manual y Wibo no cuentan`, esperado === 20000 + efectivoNeto, { esperado, efectivoNeto })
    const cierre = await api(carlos, 'POST', '/api/caja/cerrar', { caja_id: cajaId, efectivo_contado: 20000 + efectivoNeto, notas: ctx.marca })
    check('cierre de caja: esperado = contado y diferencia 0', cierre.status === 200 && Number(cierre.json.diferencia) === 0, cierre.json)
  }

  // ───────────── carreras ─────────────
  console.log('\n[enviar-cobrar] carreras (3 rondas)')
  let rondasMesa = 0
  const detMesa = []
  for (let k = 0; k < 3; k++) {
    const desde = (await db`SELECT clock_timestamp()::text AS t`)[0].t // solo cuenta lo que crea ESTA ronda
    // Dos cajeros pulsan «Enviar y Cobrar» a la vez sobre la misma mesa vacía: cada flujo envía (abre) y luego cobra.
    const flujo = async (quienEnvia, quienCobra, metodo, extra) => {
      const e = await enviar(quienEnvia, { mesa_id: mesa[3], items: [it(f.pP, 1)] })
      if (e.status !== 200) return { envio: e.status }
      const p = await pagar(quienCobra, { orden_id: e.json.orden.id, metodo, monto_esperado: 1500, ...extra })
      return { envio: 200, cobro: p.status, orden: e.json.orden.id }
    }
    const [a, b] = await Promise.all([flujo(admin, admin, 'transferencia', { referencia: 'OP-RA' }), flujo(maria, carlos, 'tarjeta_manual', { referencia: 'V-RB' })])
    const abiertos = [a, b].filter((x) => x.envio === 200)
    const ordenes = await db`SELECT id FROM soda_master.ordenes WHERE mesa_id = ${mesa[3]}::uuid AND created_at >= ${desde}::timestamptz`
    const totalPagos = Number((await db`SELECT count(*)::int AS n FROM soda_master.pagos p JOIN soda_master.ordenes o ON o.id = p.orden_id WHERE o.mesa_id = ${mesa[3]}::uuid AND p.created_at >= ${desde}::timestamptz`)[0].n)
    const ok = abiertos.length === 1 && abiertos[0].cobro === 201 && [a, b].filter((x) => x.envio === 409).length === 1 && ordenes.length === 1 && totalPagos === 1
    if (ok) rondasMesa++
    else detMesa.push({ k, a, b, ordenes: ordenes.length, totalPagos })
    await L.limpiarMesas(ctx)
  }
  check(`dos «Enviar y Cobrar» a la vez sobre la misma mesa: se abre una sola orden, un solo pago, el otro envío 409 (${rondasMesa}/3)`, rondasMesa === 3, detMesa)

  let rondasItem = 0
  const detItem = []
  for (let k = 0; k < 3; k++) {
    const o = await enviarComanda(admin, 5, [it(f.pP, 1), it(f.pP, 1)])
    const it0 = o.items[0].id
    const rs = await Promise.all([
      pagar(admin, { orden_id: o.orden.id, metodo: 'transferencia', monto_esperado: 1500, item_orden_ids: [it0] }),
      pagar(carlos, { orden_id: o.orden.id, metodo: 'tarjeta_manual', monto_esperado: 1500, item_orden_ids: [it0] }),
    ])
    const gan = rs.filter((r) => r.status === 201)
    const filas = await pagosDe(o.orden.id)
    const pagados = (await L.itemsDe(ctx, o.orden.id)).filter((i) => i.pagado)
    const ok = gan.length === 1 && rs.filter((r) => r.status === 409).length === 1 && filas.length === 1 && pagados.length === 1 && pagados[0].id === it0
    if (ok) rondasItem++
    else detItem.push({ k, estados: rs.map((r) => r.status), filas: filas.length, pagados: pagados.length })
    await L.limpiarMesas(ctx)
  }
  check(`dos cobros a la vez del mismo ítem: gana uno, el otro 409 y el ítem queda pagado una sola vez (${rondasItem}/3)`, rondasItem === 3, detItem)
  check('no quedaron órdenes activas en las mesas de prueba', (await Promise.all(ctx.MESAS.map((n) => L.activasMesa(ctx, n)))).every((x) => x.length === 0))
}
