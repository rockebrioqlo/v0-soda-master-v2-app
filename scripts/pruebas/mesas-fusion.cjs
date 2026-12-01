/**
 * Módulo `mesas-fusion` (sesión 32, W5): marcado manual, fusión y separación de mesas.
 *
 *  1. Acceso y validación: sin sesión 401, cocina 403, cuerpos inválidos 400 (uno solo, repetidas, no uuid, campo ajeno,
 *     principal fuera de la lista), mesa inexistente 404.
 *  2. Marcado manual: mesero y cajero marcan una mesa ocupada sin comanda; cocina 403; `ultima_orden_estado` en `GET /api/mesas`.
 *  3. Fusión: mesero y cajero (y admin) fusionan; la de menor número o la pedida es la principal; la que tiene la comanda
 *     manda; dos comandas → 409 `FUSION_COMANDAS_DISTINTAS` sin cambiar nada; una orden vacía reciente también cuenta; una mesa ya
 *     fusionada → 409 `MESA_YA_FUSIONADA`; auditoría `fusion_mesas` y `separar_mesas` con solo números de mesa.
 *  4. Reglas de una mesa fusionada: no se libera ni se reserva (409 `MESA_FUSIONADA`, sí queda «ocupada»), no se borra, no abre
 *     comanda propia (la secundaria), y separar con la comanda activa es 409 `FUSION_CON_COMANDA` por cualquier mesa de la fusión.
 *  5. Carreras (3 rondas): fusiones que se cruzan, fusión contra envío, separar contra envío y separar contra separar:
 *     nunca 500, nunca una comanda activa en una mesa secundaria ni una mesa libre con comanda activa.
 *
 * Usa las mesas de prueba 5, 6, 7, 8, 9 y 10 (las que `limpiarMesas` libera y separa) y dos mesas que crea y borra; no toca las mesas 1 y 4.
 */
const fs = require('fs')
const path = require('path')
const L = require('./lib.cjs')
const { check, api, enviar, it, sleep, UUID_FALSO } = L

exports.nombre = 'mesas-fusion'

const RAIZ = path.resolve(__dirname, '..', '..')
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8')

