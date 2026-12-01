/**
 * Permisos: catálogo por usuario (sesión 29) y tabla de acceso por ruta de la API (sesión 3).
 *
 * Módulo puro, sin acceso a la base ni imports: lo usan `proxy.ts` (primer control, en cada petición a
 * /api/**), las rutas vía `requireAcceso()`/`requireSesion()`, las pantallas y las pruebas (que lo cargan
 * con el type stripping de Node; por eso el catálogo vive aquí y no en otro archivo).
 *
 * Modelo (decidido con el usuario el 01-12-2026, opción B del punto 7 de la sesión 29):
 *  - El rol `admin` tiene SIEMPRE todos los permisos; sus ticks no se editan. Usuarios, Configuración,
 *    Finanzas (sueldos), datos personales, ARCOP y auditoría siguen siendo solo del rol admin (no son un
 *    tick: quien tuviera "Usuarios" podría darse todo a sí mismo).
 *  - `usuarios.permisos` NULL = "según su rol": salen de `PERMISOS_POR_ROL` (rol principal + roles
 *    adicionales). Un arreglo = permisos personalizados (los ticks), que reemplazan a los del rol.
 *  - Encima de los ticks, los permisos temporales de `permisos_especiales` (con vencimiento) suman
 *    cualquier permiso del catálogo mientras estén vigentes. `apertura_mesa` (el tipo antiguo) equivale a
 *    `comandas.abrir_mesa`.
 *  - Los permisos se leen frescos de la base en cada petición, en la MISMA consulta que valida la sesión
 *    (`db.getSesionPorToken`).
 *
 * Tabla de rutas: gana la primera coincidencia; lo que no está queda SOLO ADMIN (cerrado por defecto).
 * `{ permisos: [...] }` = basta uno de ellos (el admin los tiene todos). La estación del KDS y la matriz
 * de estados de los ítems siguen por rol (`lib/items-reglas.ts`): dicen qué trabajo hace la persona, no a
 * qué entra.
 *
 * Un permiso nuevo se agrega al catálogo (con su etiqueta y sus roles por defecto) y a las reglas que lo
 * exijan.
 */

export const PERMISOS_MENU = [
  'menu.dashboard',
  'menu.mesas',
  'menu.pos',
  'menu.kds',
  'menu.pagos',
  'menu.caja',
  'menu.mermas',
  'menu.reportes',
  'menu.inventario',
] as const

export const PERMISOS_ACCION = [
  'mesas.administrar',
  'mesas.fusionar',
  'comandas.abrir_mesa',
  'comandas.anular',
  'cobrar',
  'caja.operar',
  'perdidas.registrar',
] as const

export const PERMISOS = [...PERMISOS_MENU, ...PERMISOS_ACCION] as const

export type PermisoMenu = (typeof PERMISOS_MENU)[number]
export type PermisoAccion = (typeof PERMISOS_ACCION)[number]
export type Permiso = (typeof PERMISOS)[number]

const SET_PERMISOS = new Set<string>(PERMISOS)

export function esPermiso(valor: unknown): valor is Permiso {
  return typeof valor === 'string' && SET_PERMISOS.has(valor)
}

