import { z } from 'zod'
import { db, ErrorCobro } from '@/lib/db'
import { ERRORES_COBRO } from '@/lib/cobro'
import { requireAcceso, requireSesion } from '@/lib/sesion'
import { tieneAlgunRol } from '@/lib/permisos-api'
import { fechaOHoy, leerConsulta } from '@/lib/validacion-http'
import { MOTIVOS_SIN_CAJA, ROLES_COBRO_SIN_CAJA } from '@/lib/cobro-sin-caja'
import {
  METODOS_PAGO,
  METODOS_SIN_EFECTIVO,
  MENSAJE_REFERENCIA_PAGO,
  ROLES_METODO_WIBO,
  referenciaPagoValida,
} from '@/lib/metodos-pago'

export async function GET(request: Request) {
  try {
    const s = await requireAcceso(request)
    if (!s.ok) return s.respuesta
    const q = leerConsulta(request, z.object({ fecha: fechaOHoy.optional() }).strict())
    if (!q.ok) return q.respuesta
    const fecha = q.datos.fecha
    const pagos = await db.getPagos(fecha ? { fecha } : undefined)
    return Response.json(pagos)
  } catch (error) {
    console.error('Get pagos error:', error)
    return Response.json({ error: 'Error en servidor' }, { status: 500 })
  }
}

// Cobro seguro (sesión 5). El navegador solo dice QUÉ se cobra y cómo; los
// montos, el descuento, el IVA y el vuelto los calcula el servidor. Los
// campos que antes mandaba el navegador (monto, descuento, vuelto,
// usuario_id…) ya no existen: `.strict()` rechaza cualquier campo extra.
const dinero = z.number().int().min(0).max(100_000_000)

const CobroSchema = z
  .object({
    orden_id: z.string().uuid(),
    metodo: z.enum(METODOS_PAGO),
    // Lo que la pantalla muestra como total (sin propina). Si no coincide con
    // el cálculo del servidor, el cobro se rechaza con 409.
    monto_esperado: dinero,
    // Pago parcial: ítems completos y/o parte de una línea (1 de 2).
    item_orden_ids: z.array(z.string().uuid()).max(200).optional(),
    item_partials: z
      .array(
        z
          .object({ id: z.string().uuid(), cantidad: z.number().int().positive().max(1000) })
          .strict(),
      )
      .max(200)
      .optional(),
    propina: z
      .object({
        tipo: z.enum(['porcentaje', 'monto']),
        valor: z.number().min(0).max(100_000_000),
      })
      .strict()
      .nullish(),
    dividido_en: z.number().int().min(1).max(20).optional(),
    efectivo_recibido: dinero.nullish(),
    referencia: z.string().trim().max(60).nullish(),
    // Sesión 29 (W6b): efectivo con la caja cerrada. El servidor comprueba el rol y que no haya caja abierta.
    sin_caja: z.object({ motivo: z.enum(MOTIVOS_SIN_CAJA) }).strict().nullish(),
  })
  .strict()
  // Sesión 27 (W2): reglas de los métodos nuevos. Wibo no recibe dinero en SodaMaster: exige referencia y no
  // lleva propina; los métodos sin efectivo rechazan `efectivo_recibido`.
  .superRefine((d, ctx) => {
    if (d.sin_caja && d.metodo !== 'efectivo') {
      ctx.addIssue({ code: 'custom', path: ['sin_caja'], message: 'El cobro sin caja solo aplica al efectivo' })
    }
    const nuevo = (METODOS_SIN_EFECTIVO as readonly string[]).includes(d.metodo)
    if (!nuevo) return
    const ref = d.referencia ?? ''
    if (d.metodo === 'wibo' && !ref) {
      ctx.addIssue({ code: 'custom', path: ['referencia'], message: 'Pagado con Wibo exige la referencia o el número de retiro' })
    } else if (ref && !referenciaPagoValida(ref)) {
      ctx.addIssue({ code: 'custom', path: ['referencia'], message: MENSAJE_REFERENCIA_PAGO })
    }
    if (d.efectivo_recibido !== undefined && d.efectivo_recibido !== null) {
      ctx.addIssue({ code: 'custom', path: ['efectivo_recibido'], message: 'Este método no recibe efectivo' })
    }
    if (d.metodo === 'wibo' && d.propina) {
      ctx.addIssue({ code: 'custom', path: ['propina'], message: 'Pagado con Wibo no lleva propina' })
    }
  })

export async function POST(request: Request) {
  try {
    // Quien cobra es el usuario de la sesión, nunca un id del body.
    const s = await requireSesion(request, ['admin', 'cajero'])
    if (!s.ok) return s.respuesta

    const parsed = CobroSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      const motivo = parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ')
      return Response.json(
        { error: `Datos de cobro inválidos (${motivo})`, codigo: 'DATOS_INVALIDOS' },
        { status: 400 },
      )
    }
    const d = parsed.data
    // W2: quién puede registrar "pagado con Wibo" se comprueba aquí, con los roles de la sesión (nunca del navegador).
    if (d.metodo === 'wibo' && !tieneAlgunRol(s.usuario.roles, ROLES_METODO_WIBO)) {
      return Response.json(
        { error: ERRORES_COBRO.METODO_NO_PERMITIDO.mensaje, codigo: 'METODO_NO_PERMITIDO' },
        { status: 403 },
      )
    }

    // W6b: quién puede cobrar en efectivo sin caja se comprueba aquí, con los roles de la sesión (nunca del navegador).
    if (d.sin_caja && !tieneAlgunRol(s.usuario.roles, ROLES_COBRO_SIN_CAJA)) {
      return Response.json(
        { error: ERRORES_COBRO.SIN_CAJA_NO_PERMITIDO.mensaje, codigo: 'SIN_CAJA_NO_PERMITIDO' },
        { status: 403 },
      )
    }

    const pago = await db.crearPago({
      orden_id: d.orden_id,
      metodo: d.metodo,
      monto_esperado: d.monto_esperado,
      item_orden_ids: d.item_orden_ids,
      item_partials: d.item_partials,
      propina: d.propina ?? null,
      dividido_en: d.dividido_en,
      efectivo_recibido: d.efectivo_recibido ?? null,
      referencia: d.referencia ?? null,
      sin_caja: d.sin_caja ?? null,
      usuario: { id: s.usuario.id, nombre: s.usuario.nombre, rol: s.usuario.rol },
    })
    return Response.json(pago, { status: 201 })
  } catch (error: any) {
    if (error instanceof ErrorCobro) {
      const def = ERRORES_COBRO[error.codigo] ?? { status: 409, mensaje: error.message }
      return Response.json(
        {
          error: error.message !== error.codigo ? error.message : def.mensaje,
          codigo: error.codigo,
          ...(error.detalle ?? {}),
        },
        { status: def.status },
      )
    }
    console.error('Create pago error:', error)
    return Response.json({ error: 'Error en servidor' }, { status: 500 })
  }
}
