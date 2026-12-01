import { db } from '@/lib/db'
import { requireAcceso } from '@/lib/sesion'
import { MesaFusionSchema } from '@/lib/catalogo-http'
import { leerBody } from '@/lib/validacion-http'
import { respuestaDeError } from '@/lib/ordenes-http'

/**
 * Sesión 32 (W5): fusiona 2 a 10 mesas en un mesón. Acceso del salón (mesero, cajero y admin; decisión de la sesión 32
 * mientras Pedro no entregue I5). Quién actúa sale de la sesión; el servidor decide la mesa principal si no viene.
 */
export async function POST(request: Request) {
  try {
    const s = await requireAcceso(request)
    if (!s.ok) return s.respuesta
    const parsed = await leerBody(request, MesaFusionSchema, 'Datos de la fusión')
    if (!parsed.ok) return parsed.respuesta
    const mesas = await db.fusionarMesas({
      mesa_ids: parsed.datos.mesa_ids,
      principal_id: parsed.datos.principal_id ?? null,
      usuario: { id: s.usuario.id, nombre: s.usuario.nombre, rol: s.usuario.rol },
    })
    return Response.json(mesas)
  } catch (error) {
    const resp = respuestaDeError(error)
    if (resp) return resp
    console.error('Fusionar mesas error:', error)
    return Response.json({ error: 'Error en servidor' }, { status: 500 })
  }
}