/** Textos de la pantalla de Usuarios (español de Chile). */
export const ETIQUETAS_PERMISO: Record<Permiso, { nombre: string; detalle: string }> = {
  'menu.dashboard': { nombre: 'Inicio', detalle: 'Resumen de ventas del día' },
  'menu.mesas': { nombre: 'Mesas', detalle: 'Ver las mesas y liberarlas' },
  'menu.pos': { nombre: 'POS', detalle: 'Tomar pedidos y enviarlos a cocina' },
  'menu.kds': { nombre: 'Cocina (KDS)', detalle: 'Pantalla de cocina y bar' },
  'menu.pagos': { nombre: 'Pagos', detalle: 'Pantalla de cobro de comandas' },
  'menu.caja': { nombre: 'Caja', detalle: 'Ver la caja y su historial' },
  'menu.mermas': { nombre: 'Mermas', detalle: 'Ver y registrar mermas' },
  'menu.reportes': { nombre: 'Reportes', detalle: 'Ventas, métodos de pago y descuentos' },
  'menu.inventario': { nombre: 'Inventario', detalle: 'Productos, insumos, recetas y stock' },
  'mesas.administrar': { nombre: 'Crear, editar y borrar mesas', detalle: 'Número, capacidad y nombre' },
  'mesas.fusionar': { nombre: 'Fusionar, separar y marcar mesas', detalle: 'Marcar ocupada a mano' },
  'comandas.abrir_mesa': { nombre: 'Abrir comanda en una mesa libre', detalle: 'Antes, permiso «apertura de mesa»' },
  'comandas.anular': { nombre: 'Anular ítems o comandas', detalle: 'Quitar lo enviado que aún no se prepara' },
  cobrar: { nombre: 'Cobrar', detalle: 'Pagos y «Enviar y Cobrar» del POS' },
  'caja.operar': { nombre: 'Abrir y cerrar caja', detalle: 'También retiros y depósitos' },
  'perdidas.registrar': { nombre: 'Registrar pérdidas', detalle: 'Cliente que se fue sin pagar' },
}

/** Página de la app que abre cada permiso de menú. */
export const PAGINA_DE_MENU: Record<PermisoMenu, string> = {
  'menu.dashboard': 'dashboard',
  'menu.mesas': 'mesas',
  'menu.pos': 'pos',
  'menu.kds': 'kds',
  'menu.pagos': 'pagos',
  'menu.caja': 'caja',
  'menu.mermas': 'mermas',
  'menu.reportes': 'reportes',
  'menu.inventario': 'inventario',
}

/** Páginas que no son un tick: solo el rol admin. */
export const PAGINAS_SOLO_ADMIN = ['finanzas', 'usuarios', 'configuracion'] as const

export type RolPermisos = 'mesero' | 'cajero' | 'cocina' | 'bar'

/**
 * Permisos "según rol": exactamente lo que daba cada rol antes de la sesión 29 (nadie pierde ni gana
 * acceso con la migración). `mesas.fusionar` para mesero y cajero es la opción C provisional de W5
 * (I5 de Pedro sin entregar): si Pedro responde, se cambia aquí y rige para todos los que siguen
 * "según rol".
 */
export const PERMISOS_POR_ROL: Record<RolPermisos, readonly Permiso[]> = {
  mesero: ['menu.mesas', 'menu.pos', 'menu.mermas', 'mesas.fusionar', 'comandas.abrir_mesa', 'comandas.anular'],
  cajero: [
    'menu.dashboard',
    'menu.mesas',
    'menu.pos',
    'menu.pagos',
    'menu.caja',
    'menu.reportes',
    'mesas.fusionar',
    'comandas.anular',
    'cobrar',
    'caja.operar',
  ],
  cocina: ['menu.kds', 'menu.mermas'],
  bar: ['menu.kds', 'menu.mermas'],
}

/** Tipo antiguo de `permisos_especiales` y el permiso del catálogo al que equivale. */
export const ALIAS_TEMPORALES: Record<string, Permiso> = { apertura_mesa: 'comandas.abrir_mesa' }

export function permisoDeTemporal(tipo: unknown): Permiso | null {
  if (typeof tipo !== 'string') return null
  if (esPermiso(tipo)) return tipo
  return ALIAS_TEMPORALES[tipo] ?? null
}

function normalizarRol(rol: unknown): string {
  const r = typeof rol === 'string' ? rol.trim().toLowerCase() : ''
  return r === 'administrador' ? 'admin' : r
}

export function esRolAdmin(rol: unknown, adicionales?: unknown): boolean {
  if (normalizarRol(rol) === 'admin') return true
  return Array.isArray(adicionales) && adicionales.some((a) => normalizarRol(a) === 'admin')
}

/** Permisos "según rol" (rol principal + roles adicionales), en el orden del catálogo. */
export function permisosSegunRol(rol: unknown, adicionales?: unknown): Permiso[] {
  if (esRolAdmin(rol, adicionales)) return [...PERMISOS]
  const set = new Set<Permiso>()
  const roles = [rol, ...(Array.isArray(adicionales) ? adicionales : [])]
  for (const r of roles) {
    const lista = PERMISOS_POR_ROL[normalizarRol(r) as RolPermisos]
    if (lista) for (const p of lista) set.add(p)
  }
  return PERMISOS.filter((p) => set.has(p))
}

