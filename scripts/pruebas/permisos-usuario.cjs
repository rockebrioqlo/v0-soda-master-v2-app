/**
 * Permisos por usuario (sesión 29). Lo llama el módulo `permisos` (`--modulo=permisos`, unos 2 minutos más).
 *
 *  1. Unitarias y estáticas (sin servidor): el catálogo de `lib/permisos-api.ts` (permisos "según rol" iguales a
 *     los de antes, admin con todos, temporales y el alias `apertura_mesa`), la columna en `esquema-base.sql` y
 *     la lectura de los permisos en la MISMA consulta que valida la sesión.
 *  2. `PUT /api/usuarios/[id]/permisos`: 401, 403, 400 (permiso desconocido, campo de más, tipo, uuid) y 404;
 *     409 PERMISOS_ADMIN_FIJOS al editar a un admin (también a uno mismo: el admin no se quita Usuarios) y
 *     409 AUTO_MODIFICACION al quitarse uno mismo el rol admin (el local no queda sin admin).
 *  3. Un menú quitado responde 403 en su API y uno agregado rige en la petición siguiente, sin volver a
 *     ingresar; restablecer según rol; permisos temporales (vigente, revocado y vencido) y el alias antiguo;
 *     `mesas.fusionar`, `mesas.administrar`, `cobrar`, `comandas.abrir_mesa` e Inventario sin abrir lo que sigue
 *     solo admin; auditoría con solo el nombre del campo; el login devuelve los permisos efectivos.
 *  4. Carreras de 3 rondas: cambiar permisos mientras el usuario usa la ruta, dos cambios a la vez y un cambio
 *     de permisos contra pasarlo a admin (nunca queda un admin con ticks guardados).
 *
 * Solo usa usuarios temporales de `crearUsuarioPrueba` (se borran en `limpiar`). No crea órdenes ni mueve dinero:
 * los casos positivos de cobrar y abrir mesa se comprueban con un cuerpo que el servidor rechaza DESPUÉS del
 * control de permiso (400 o 404 en vez de 403).
 */
const fs = require('fs')
const path = require('path')
const L = require('./lib.cjs')
const { check, api, sleep, UUID_FALSO } = L

const RAIZ = path.resolve(__dirname, '..', '..')
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8')

async function cargarCatalogo() {
  const w = process.emitWarning
  process.emitWarning = () => {}
  try {
    return await import('file:///' + path.join(RAIZ, 'lib', 'permisos-api.ts').split(path.sep).join('/'))
  } finally {
    process.emitWarning = w
  }
}