exports.correr = async function (ctx) {
  const { f, mesa, admin, mesero, cajero, cocina, db, marca } = ctx
  const cod = (r) => r.json?.codigo
  const fusionar = (ses, ids, extra = {}) => api(ses, 'POST', '/api/mesas/fusion', { mesa_ids: ids.map((n) => (typeof n === 'number' ? mesa[n] : n)), ...extra })
  const separar = (ses, n) => api(ses, 'POST', '/api/mesas/fusion/separar', { mesa_id: typeof n === 'number' ? mesa[n] : n })
  const patch = (ses, id, body) => api(ses, 'PATCH', '/api/mesas', { id, ...body })
  const fila = async (n) => (await db`SELECT estado, fusionada_con FROM soda_master.mesas WHERE id = ${typeof n === 'number' ? mesa[n] : n}::uuid`)[0]
  const idDe = (n) => (typeof n === 'number' ? mesa[n] : n)
  const enApi = async (n) => (await api(admin, 'GET', '/api/mesas')).json.find((m) => m.id === idDe(n))
  const sinFusion = async (ns) => (await Promise.all(ns.map(fila))).every((x) => x.fusionada_con === null)
  const todasLibres = async () => { for (const n of [5, 6, 7, 8, 9, 10]) await patch(admin, mesa[n], { estado: 'libre' }) }
  const cobrar = async (ordenId) => {
    const its = await L.itemsDe(ctx, ordenId)
    const monto = its.filter((i) => !i.pagado).reduce((s, i) => s + Number(i.precio_unitario) * Number(i.cantidad), 0)
    return api(cajero, 'POST', '/api/pagos', { orden_id: ordenId, metodo: 'tarjeta', monto_esperado: monto })
  }
  const auditorias = async (accion) => Number((await db`SELECT count(*)::int AS n FROM soda_master.auditoria_admin WHERE accion = ${accion}`)[0].n)
  const reiniciar = async () => {
    await L.limpiarMesas(ctx)
    await todasLibres()
  }
  const invariantes = async () => {
    // ninguna orden activa en una mesa secundaria; ninguna mesa libre con una comanda activa con ítems; ninguna fusión de una sola mesa
    const sec = await db`SELECT count(*)::int AS n FROM soda_master.ordenes o JOIN soda_master.mesas m ON m.id = o.mesa_id
      WHERE m.fusionada_con IS NOT NULL AND o.estado NOT IN ('pagado','cancelado','perdida')`
    const lib = await db`SELECT count(*)::int AS n FROM soda_master.ordenes o JOIN soda_master.mesas m ON m.id = o.mesa_id
      WHERE m.estado = 'disponible' AND o.estado NOT IN ('pagado','cancelado','perdida')
        AND EXISTS (SELECT 1 FROM soda_master.items_orden i WHERE i.orden_id = o.id)`
    // ninguna mesa secundaria apunta a otra que también es secundaria (sin cadenas)
    const cadena = await db`SELECT count(*)::int AS n FROM soda_master.mesas a JOIN soda_master.mesas b ON b.id = a.fusionada_con
      WHERE b.fusionada_con IS NOT NULL`
    return Number(sec[0].n) === 0 && Number(lib[0].n) === 0 && Number(cadena[0].n) === 0
  }

  await reiniciar()
  await L.reponer(ctx, L.BIG)

  try {
    // ───────────────────────── 1. Acceso y validación ─────────────────────────
    console.log('\n[mesas-fusion] acceso y validación')
    const sinSesion = await fetch(L.BASE + '/api/mesas/fusion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mesa_ids: [mesa[8], mesa[9]] }) })
    const sinSesion2 = await fetch(L.BASE + '/api/mesas/fusion/separar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mesa_id: mesa[8] }) })
    check('sin sesión: 401 en fusionar y en separar', sinSesion.status === 401 && sinSesion2.status === 401, [sinSesion.status, sinSesion2.status])
    const c1 = await fusionar(cocina, [8, 9])
    const c2 = await separar(cocina, 8)
    check('cocina: 403 en fusionar y en separar, y no cambia nada', c1.status === 403 && c2.status === 403 && (await sinFusion([8, 9])), [c1.status, c2.status])
    const malos = [
      ['una sola mesa', { mesa_ids: [mesa[8]] }],
      ['mesas repetidas', { mesa_ids: [mesa[8], mesa[8]] }],
      ['id que no es uuid', { mesa_ids: [mesa[8], 'no-es-uuid'] }],
      ['más de 10 mesas', { mesa_ids: Array.from({ length: 11 }, (_, i) => `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`) }],
      ['campo ajeno (usuario_id)', { mesa_ids: [mesa[8], mesa[9]], usuario_id: UUID_FALSO }],
      ['principal fuera de la lista', { mesa_ids: [mesa[8], mesa[9]], principal_id: mesa[10] }],
      ['sin mesa_ids', {}],
    ]
    const rm = []
    for (const [, body] of malos) rm.push(await api(admin, 'POST', '/api/mesas/fusion', body))
    check('cuerpos inválidos → 400 (' + malos.map((m) => m[0]).join(', ') + ')', rm.every((r) => r.status === 400), rm.map((r) => r.status))
    const r400s = [await api(admin, 'POST', '/api/mesas/fusion/separar', {}), await api(admin, 'POST', '/api/mesas/fusion/separar', { mesa_id: 'x' }), await api(admin, 'POST', '/api/mesas/fusion/separar', { mesa_id: mesa[8], extra: 1 })]
    check('separar con cuerpo inválido → 400', r400s.every((r) => r.status === 400), r400s.map((r) => r.status))
    const noExiste = await fusionar(admin, [8, UUID_FALSO])
    const noExisteSep = await separar(admin, UUID_FALSO)
    check('mesa inexistente → 404 (fusionar y separar) y la mesa real no cambia', noExiste.status === 404 && noExisteSep.status === 404 && (await sinFusion([8])), [noExiste.status, noExisteSep.status])
    const sinFus = await separar(mesero, 8)
    check('separar una mesa que no está fusionada → 409 MESA_SIN_FUSION', sinFus.status === 409 && cod(sinFus) === 'MESA_SIN_FUSION', [sinFus.status, cod(sinFus)])

    // ───────────────────────── 2. Marcado manual ─────────────────────────
    console.log('\n[mesas-fusion] marcado manual de una mesa como ocupada')
    const mm = await patch(mesero, mesa[10], { estado: 'ocupada' })
    check('el mesero marca la mesa 10 como ocupada sin comanda: 200 y la base lo guarda', mm.status === 200 && mm.json?.estado === 'ocupada' && (await fila(10)).estado === 'ocupada', [mm.status, mm.json?.estado])
    const m10 = await enApi(10)
    check('GET /api/mesas: ocupada, sin fusión, sin comanda y sin última orden de esa mesa pagada (la pantalla dice «ocupada sin comanda» o «pagada»)', m10?.estado === 'ocupada' && m10.fusionada_con === null && m10.fusion_principal === false && 'ultima_orden_estado' in m10, m10)
    const mc = await patch(cocina, mesa[10], { estado: 'libre' })
    check('cocina no cambia el estado de una mesa → 403', mc.status === 403, mc.status)
    const ml = await patch(cajero, mesa[10], { estado: 'libre' })
    const mo = await patch(cajero, mesa[10], { estado: 'ocupada' })
    check('el cajero la libera y la vuelve a marcar ocupada a mano → 200 y 200', ml.status === 200 && mo.status === 200 && (await fila(10)).estado === 'ocupada', [ml.status, mo.status])
    await patch(admin, mesa[10], { estado: 'libre' })

    // ───────────────────────── 3. Fusión sin comandas ─────────────────────────
    console.log('\n[mesas-fusion] fusión sin comandas, roles y auditoría')
    const aud0 = await auditorias('fusion_mesas')
    const fu = await fusionar(mesero, [9, 8])
    const f8 = await fila(8)
    const f9 = await fila(9)
    check('el mesero fusiona las mesas 8 y 9: 200, ambas ocupadas, la de menor número es la principal', fu.status === 200 && Array.isArray(fu.json) && fu.json.length === 2 && f8.estado === 'ocupada' && f9.estado === 'ocupada' && f8.fusionada_con === null && f9.fusionada_con === mesa[8], [fu.status, f8, f9])
    const a8 = await enApi(8)
    const a9 = await enApi(9)
    check('GET /api/mesas: la 8 es principal (fusion_principal) y la 9 apunta a ella (fusionada_con)', a8?.fusion_principal === true && a8.fusionada_con === null && a9?.fusion_principal === false && a9.fusionada_con === mesa[8], [a8, a9])
    const aud = await db`SELECT usuario_rol, entidad, entidad_id, detalles FROM soda_master.auditoria_admin WHERE accion = 'fusion_mesas' ORDER BY created_at DESC LIMIT 1`
    check('auditoría fusion_mesas (una entrada nueva) con solo los números de mesa y la principal', (await auditorias('fusion_mesas')) === aud0 + 1 && aud[0]?.entidad === 'mesa' && aud[0].entidad_id === mesa[8] && JSON.stringify(aud[0].detalles) === JSON.stringify({ mesas: [8, 9], principal: 8 }), aud[0])
    const ya = await fusionar(cajero, [9, 10])
    const ya2 = await fusionar(admin, [8, 10])
    check('fusionar una mesa que ya está fusionada (secundaria o principal) → 409 MESA_YA_FUSIONADA y la 10 no cambia', ya.status === 409 && cod(ya) === 'MESA_YA_FUSIONADA' && ya2.status === 409 && cod(ya2) === 'MESA_YA_FUSIONADA' && (await fila(10)).fusionada_con === null && (await fila(10)).estado === 'disponible', [ya.status, cod(ya), ya2.status, cod(ya2)])

    console.log('\n[mesas-fusion] reglas de una mesa fusionada')
    const lib8 = await patch(admin, mesa[8], { estado: 'libre' })
    const res9 = await patch(mesero, mesa[9], { estado: 'reservada' })
    const lib9 = await patch(admin, mesa[9], { estado: 'libre' })
    check('liberar o reservar una mesa fusionada (principal o secundaria, cualquier rol) → 409 MESA_FUSIONADA y siguen ocupadas', [lib8, res9, lib9].every((r) => r.status === 409 && cod(r) === 'MESA_FUSIONADA') && (await fila(8)).estado === 'ocupada' && (await fila(9)).estado === 'ocupada', [lib8.status, cod(lib8), res9.status, lib9.status])
    const oc = await patch(mesero, mesa[9], { estado: 'ocupada' })
    check('«ocupada» sí vale en una mesa fusionada (no cambia nada) → 200', oc.status === 200 && (await fila(9)).fusionada_con === mesa[8], oc.status)
    const envSec = await enviar(mesero, { mesa_id: mesa[9], items: [it(f.pP, 1)] })
    const ordsSec = await db`SELECT count(*)::int AS n FROM soda_master.ordenes WHERE mesa_id = ${mesa[9]}::uuid AND estado NOT IN ('pagado','cancelado','perdida')`
    check('abrir una comanda en la mesa secundaria → 409 MESA_FUSIONADA y no se crea ninguna orden', envSec.status === 409 && cod(envSec) === 'MESA_FUSIONADA' && Number(ordsSec[0].n) === 0, [envSec.status, cod(envSec)])
    const ordSec2 = await api(mesero, 'POST', '/api/ordenes', { mesa_id: mesa[9] })
    check('el endpoint antiguo POST /api/ordenes también la rechaza (409 MESA_FUSIONADA)', ordSec2.status === 409 && cod(ordSec2) === 'MESA_FUSIONADA', [ordSec2.status, cod(ordSec2)])

    // comanda en la principal
    const env8 = await enviar(mesero, { mesa_id: mesa[8], items: [it(f.pP, 1)] })
    const O8 = env8.json?.orden?.id
    check('la comanda se abre en la mesa principal (la 8) con normalidad', env8.status === 200 && !!O8, [env8.status, cod(env8)])
    const s1 = await separar(admin, 8)
    const s2 = await separar(mesero, 9)
    check('separar con la comanda activa → 409 FUSION_CON_COMANDA por la principal y por la secundaria; la fusión sigue igual', s1.status === 409 && cod(s1) === 'FUSION_CON_COMANDA' && s2.status === 409 && cod(s2) === 'FUSION_CON_COMANDA' && (await fila(9)).fusionada_con === mesa[8], [s1.status, cod(s1), s2.status, cod(s2)])
    const pg = await cobrar(O8)
    const audS0 = await auditorias('separar_mesas')
    const s3 = await separar(cajero, 9)
    const f8b = await fila(8)
    const f9b = await fila(9)
    check('cobrada la comanda, el cajero separa por la secundaria: 200, ambas libres y sin fusión', pg.status === 201 && s3.status === 200 && f8b.estado === 'disponible' && f9b.estado === 'disponible' && f8b.fusionada_con === null && f9b.fusionada_con === null, [pg.status, s3.status, f8b, f9b])
    const audS = await db`SELECT detalles FROM soda_master.auditoria_admin WHERE accion = 'separar_mesas' ORDER BY created_at DESC LIMIT 1`
    check('auditoría separar_mesas (una entrada nueva, con los números de mesa)', (await auditorias('separar_mesas')) === audS0 + 1 && JSON.stringify(audS[0]?.detalles) === JSON.stringify({ mesas: [8, 9], principal: 8 }), audS[0])
    const m8 = await enApi(8)
    check('GET /api/mesas: la 8 vuelve libre, sin fusión y con la última orden pagada', m8?.estado === 'libre' && m8.fusion_principal === false && m8.fusionada_con === null && m8.ultima_orden_estado === 'pagado', m8)

    // principal pedida y tres mesas
    const f3 = await fusionar(cajero, [5, 6, 7], { principal_id: mesa[7] })
    check('el cajero fusiona 3 mesas y pide la 7 como principal: la 5 y la 6 apuntan a la 7', f3.status === 200 && (await fila(7)).fusionada_con === null && (await fila(5)).fusionada_con === mesa[7] && (await fila(6)).fusionada_con === mesa[7], f3.status)
    const sepMid = await separar(admin, 6)
    check('separar por una mesa del medio separa TODA la fusión (las tres quedan libres)', sepMid.status === 200 && sepMid.json?.length === 3 && (await sinFusion([5, 6, 7])) && (await fila(5)).estado === 'disponible' && (await fila(7)).estado === 'disponible', [sepMid.status, sepMid.json?.length])

    // ───────────────────────── 4. Fusión con comandas ─────────────────────────
    console.log('\n[mesas-fusion] fusión con comandas: no se decide sola')
    const e5 = await enviar(mesero, { mesa_id: mesa[5], items: [it(f.pP, 1)] })
    const e6 = await enviar(mesero, { mesa_id: mesa[6], items: [it(f.pP, 1)] })
    const dos = await fusionar(mesero, [5, 6])
    check('dos mesas con comandas distintas → 409 FUSION_COMANDAS_DISTINTAS y no cambia nada (ni fusión ni estado)', e5.status === 200 && e6.status === 200 && dos.status === 409 && cod(dos) === 'FUSION_COMANDAS_DISTINTAS' && (await sinFusion([5, 6])), [dos.status, cod(dos)])
    const dos3 = await fusionar(mesero, [5, 6, 7])
    check('con una tercera mesa libre también → 409, y la 7 no queda ocupada', dos3.status === 409 && cod(dos3) === 'FUSION_COMANDAS_DISTINTAS' && (await fila(7)).estado === 'disponible', [dos3.status, cod(dos3)])
    const ordenMal = await fusionar(mesero, [6, 7], { principal_id: mesa[7] })
    check('pedir de principal una mesa SIN la comanda → 409 FUSION_PRINCIPAL_INVALIDA', ordenMal.status === 409 && cod(ordenMal) === 'FUSION_PRINCIPAL_INVALIDA' && (await sinFusion([6, 7])), [ordenMal.status, cod(ordenMal)])
    const ordVacia = await api(mesero, 'POST', '/api/ordenes', { mesa_id: mesa[10], estado: 'pendiente' })
    const conVacia = await fusionar(mesero, [10, 6])
    check('una orden recién abierta y vacía también cuenta como comanda: fusionarla con otra mesa con comanda → 409', ordVacia.status === 200 && conVacia.status === 409 && cod(conVacia) === 'FUSION_COMANDAS_DISTINTAS', [ordVacia.status, conVacia.status, cod(conVacia)])
    if (ordVacia.json?.id) await api(admin, 'DELETE', '/api/ordenes', { id: ordVacia.json.id })
    const ok = await fusionar(mesero, [7, 6])
    check('una comanda y una mesa libre: la que tiene la comanda (la 6) es la principal y la comanda no se mueve', ok.status === 200 && (await fila(7)).fusionada_con === mesa[6] && (await L.activasMesa(ctx, 6)).length === 1, [ok.status])
    await reiniciar()
    check('limpieza: sin comandas activas, sin fusiones y todas libres', (await sinFusion([5, 6, 7, 8, 9, 10])) && (await invariantes()))

    // ───────────────────────── 5. Mesas creadas (borrado) ─────────────────────────
    console.log('\n[mesas-fusion] borrar una mesa fusionada')
    const mA = await api(admin, 'POST', '/api/mesas', { nombre: `${marca} fusion A`, capacidad: 2 })
    const mB = await api(admin, 'POST', '/api/mesas', { nombre: `${marca} fusion B`, capacidad: 2 })
    for (const m of [mA, mB]) if (m.status === 201 && m.json?.id) (ctx.mesasPrueba = ctx.mesasPrueba || []).push(m.json.id)
    const fAB = await fusionar(admin, [mA.json.id, mB.json.id])
    const dA = await api(admin, 'DELETE', '/api/mesas/' + mA.json.id)
    const dB = await api(admin, 'DELETE', '/api/mesas/' + mB.json.id)
    check('borrar la mesa principal o la secundaria de una fusión → 409 MESA_FUSIONADA y las dos siguen existiendo', fAB.status === 200 && dA.status === 409 && cod(dA) === 'MESA_FUSIONADA' && dB.status === 409 && cod(dB) === 'MESA_FUSIONADA' && (await fila(mA.json.id)) && (await fila(mB.json.id)), [fAB.status, dA.status, cod(dA), dB.status])
    await separar(admin, mA.json.id)
    const dA2 = await api(admin, 'DELETE', '/api/mesas/' + mA.json.id)
    check('separadas, la mesa se borra con normalidad (200)', dA2.status === 200, dA2.status)
    ctx.mesasPrueba = (ctx.mesasPrueba || []).filter((id) => id !== mA.json.id)

    // ───────────────────────── 6. Carreras (3 rondas) ─────────────────────────
    console.log('\n[mesas-fusion] carreras (3 rondas)')
    for (let ronda = 1; ronda <= 3; ronda++) {
      await reiniciar()
      // a) dos fusiones que comparten la mesa 9: gana una sola
      const [x, y] = await Promise.all([fusionar(mesero, [8, 9]), fusionar(cajero, [9, 10])])
      const ganadoras = [x, y].filter((r) => r.status === 200).length
      const perdedora = [x, y].find((r) => r.status !== 200)
      check(`ronda ${ronda} a: dos fusiones que comparten una mesa → una gana (200) y la otra recibe 409 MESA_YA_FUSIONADA; nunca 500`, ganadoras === 1 && perdedora?.status === 409 && cod(perdedora) === 'MESA_YA_FUSIONADA' && (await invariantes()), [x.status, cod(x), y.status, cod(y)])
      await reiniciar()
      // b) las mismas tres mesas en orden contrario: sin interbloqueo
      const [p, q] = await Promise.all([fusionar(mesero, [8, 9, 10]), fusionar(admin, [10, 9, 8])])
      check(`ronda ${ronda} b: la misma fusión pedida en órdenes contrarios → una gana y la otra 409, sin interbloqueo ni 500`, [p, q].filter((r) => r.status === 200).length === 1 && [p, q].filter((r) => r.status === 409).length === 1, [p.status, q.status])
      await reiniciar()
      // c) fusión contra el envío de una comanda a la mesa secundaria
      const [fz, ev] = await Promise.all([fusionar(cajero, [8, 9]), enviar(mesero, { mesa_id: mesa[9], items: [it(f.pP, 1)] })])
      const sec = await fila(9)
      const consistente = (fz.status === 200 && ev.status === 409 && cod(ev) === 'MESA_FUSIONADA' && sec.fusionada_con === mesa[8]) ||
        (fz.status === 200 && ev.status === 200 && sec.fusionada_con === null && (await fila(8)).fusionada_con === mesa[9])
      check(`ronda ${ronda} c: fusionar contra enviar una comanda a la mesa 9: o la fusión gana (envío 409) o gana el envío (la 9 queda como principal con su comanda); nunca una comanda en una secundaria`, consistente && (await invariantes()), [fz.status, cod(fz), ev.status, cod(ev), sec])
      await reiniciar()
      // d) separar contra el envío de la primera comanda a la principal
      await fusionar(mesero, [8, 9])
      const [sp, ev2] = await Promise.all([separar(admin, 9), enviar(mesero, { mesa_id: mesa[8], items: [it(f.pP, 1)] })])
      const s8 = await fila(8)
      const coherente = (sp.status === 200 && ev2.status === 200 && s8.fusionada_con === null && s8.estado === 'ocupada') ||
        (sp.status === 409 && cod(sp) === 'FUSION_CON_COMANDA' && ev2.status === 200 && (await fila(9)).fusionada_con === mesa[8])
      check(`ronda ${ronda} d: separar contra el primer envío a la principal: o se separa y la comanda queda en una mesa suelta ocupada, o el envío gana y separar recibe 409 FUSION_CON_COMANDA; nunca una mesa libre con comanda`, coherente && (await invariantes()), [sp.status, cod(sp), ev2.status, s8])
      await reiniciar()
      // e) dos separaciones a la vez
      await fusionar(mesero, [8, 9])
      const [s4, s5] = await Promise.all([separar(mesero, 8), separar(cajero, 9)])
      const buenas = [s4, s5].filter((r) => r.status === 200).length
      const otra = [s4, s5].find((r) => r.status !== 200)
      check(`ronda ${ronda} e: dos separaciones a la vez → una separa (200) y la otra recibe 409 (MESA_SIN_FUSION o FUSION_CAMBIO); nunca 500`, buenas === 1 && otra?.status === 409 && ['MESA_SIN_FUSION', 'FUSION_CAMBIO'].includes(cod(otra)) && (await sinFusion([8, 9])), [s4.status, cod(s4), s5.status, cod(s5)])
      await reiniciar()
    }

    // ───────────────────────── 7. Estáticas ─────────────────────────
    console.log('\n[mesas-fusion] comprobaciones estáticas')
    const base = leer('scripts', 'sql', 'esquema-base.sql')
    check('esquema-base.sql trae fusionada_con, su FK y su CHECK', /fusionada_con UUID/.test(base) && /mesas_fusionada_con_fkey/.test(base) && /mesas_fusion_no_propia_check/.test(base))
    const permisos = leer('lib', 'permisos-api.ts')
    // Sesión 29: el permiso es `mesas.fusionar` (configurable por usuario; opción C por defecto: mesero y cajero).
    check('la tabla de acceso pide `mesas.fusionar` en mesas/fusion y mesas/fusion/separar, y por defecto lo tienen mesero y cajero', /r\('mesas\/fusion'\), metodos: \['POST'\], acceso: FUSION/.test(permisos) && /r\('mesas\/fusion\/separar'\), metodos: \['POST'\], acceso: FUSION/.test(permisos) && /const FUSION = p\('mesas\.fusionar'\)/.test(permisos) && /mesero: \[[^\]]*'mesas\.fusionar'/.test(permisos) && /cajero: \[[\s\S]*?'mesas\.fusionar'[\s\S]*?\]/.test(permisos))
    const pagina = leer('components', 'mesas-page.tsx')
    check('Mesas: botón «Fusionar mesas», diálogo con casillas con label, leyendas y botón «Separar» con aria-label', /Fusionar mesas/.test(pagina) && /htmlFor=\{`fusion-\$\{m\.id\}`\}/.test(pagina) && /Separar la fusión de/.test(pagina) && /Ocupada sin comanda/.test(pagina) && /ultima_orden_estado/.test(pagina))
    const rutas = leer('app', 'api', 'mesas', 'fusion', 'route.ts') + leer('app', 'api', 'mesas', 'fusion', 'separar', 'route.ts')
    check('las rutas leen el cuerpo con zod .strict() y toman al usuario de la sesión (nunca del cuerpo)', /MesaFusionSchema/.test(rutas) && /MesaSepararSchema/.test(rutas) && /s\.usuario\.id/.test(rutas) && !/usuario_id/.test(rutas))
  } finally {
    await reiniciar()
    await sleep(100)
  }
  check('al terminar: sin fusiones, mesas libres, sin comandas activas ni ítems huérfanos', (await sinFusion([5, 6, 7, 8, 9, 10])) && (await L.huerfanos(ctx)) === 0 && (await invariantes()))
}