/** Lo guardado en `usuarios.permisos`: null (según rol) o la lista válida, sin repetidos, en orden. */
export function normalizarPermisosGuardados(valor: unknown): Permiso[] | null {
  if (!Array.isArray(valor)) return null
  const set = new Set(valor.filter(esPermiso))
  return PERMISOS.filter((p) => set.has(p))
}

/** Permisos permanentes: los ticks si están personalizados, o los del rol. */
export function permisosPermanentes(u: { rol: unknown; roles_adicionales?: unknown; permisos?: unknown }): Permiso[] {
  if (esRolAdmin(u.rol, u.roles_adicionales)) return [...PERMISOS]
  return normalizarPermisosGuardados(u.permisos) ?? permisosSegunRol(u.rol, u.roles_adicionales)
}

/** Lo que rige: permisos permanentes + temporales vigentes (tipos ya filtrados por vigencia). */
export function permisosEfectivos(u: {
  rol: unknown
  roles_adicionales?: unknown
  permisos?: unknown
  temporales?: readonly unknown[]
}): Permiso[] {
  const set = new Set<Permiso>(permisosPermanentes(u))
  for (const t of u.temporales ?? []) {
    const p = permisoDeTemporal(t)
    if (p) set.add(p)
  }
  return PERMISOS.filter((p) => set.has(p))
}

export function tienePermiso(efectivos: readonly string[] | undefined | null, permiso: Permiso): boolean {
  return Array.isArray(efectivos) && efectivos.includes(permiso)
}

export function tieneAlgunPermiso(efectivos: readonly string[] | undefined | null, permisos: readonly Permiso[]): boolean {
  return Array.isArray(efectivos) && permisos.some((p) => efectivos.includes(p))
}

/**
 * ¿Solo ve el KDS? Decide el cierre por inactividad de cocina y bar ("sin cierre" por defecto): sin
 * ningún menú de atención (Inicio, Mesas, POS, Pagos, Caja, Reportes, Inventario) y no es admin.
 */
export function soloPantallaCocina(efectivos: readonly string[]): boolean {
  const atencion: Permiso[] = [
    'menu.dashboard',
    'menu.mesas',
    'menu.pos',
    'menu.pagos',
    'menu.caja',
    'menu.reportes',
    'menu.inventario',
  ]
  return !atencion.some((p) => efectivos.includes(p))
}

export type RolApi = 'admin' | 'mesero' | 'cajero' | 'cocina' | 'bar'

/**
 * 'publico' = sin sesión; 'sesion' = cualquier usuario logueado; 'admin' = solo el rol admin (no es un
 * tick); `{ permisos }` = basta uno de esos permisos (ticks o temporales vigentes; el admin los tiene todos).
 */
export type Acceso = 'publico' | 'sesion' | 'admin' | { readonly permisos: readonly Permiso[] }

type Metodo = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

interface Regla {
  ruta: RegExp
  metodos: readonly Metodo[] | '*'
  acceso: Acceso
}

const ADMIN = 'admin' as const
const p = (...permisos: Permiso[]): Acceso => ({ permisos })

// Pantallas del salón: Mesas, POS y Pagos (antes: admin, mesero y cajero).
const SALON = p('menu.mesas', 'menu.pos', 'menu.pagos')
// El salón más el KDS (antes: los cinco roles).
const SALON_Y_COCINA = p('menu.mesas', 'menu.pos', 'menu.pagos', 'menu.kds')
const POS = p('menu.pos')
const ANULAR = p('comandas.anular')
// Sesión 32 (W5): fusionar, separar y marcar ocupada. Opción C por defecto (mesero y cajero), configurable por
// usuario desde la sesión 29; I5 de Pedro sin entregar (el valor por defecto se cambia en PERMISOS_POR_ROL).
const FUSION = p('mesas.fusionar')
const MESAS_ADMIN = p('mesas.administrar')
const COCINA = p('menu.kds')
const COBRAR = p('cobrar')
const CAJA_OPERAR = p('caja.operar')
const CAJA_VER = p('menu.caja')
// El estado de la caja lo leen la pantalla de Caja y el cobro (aviso «sin caja»).
const CAJA_ESTADO = p('menu.caja', 'cobrar', 'caja.operar')
const PAGOS_VER = p('menu.pagos', 'menu.reportes')
const PERDIDAS_VER = p('menu.pagos', 'menu.caja', 'menu.reportes')
const MERMAS = p('menu.mermas', 'menu.inventario')
const REPORTES = p('menu.reportes')
const REPORTES_E_INICIO = p('menu.reportes', 'menu.dashboard')
const INVENTARIO = p('menu.inventario')

