import { db } from '@/lib/db'
import { requireAcceso } from '@/lib/sesion'
import { MesaSepararSchema } from '@/lib/catalogo-http'
import { leerBody } from '@/lib/validacion-http'
import { respuestaDeError } from '@/lib/ordenes-http'

/**
 * Sesión 32 (W5): separa la fusión a la que pertenece la mesa indicada. 409 si la fusión tiene una comanda activa
 * (misma regla que F56). Quién actúa sale de la sesión.
 */
export async function POST(request: Request) {
  try {
    const s = await requireAcceso(request)
    if (!s.ok) return s.respuesta
    const parsed = await leerBody(request, MesaSepararSchema, 'Datos de la fusión')
    if (!parsed.ok) return parsed.respuesta
    const mesas = await db.separarMesas({
      mesa_id: parsed.datos.mesa_id,
      usuario: { id: s.usuario.id, nombre: s.usuario.nombre, rol: s.usuario.rol },
    })
    return Response.json(mesas)
  } catch (error) {
    const resp = respuestaDeError(error)
    if (resp) return resp
    console.error('Separar mesas error:', error)
    return Response.json({ error: 'Error en servidor' }, { status: 500 })
  }
}
