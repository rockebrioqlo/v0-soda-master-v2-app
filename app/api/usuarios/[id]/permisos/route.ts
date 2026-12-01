import { db } from '@/lib/db'
import { actorDe, requireAcceso } from '@/lib/sesion'
import { IdRutaSchema, leerBody, leerParamsRuta } from '@/lib/validacion-http'
import { UsuarioPermisosSchema } from '@/lib/usuarios-http'
import { normalizarPermisosGuardados } from '@/lib/permisos-api'

/**
 * Sesión 29: los ticks de un usuario. Solo el rol admin (tabla de lib/permisos-api.ts).
 *   PUT { permisos: [...] }  → permisos personalizados (ids del catálogo; uno desconocido es 400)
 *   PUT { permisos: null }   → "restablecer según rol"
 * Un admin (incluido uno mismo) tiene siempre todos: 409 PERMISOS_ADMIN_FIJOS. Así el admin no puede quitarse
 * el acceso a Usuarios, y el último admin lo cuidan los 409 de PATCH /api/usuarios/[id]. Rige en la petición
 * siguiente del usuario, sin volver a ingresar (los permisos se leen en cada petición).
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await requireAcceso(request)
    if (!s.ok) return s.respuesta
    const p = await leerParamsRuta(params, IdRutaSchema)
    if (!p.ok) return p.respuesta
    const parsed = await leerBody(request, UsuarioPermisosSchema, 'Permisos del usuario')
    if (!parsed.ok) return parsed.respuesta
    const permisos = parsed.datos.permisos === null ? null : normalizarPermisosGuardados(parsed.datos.permisos)
    const r = await db.actualizarPermisosUsuario(p.datos.id, permisos, actorDe(s.usuario))
    if (!r.ok) return Response.json({ error: r.error, codigo: r.codigo }, { status: r.status })
    return Response.json({ id: p.datos.id, permisos: r.permisos })
  } catch (error) {
    console.error('PUT /api/usuarios/[id]/permisos error:', error)
    return Response.json({ error: 'Error en servidor' }, { status: 500 })
  }
}