// Un segmento dinámico ([id]) = cualquier cosa sin "/".
const ID = '[^/]+'
const r = (patron: string) => new RegExp(`^/api/${patron}/?$`)

export const REGLAS: readonly Regla[] = [
  // ── Públicas (sin sesión) ─────────────────────────────────────────
  { ruta: r('auth/login'), metodos: ['POST'], acceso: 'publico' },
  { ruta: r('auth/logout'), metodos: ['POST'], acceso: 'publico' },
  { ruta: r('auth/sesion'), metodos: ['GET'], acceso: 'publico' }, // la ruta responde 401 si no hay sesión
  { ruta: r('auth/accesos-rapidos'), metodos: ['GET'], acceso: 'publico' },
  { ruta: r('menu-publico'), metodos: ['GET'], acceso: 'publico' }, // menú QR de clientes
  { ruta: r('hora'), metodos: ['GET'], acceso: 'publico' },
  // Base vacía sin usuarios: el seed sigue cerrado por PERMITIR_SEED (lib/seed-guard.ts).
  { ruta: r('seed'), metodos: ['POST'], acceso: 'publico' },

  // ── Autenticación con sesión ──────────────────────────────────────
  { ruta: r('auth/verificar-pin'), metodos: ['POST'], acceso: 'sesion' },
  { ruta: r('auth/desbloquear'), metodos: ['POST'], acceso: ADMIN },

  // ── Usuarios y permisos (sesión 29): solo el rol admin edita los ticks ──
  { ruta: r(`usuarios/${ID}/permisos`), metodos: ['PUT'], acceso: ADMIN },

  // ── Datos personales (sesión 17, K1) ──────────────────────────────
  // Auditoría de accesos y cambios, empleados y proveedores (lista, detalle y vista básica): solo admin.
  // También caerían en el default; se listan para que la regla sea explícita y la prueba `rutas` la vea.
  { ruta: r('auditoria'), metodos: ['GET'], acceso: ADMIN },
  { ruta: r('(empleados|proveedores)'), metodos: ['GET', 'POST'], acceso: ADMIN },
  { ruta: r(`(empleados|proveedores)/${ID}`), metodos: ['GET', 'PATCH'], acceso: ADMIN },

  // ── Derechos ARCOP (sesión 18, K1): solicitudes, exportar y anonimizar: solo admin ──────────────
  { ruta: r('arco/solicitudes'), metodos: ['GET', 'POST'], acceso: ADMIN },
  { ruta: r(`arco/solicitudes/${ID}`), metodos: ['GET'], acceso: ADMIN },
  { ruta: r(`arco/solicitudes/${ID}/(prorroga|resolver|suprimir)`), metodos: ['POST'], acceso: ADMIN },
  { ruta: r(`arco/solicitudes/${ID}/exportar`), metodos: ['GET'], acceso: ADMIN },

  // ── Lecturas que usa toda la app ──────────────────────────────────
  {
    ruta: r('(productos|productos/especiales|mesas|ordenes|configuracion|permisos-descuento|usuarios|recetas|items-orden|cuentas-persona)'),
    metodos: ['GET'],
    acceso: 'sesion',
  },
  { ruta: r('notificaciones'), metodos: ['GET', 'POST'], acceso: 'sesion' }, // la ruta filtra por el usuario de la sesión
  { ruta: r(`notificaciones/${ID}`), metodos: ['PATCH'], acceso: 'sesion' },
  { ruta: r('sondeo'), metodos: ['GET'], acceso: 'sesion' }, // sondeo agrupado órdenes+mesas+notificaciones (sesión 10); las notificaciones salen del usuario de la sesión
  { ruta: r('permisos-especiales'), metodos: ['GET'], acceso: 'sesion' }, // no admin: solo los propios

  // ── Salón, POS y KDS ──────────────────────────────────────────────
  // Sesión 14.5a (F38): cocina y bar ya no usan PATCH /api/ordenes (el KDS usa items-orden/estado).
  { ruta: r('ordenes'), metodos: ['PATCH'], acceso: SALON },
  { ruta: r(`ordenes/${ID}`), metodos: ['PATCH'], acceso: SALON },
  { ruta: r('items-orden'), metodos: ['PATCH'], acceso: SALON_Y_COCINA },
  { ruta: r('items-orden/estado'), metodos: ['POST'], acceso: SALON_Y_COCINA }, // varios ítems de una orden a un estado, todo o nada (sesión 13); la matriz por rol está en lib/items-reglas.ts
  // Abrir una comanda en una mesa libre exige además `comandas.abrir_mesa` (lo revisa `validarAperturaMesa`).
  { ruta: r('ordenes'), metodos: ['POST'], acceso: POS },
  { ruta: r('ordenes'), metodos: ['DELETE'], acceso: ANULAR },
  { ruta: r('ordenes/enviar'), metodos: ['POST'], acceso: POS }, // orden + ítems en una transacción (sesión 8)
  { ruta: r('items-orden'), metodos: ['POST'], acceso: POS },
  { ruta: r('items-orden'), metodos: ['DELETE'], acceso: ANULAR },
  // Estado de una mesa. Marcarla ocupada a mano exige además `mesas.fusionar`, y nombre, capacidad, área y
  // número exigen `mesas.administrar` (lo revisa la ruta).
  { ruta: r('mesas'), metodos: ['PATCH'], acceso: SALON },
  { ruta: r('mesas'), metodos: ['POST'], acceso: MESAS_ADMIN },
  { ruta: r(`mesas/${ID}`), metodos: ['PATCH', 'DELETE'], acceso: MESAS_ADMIN },
  { ruta: r('mesas/fusion'), metodos: ['POST'], acceso: FUSION },
  { ruta: r('mesas/fusion/separar'), metodos: ['POST'], acceso: FUSION },
  { ruta: r('cuentas-persona'), metodos: ['POST', 'PATCH', 'DELETE'], acceso: SALON },
  { ruta: r('cuentas-persona/asignaciones'), metodos: ['POST'], acceso: SALON },
  { ruta: r('descuentos'), metodos: ['POST'], acceso: SALON },
  { ruta: r('kds/historial'), metodos: ['GET'], acceso: COCINA },

  // ── Cobro y caja ──────────────────────────────────────────────────
  { ruta: r('pagos'), metodos: ['GET'], acceso: PAGOS_VER },
  { ruta: r('pagos'), metodos: ['POST'], acceso: COBRAR },
  { ruta: r('perdidas'), metodos: ['GET'], acceso: PERDIDAS_VER },
  { ruta: r('perdidas'), metodos: ['POST'], acceso: p('perdidas.registrar') }, // registrar un perro muerto (antes solo admin, sesión 7)
  { ruta: r('perdidas/resolver'), metodos: ['POST'], acceso: COBRAR },
  { ruta: r('caja'), metodos: ['GET'], acceso: CAJA_ESTADO },
  { ruta: r('caja'), metodos: ['POST'], acceso: CAJA_OPERAR },
  { ruta: r('caja/(cerrar|movimiento)'), metodos: ['POST'], acceso: CAJA_OPERAR },
  { ruta: r('caja/historial'), metodos: ['GET'], acceso: CAJA_VER },
  { ruta: r(`caja/${ID}`), metodos: ['GET'], acceso: CAJA_VER },

  // ── Mermas ────────────────────────────────────────────────────────
  { ruta: r('mermas'), metodos: ['GET', 'POST'], acceso: MERMAS },

  // ── Reportes y dashboard ──────────────────────────────────────────
  { ruta: r('reportes/(ventas|ventas-semana|top-productos)'), metodos: ['GET'], acceso: REPORTES_E_INICIO },
  { ruta: r('reportes/(ventas-categoria|metodos-pago)'), metodos: ['GET'], acceso: REPORTES },
  { ruta: r('mermas/resumen'), metodos: ['GET'], acceso: REPORTES },
  { ruta: r('descuentos'), metodos: ['GET'], acceso: REPORTES },

  // ── Inventario (sesión 29: un tick; antes solo admin) ─────────────
  // Productos, insumos, recetas y stock. Proveedores, compras y márgenes (costos y datos personales) siguen
  // solo admin, igual que los seeds.
  { ruta: r('productos'), metodos: ['POST'], acceso: INVENTARIO },
  { ruta: r(`productos/${ID}`), metodos: ['PATCH', 'DELETE'], acceso: INVENTARIO },
  { ruta: r(`productos/${ID}/clonar`), metodos: ['POST'], acceso: INVENTARIO },
  { ruta: r('ingredientes'), metodos: ['GET', 'POST'], acceso: INVENTARIO },
  { ruta: r(`ingredientes/${ID}`), metodos: ['PATCH', 'DELETE'], acceso: INVENTARIO },
  { ruta: r(`ingredientes/${ID}/ajuste`), metodos: ['POST'], acceso: INVENTARIO },
  { ruta: r('inventario'), metodos: ['GET', 'PATCH'], acceso: INVENTARIO },
  { ruta: r(`inventario/${ID}`), metodos: ['PATCH'], acceso: INVENTARIO },
  { ruta: r('recetas'), metodos: ['POST'], acceso: INVENTARIO },

  // Todo lo demás (usuarios, configuración, proveedores, compras, empleados, gastos, activos, márgenes,
  // seeds de demo y recetas…) cae en el default: solo admin.
]