exports.correr = async function (ctx) {
  const { admin, db, mesa } = ctx
  const cod = (r) => r.json && r.json.codigo
  const P = await cargarCatalogo()

  // ───────────────────────── 1. Unitarias y estáticas ─────────────────────────
  console.log('\n[permisos-usuario] catálogo (unitario) y estáticas')
  const igual = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
  check('según rol: mesero = Mesas, POS, Mermas, fusionar, abrir comanda y anular', igual(P.permisosSegunRol('mesero'), ['menu.mesas', 'menu.pos', 'menu.mermas', 'mesas.fusionar', 'comandas.abrir_mesa', 'comandas.anular']))
  check('según rol: cajero = Inicio, Mesas, POS, Pagos, Caja, Reportes, fusionar, anular, cobrar y operar caja (sin abrir comanda)', igual(P.permisosSegunRol('cajero'), ['menu.dashboard', 'menu.mesas', 'menu.pos', 'menu.pagos', 'menu.caja', 'menu.reportes', 'mesas.fusionar', 'comandas.anular', 'cobrar', 'caja.operar']))
  check('según rol: cocina y bar = KDS y Mermas; admin (y "administrador") = todos', igual(P.permisosSegunRol('cocina'), ['menu.kds', 'menu.mermas']) && igual(P.permisosSegunRol('bar'), ['menu.kds', 'menu.mermas']) && P.permisosSegunRol('admin').length === P.PERMISOS.length && P.permisosSegunRol('administrador').length === P.PERMISOS.length)
  check('roles adicionales suman a "según rol" (mesero + cajero tiene cobrar)', P.permisosSegunRol('mesero', ['cajero']).includes('cobrar'))
  check('ticks guardados reemplazan a los del rol; un id desconocido se descarta; null = según rol', igual(P.permisosPermanentes({ rol: 'cajero', permisos: ['menu.kds', 'inventado'] }), ['menu.kds']) && igual(P.permisosPermanentes({ rol: 'cocina', permisos: null }), ['menu.kds', 'menu.mermas']))
  check('un admin con ticks guardados sigue con todos (no se editan)', P.permisosPermanentes({ rol: 'admin', permisos: [] }).length === P.PERMISOS.length && P.permisosPermanentes({ rol: 'mesero', roles_adicionales: ['admin'], permisos: [] }).length === P.PERMISOS.length)
  check('temporales vigentes suman encima de los ticks y `apertura_mesa` equivale a `comandas.abrir_mesa`', igual(P.permisosEfectivos({ rol: 'cajero', permisos: ['menu.pos'], temporales: ['menu.caja', 'apertura_mesa', 'inventado'] }), ['menu.pos', 'menu.caja', 'comandas.abrir_mesa']))
  check('Usuarios, Configuración y Finanzas no son un tick', !P.PERMISOS.some((p) => /usuarios|configuracion|finanzas/.test(p)) && P.PAGINAS_SOLO_ADMIN.join() === 'finanzas,usuarios,configuracion')
  check('tabla: el PUT de permisos es solo del rol admin y el resto de lo no listado también', P.accesoParaRuta(`/api/usuarios/${UUID_FALSO}/permisos`, 'PUT') === 'admin' && P.accesoParaRuta('/api/proveedores', 'GET') === 'admin' && P.accesoParaRuta('/api/gastos', 'POST') === 'admin')
  check('cocina con los permisos de su rol mantiene "sin cierre"; con POS pasa al límite general', P.soloPantallaCocina(P.permisosSegunRol('cocina')) && !P.soloPantallaCocina(['menu.kds', 'menu.pos']))
  check('esquema-base.sql trae usuarios.permisos TEXT[] (nulo = según rol)', /roles_adicionales TEXT\[\] NOT NULL DEFAULT '\{\}'::text\[\],\n  permisos TEXT\[\],/.test(leer('scripts', 'sql', 'esquema-base.sql')))
  const dbts = leer('lib', 'db.ts')
  const consultaSesion = (dbts.match(/async getSesionPorToken[\s\S]*?LIMIT 1/) || [''])[0]
  check('los permisos (ticks y temporales vigentes) se leen en la MISMA consulta que valida la sesión', /u\.permisos/.test(consultaSesion) && /FROM soda_master\.permisos_especiales pe/.test(consultaSesion) && /pe\.valido_hasta > now\(\)/.test(consultaSesion))
  check('proxy y requireAcceso deciden con accesoPermitido (permisos, no roles)', /accesoPermitido\(acceso, usuario\)/.test(leer('proxy.ts')) && /accesoPermitido\(acceso, s\.usuario\)/.test(leer('lib', 'sesion.ts')))

  // ───────────────────────── 2. Validación y guardas ─────────────────────────
  console.log('\n[permisos-usuario] PUT /api/usuarios/[id]/permisos: 401, 403, 400, 404 y 409')
  const M = await L.crearUsuarioPrueba(ctx, 'mesero')
  const C = await L.crearUsuarioPrueba(ctx, 'cajero')
  const m = M.sesion
  const c = C.sesion
  const put = (ses, id, permisos) => api(ses, 'PUT', `/api/usuarios/${id}/permisos`, permisos === undefined ? {} : { permisos })
  const filaM = async () => (await db`SELECT rol, permisos FROM soda_master.usuarios WHERE id = ${M.usuario.id}::uuid`)[0]

  check('sin sesión → 401', (await put(null, M.usuario.id, [])).status === 401)
  check('mesero y cajero → 403 (solo el rol admin edita permisos)', (await put(m, C.usuario.id, ['cobrar'])).status === 403 && (await put(c, M.usuario.id, ['cobrar'])).status === 403)
  const malos = [
    await put(admin, M.usuario.id, ['menu.usuarios']),
    await put(admin, M.usuario.id, ['inventado']),
    await put(admin, M.usuario.id, 'menu.pos'),
    await put(admin, M.usuario.id, undefined),
    await api(admin, 'PUT', `/api/usuarios/${M.usuario.id}/permisos`, { permisos: [], rol: 'admin' }),
    await put(admin, 'hola', []),
  ]
  check('400 DATOS_INVALIDOS: permiso que no es un tick (Usuarios), id desconocido, tipo, sin permisos, campo de más, uuid inválido', malos.every((r) => r.status === 400 && cod(r) === 'DATOS_INVALIDOS'), malos.map((r) => r.status))
  check('usuario inexistente → 404 USUARIO_NO_ENCONTRADO', cod(await put(admin, UUID_FALSO, [])) === 'USUARIO_NO_ENCONTRADO')
  const propio = await put(admin, admin.id, [])
  check('el admin no puede quitarse permisos a sí mismo (ni Usuarios): 409 PERMISOS_ADMIN_FIJOS', propio.status === 409 && cod(propio) === 'PERMISOS_ADMIN_FIJOS', propio)
  const sinAdmin = await api(admin, 'PATCH', `/api/usuarios/${admin.id}`, { rol: 'mesero' })
  check('ni quitarse el rol admin (409 AUTO_MODIFICACION): el local no queda sin admin', sinAdmin.status === 409 && cod(sinAdmin) === 'AUTO_MODIFICACION', sinAdmin.status)
  check('nada de lo rechazado cambió la base (M sigue "según rol")', (await filaM()).permisos === null)

  // ───────────────────────── 3. Rige sin volver a ingresar ─────────────────────────
  console.log('\n[permisos-usuario] menús y acciones: quitar, agregar, restablecer y temporales, sin volver a ingresar')
  check('antes: el mesero ve Mermas (200) y no Reportes (403)', (await api(m, 'GET', '/api/mermas')).status === 200 && (await api(m, 'GET', '/api/reportes/ventas')).status === 403)
  let r = await put(admin, M.usuario.id, ['menu.mesas', 'menu.pos', 'menu.reportes', 'menu.reportes'])
  check('PUT guarda los ticks (sin repetidos, en el orden del catálogo)', r.status === 200 && JSON.stringify(r.json.permisos) === '["menu.mesas","menu.pos","menu.reportes"]', r.json)
  check('menú quitado: Mermas → 403 en la MISMA sesión', (await api(m, 'GET', '/api/mermas')).status === 403)
  check('menú agregado: Reportes → 200 sin volver a ingresar', (await api(m, 'GET', '/api/reportes/ventas')).status === 200)
  const ses = await api(m, 'GET', '/api/auth/sesion')
  check('/api/auth/sesion devuelve los permisos efectivos nuevos (la app los toma en su sondeo de cada minuto)', ses.status === 200 && JSON.stringify(ses.json.permisos_efectivos) === '["menu.mesas","menu.pos","menu.reportes"]' && JSON.stringify(ses.json.permisos) === '["menu.mesas","menu.pos","menu.reportes"]' && !('temporales' in ses.json), ses.json && ses.json.permisos_efectivos)
  check('sin `comandas.anular` el mesero ya no anula (DELETE ítem → 403) y sin `mesas.fusionar` no fusiona ni marca ocupada (403)', (await api(m, 'DELETE', '/api/items-orden', { id: UUID_FALSO })).status === 403 && (await api(m, 'POST', '/api/mesas/fusion', { mesa_ids: [mesa[5], mesa[6]] })).status === 403 && cod(await api(m, 'PATCH', '/api/mesas', { id: mesa[3], estado: 'ocupada' })) === 'ROL_SIN_PERMISO')
  const aud = await db`SELECT detalles FROM soda_master.auditoria_admin WHERE entidad = 'usuario' AND entidad_id = ${M.usuario.id}::uuid AND accion = 'modificar' AND usuario_id = ${admin.id}::uuid`
  check('auditoría: una entrada "modificar" con solo el nombre del campo (permisos), sin valores', aud.length === 1 && JSON.stringify(aud[0].detalles) === '{"campos":["permisos"]}', aud.map((a) => a.detalles))
  r = await put(admin, M.usuario.id, ['menu.mesas', 'menu.pos', 'menu.reportes'])
  const aud2 = await db`SELECT count(*)::int AS n FROM soda_master.auditoria_admin WHERE entidad = 'usuario' AND entidad_id = ${M.usuario.id}::uuid AND accion = 'modificar'`
  check('guardar lo mismo responde 200 y no suma otra entrada de auditoría', r.status === 200 && aud2[0].n === 1, aud2[0].n)

  r = await put(admin, M.usuario.id, null)
  check('restablecer según rol (null): Mermas vuelve (200), Reportes se va (403) y la base queda en NULL', r.status === 200 && r.json.permisos === null && (await api(m, 'GET', '/api/mermas')).status === 200 && (await api(m, 'GET', '/api/reportes/ventas')).status === 403 && (await filaM()).permisos === null)

  // Inventario es un tick, pero proveedores, compras y márgenes siguen solo admin.
  await put(admin, M.usuario.id, ['menu.mesas', 'menu.pos', 'menu.inventario'])
  check('con Inventario: insumos (200); proveedores, compras y márgenes siguen 403; Usuarios también', (await api(m, 'GET', '/api/ingredientes')).status === 200 && (await api(m, 'GET', '/api/proveedores')).status === 403 && (await api(m, 'GET', '/api/compras')).status === 403 && (await api(m, 'GET', '/api/margenes')).status === 403 && (await api(m, 'POST', '/api/usuarios', {})).status === 403)
  // Con todos los ticks un no admin sigue sin Usuarios ni Configuración.
  await put(admin, M.usuario.id, [...P.PERMISOS])
  check('con TODOS los ticks un mesero sigue sin Usuarios, Configuración ni datos personales (403)', (await api(m, 'POST', '/api/usuarios', {})).status === 403 && (await api(m, 'PATCH', '/api/configuracion', {})).status === 403 && (await api(m, 'GET', '/api/empleados')).status === 403 && (await put(m, C.usuario.id, null)).status === 403)
  // cobrar y mesas.administrar: el 403 se convierte en un 400 de validación (no se cobra ni se cambia nada).
  check('con `cobrar` el mesero pasa el control de POST /api/pagos (400 por el cuerpo vacío, no 403)', (await api(m, 'POST', '/api/pagos', {})).status === 400)
  const capacidad = (await db`SELECT capacidad FROM soda_master.mesas WHERE id = ${mesa[3]}::uuid`)[0].capacidad
  const cap = await api(m, 'PATCH', '/api/mesas', { id: mesa[3], capacidad })
  check('con `mesas.administrar` el mesero puede cambiar la capacidad (se manda la misma: 200)', cap.status === 200, cap.status)
  await put(admin, M.usuario.id, null)
  check('según rol de nuevo: cobrar → 403 y capacidad → 403 ROL_SIN_PERMISO', (await api(m, 'POST', '/api/pagos', {})).status === 403 && cod(await api(m, 'PATCH', '/api/mesas', { id: mesa[3], capacidad })) === 'ROL_SIN_PERMISO')

  // Abrir comanda: el cajero no la tiene por su rol. El cuerpo usa un producto inexistente: con el permiso el
  // servidor pasa el control y responde por el producto (sin crear nada); sin él responde 403 antes.
  const abrir = () => api(c, 'POST', '/api/ordenes/enviar', { mesa_id: mesa[3], items: [{ producto_id: UUID_FALSO, cantidad: 1 }] })
  const a0 = await abrir()
  check('cajero sin `comandas.abrir_mesa` → 403 PERMISO_APERTURA_MESA', a0.status === 403 && cod(a0) === 'PERMISO_APERTURA_MESA', [a0.status, cod(a0)])
  const futuro = (seg) => new Date(Date.now() + seg * 1000).toISOString()
  const t1 = await api(admin, 'POST', '/api/permisos-especiales', { usuario_id: C.usuario.id, tipo: 'apertura_mesa', valido_hasta: futuro(3600), motivo: `${ctx.marca}` })
  const a1 = await abrir()
  check('temporal con el tipo antiguo `apertura_mesa`: rige al instante (pasa el control; responde por el producto, no 403)', t1.status === 201 && a1.status !== 403 && a1.status < 500, [t1.status, a1.status, cod(a1)])
  await api(admin, 'PATCH', '/api/permisos-especiales', { id: t1.json.id })
  check('revocado: vuelve el 403', (await abrir()).status === 403)
  const sinOrdenes = await db`SELECT count(*)::int AS n FROM soda_master.ordenes WHERE usuario_id = ${C.usuario.id}::uuid`
  check('ninguna de esas pruebas creó una orden', sinOrdenes[0].n === 0)

  const t2 = await api(admin, 'POST', '/api/permisos-especiales', { usuario_id: M.usuario.id, tipo: 'menu.caja', valido_hasta: futuro(3600) })
  check('temporal de un menú (Caja) para el mesero: historial de caja 200 sin volver a ingresar', t2.status === 201 && (await api(m, 'GET', '/api/caja/historial')).status === 200)
  check('el temporal aparece en sus permisos efectivos', ((await api(m, 'GET', '/api/auth/sesion')).json.permisos_efectivos || []).includes('menu.caja'))
  check('otorgar un tipo que no está en el catálogo → 400', (await api(admin, 'POST', '/api/permisos-especiales', { usuario_id: M.usuario.id, tipo: 'menu.usuarios', valido_hasta: futuro(60) })).status === 400)
  await api(admin, 'PATCH', '/api/permisos-especiales', { id: t2.json.id })
  check('revocado: historial de caja → 403', (await api(m, 'GET', '/api/caja/historial')).status === 403)
  const t3 = await api(admin, 'POST', '/api/permisos-especiales', { usuario_id: M.usuario.id, tipo: 'menu.reportes', valido_hasta: futuro(6) })
  const conT3 = (await api(m, 'GET', '/api/reportes/ventas')).status
  let vencio = false
  for (let i = 0; i < 20 && !vencio; i++) {
    await sleep(1000)
    vencio = (await api(m, 'GET', '/api/reportes/ventas')).status === 403
  }
  check('temporal que vence solo: 200 mientras rige y 403 al pasar su vigencia (sin que nadie lo revoque)', t3.status === 201 && conT3 === 200 && vencio, [t3.status, conT3, vencio])

  const relogin = await L.iniciarSesion(M.usuario)
  const sesM = await api(relogin, 'GET', '/api/auth/sesion')
  check('el login y la sesión devuelven los mismos permisos efectivos', sesM.status === 200 && JSON.stringify(sesM.json.permisos_efectivos) === JSON.stringify(P.permisosSegunRol('mesero')), sesM.json && sesM.json.permisos_efectivos)
  M.sesion = relogin

  // ───────────────────────── 4. Carreras de 3 rondas ─────────────────────────
  console.log('\n[permisos-usuario] carreras de 3 rondas')
  const mm = M.sesion
  const A = ['menu.mesas', 'menu.pos', 'menu.reportes']
  const B = ['menu.mesas', 'menu.pos', 'menu.mermas']
  for (let ronda = 1; ronda <= 3; ronda++) {
    // a) cambiar permisos mientras el usuario usa la ruta
    await put(admin, M.usuario.id, B)
    const uso = []
    const cambio = put(admin, M.usuario.id, A)
    for (let i = 0; i < 6; i++) uso.push(api(mm, 'GET', '/api/reportes/ventas'))
    const [rc, ...ru] = await Promise.all([cambio, ...uso])
    const despues = await api(mm, 'GET', '/api/reportes/ventas')
    check(`ronda ${ronda} a: cambio de permisos con 6 usos a la vez → cada uso 200 o 403 (nunca 401 ni 500) y el siguiente ya ve el cambio (200)`, rc.status === 200 && ru.every((x) => x.status === 200 || x.status === 403) && despues.status === 200, [rc.status, ru.map((x) => x.status), despues.status])

    // b) dos cambios a la vez
    const [p1, p2] = await Promise.all([put(admin, M.usuario.id, A), put(admin, M.usuario.id, B)])
    const final = (await filaM()).permisos
    check(`ronda ${ronda} b: dos cambios a la vez → ambos 200 y queda exactamente uno de los dos`, p1.status === 200 && p2.status === 200 && (JSON.stringify(final) === JSON.stringify(A) || JSON.stringify(final) === JSON.stringify(B)), [p1.status, p2.status, final])

    // c) cambiar permisos contra pasarlo a admin: nunca queda un admin con ticks guardados
    const [pp, pr] = await Promise.all([put(admin, M.usuario.id, A), api(admin, 'PATCH', `/api/usuarios/${M.usuario.id}`, { rol: 'admin' })])
    const f = await filaM()
    check(`ronda ${ronda} c: permisos contra "pasar a admin" → el PATCH 200, el PUT 200 o 409 PERMISOS_ADMIN_FIJOS, y queda admin SIN ticks guardados`, pr.status === 200 && (pp.status === 200 || (pp.status === 409 && cod(pp) === 'PERMISOS_ADMIN_FIJOS')) && f.rol === 'admin' && f.permisos === null, [pp.status, pr.status, f])
    const vuelta = await api(admin, 'PATCH', `/api/usuarios/${M.usuario.id}`, { rol: 'mesero' })
    check(`ronda ${ronda} c: de vuelta a mesero parte "según su rol"`, vuelta.status === 200 && (await filaM()).permisos === null && (await filaM()).rol === 'mesero')
  }
  const adminsConTicks = await db`SELECT count(*)::int AS n FROM soda_master.usuarios WHERE rol IN ('admin', 'administrador') AND permisos IS NOT NULL`
  check('al terminar: ningún admin con ticks guardados', adminsConTicks[0].n === 0)
}