export const ACCESO_POR_DEFECTO: Acceso = ADMIN

const ROLES_VALIDOS = new Set<RolApi>(['admin', 'mesero', 'cajero', 'cocina', 'bar'])

export function normalizarRolApi(rol: unknown): RolApi | null {
  if (typeof rol !== 'string') return null
  const r = rol.trim().toLowerCase()
  if (r === 'administrador') return 'admin'
  return ROLES_VALIDOS.has(r as RolApi) ? (r as RolApi) : null
}

export function rolesEfectivos(rol: unknown, adicionales?: unknown): RolApi[] {
  const set = new Set<RolApi>()
  const principal = normalizarRolApi(rol)
  if (principal) set.add(principal)
  if (Array.isArray(adicionales)) {
    for (const a of adicionales) {
      const n = normalizarRolApi(a)
      if (n) set.add(n)
    }
  }
  return [...set]
}

export function tieneAlgunRol(roles: readonly RolApi[], permitidos: readonly RolApi[]): boolean {
  return roles.some((r) => permitidos.includes(r))
}

export function accesoParaRuta(pathname: string, metodo: string): Acceso {
  const m = metodo.toUpperCase()
  for (const regla of REGLAS) {
    if (!regla.ruta.test(pathname)) continue
    if (regla.metodos === '*' || (regla.metodos as readonly string[]).includes(m)) {
      return regla.acceso
    }
  }
  return ACCESO_POR_DEFECTO
}

/** ¿El usuario de la sesión (roles y permisos efectivos) cumple el acceso? Un acceso 'publico' no llega aquí. */
export function accesoPermitido(
  acceso: Acceso,
  usuario: { roles: readonly RolApi[]; permisos_efectivos: readonly string[] },
): boolean {
  if (acceso === 'publico' || acceso === 'sesion') return true
  if (usuario.roles.includes('admin')) return true
  if (acceso === 'admin') return false
  return tieneAlgunPermiso(usuario.permisos_efectivos, acceso.permisos)
}

/** Para la prueba `rutas`: ¿un usuario de ese rol, "según su rol" y sin temporales, pasa el acceso? */
export function permitidoParaRol(acceso: Acceso, rol: RolApi): boolean {
  return accesoPermitido(acceso, { roles: [rol], permisos_efectivos: permisosSegunRol(rol) })
}
