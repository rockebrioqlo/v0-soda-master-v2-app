/**
 * Reglas del cobro que comparten las pantallas (sesión 28, W6): Pagos y el diálogo "Enviar y Cobrar" del POS.
 * Son funciones puras, sin estado ni dependencias del servidor. NO deciden nada de dinero: los montos, el
 * descuento, el IVA, el vuelto y quién puede cobrar los calcula y verifica siempre el servidor
 * (`POST /api/pagos`); aquí solo se arma lo que se envía y se evita enviar algo que el servidor rechazaría.
 */
import {
  MENSAJE_REFERENCIA_PAGO,
  METODOS_SIN_EFECTIVO,
  referenciaPagoValida,
  type MetodoPago,
} from '@/lib/metodos-pago'
import type { PropinaCobro } from '@/lib/cobro'
import type { MotivoSinCaja } from '@/lib/cobro-sin-caja'

/** Roles (principal o adicionales) que ven los botones de cobro. El servidor lo vuelve a comprobar con los roles de la sesión. */
export const ROLES_COBRO_PANTALLA: readonly string[] = ['cajero', 'administrador', 'admin']

export function puedeCobrarEnPantalla(
  rol: string | null | undefined,
  rolesAdicionales?: readonly string[] | null,
): boolean {
  const roles = [rol, ...(rolesAdicionales ?? [])]
  return roles.some((r) => !!r && ROLES_COBRO_PANTALLA.includes(r))
}

/**
 * Número escrito a la chilena ("20.000", "20000", "20 000", "$20.000"): se queda solo con los dígitos.
 * Así "20.000" vale 20.000 y no 20 (lo que hacía `parseFloat`).
 */
export function digitosANumero(texto: string | null | undefined): number {
  const limpio = (texto || '').replace(/[^\d]/g, '')
  return limpio ? Number(limpio) : 0
}

/**
 * Por qué el cobro todavía no se puede confirmar (mensaje para el cajero), o `null` si se puede.
 * Mismas reglas que tenía la pantalla de Pagos:
 *  - efectivo: lo recibido debe cubrir el total redondeado hacia arriba (un monto menor es una pérdida parcial, no un pago);
 *  - Pagado con Wibo: la referencia es obligatoria;
 *  - transferencia y tarjeta manual: la referencia es opcional, pero si se escribe debe ser válida.
 */
export function motivoCobroNoConfirmable(d: {
  metodo: MetodoPago
  referencia: string
  efectivoRecibido: number
  totalAPagar: number
  /** Sesión 29 (W6b): con la caja cerrada el efectivo es un cobro sin caja y exige la confirmación del cajero. */
  sinCaja?: { requerido: boolean; confirmado: boolean }
}): string | null {
  const ref = (d.referencia || '').trim()
  if (d.metodo === 'efectivo') {
    if (d.sinCaja?.requerido && !d.sinCaja.confirmado) {
      return 'La caja está cerrada: confirma el cobro en efectivo sin caja'
    }
    if (d.efectivoRecibido < Math.ceil(d.totalAPagar)) {
      return d.efectivoRecibido > 0
        ? 'El efectivo recibido es menor que el total a pagar'
        : 'Indica el efectivo recibido'
    }
    return null
  }
  if (d.metodo === 'wibo') {
    if (!ref) return 'Pagado con Wibo: indica la referencia o el número de retiro de Wibo'
    return referenciaPagoValida(ref) ? null : MENSAJE_REFERENCIA_PAGO
  }
  if ((METODOS_SIN_EFECTIVO as readonly string[]).includes(d.metodo) && ref && !referenciaPagoValida(ref)) {
    return MENSAJE_REFERENCIA_PAGO
  }
  return null
}

/**
 * Cuerpo de `POST /api/pagos`. Solo dice QUÉ se cobra y cómo: `monto_esperado` es lo que muestra la pantalla
 * y el servidor lo contrasta con su propio cálculo (409 `MONTO_DISTINTO` si no coincide). Nunca lleva el
 * usuario, el descuento, el vuelto ni el rol.
 */
export function armarPayloadCobro(d: {
  ordenId: string
  metodo: MetodoPago
  montoEsperado: number
  /** `null` si no hay propina (también siempre con Wibo). */
  propina: PropinaCobro | null
  divididoEn?: number
  efectivoRecibido: number
  referencia: string
  /** Solo para un cobro parcial: los ítems completos que se pagan ahora. */
  itemOrdenIds?: readonly string[]
  /** Solo para un cobro parcial: parte de una línea (1 de 2). */
  itemPartials?: ReadonlyArray<{ id: string; cantidad: number }> | null
  /** Sesión 29 (W6b): solo con efectivo y la caja cerrada, ya confirmado por el cajero. */
  sinCaja?: { motivo: MotivoSinCaja } | null
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    orden_id: d.ordenId,
    metodo: d.metodo,
    monto_esperado: d.montoEsperado,
    propina: d.propina,
    dividido_en: d.divididoEn ?? 1,
    efectivo_recibido: d.metodo === 'efectivo' && d.efectivoRecibido > 0 ? d.efectivoRecibido : null,
  }
  if ((METODOS_SIN_EFECTIVO as readonly string[]).includes(d.metodo)) {
    payload.referencia = (d.referencia || '').trim() || null
  }
  if (d.metodo === 'efectivo' && d.sinCaja) payload.sin_caja = { motivo: d.sinCaja.motivo }
  if (d.itemOrdenIds) {
    payload.item_orden_ids = Array.from(d.itemOrdenIds)
    if (d.itemPartials && d.itemPartials.length > 0) payload.item_partials = d.itemPartials
  }
  return payload
}

/** Códigos de error del cobro tras los cuales la pantalla debe volver a traer el estado real del servidor. */
export const CODIGOS_COBRO_RECARGAR: readonly string[] = [
  'ORDEN_CAMBIO',
  'MONTO_DISTINTO',
  'ITEMS_YA_PAGADOS',
  'ORDEN_YA_PAGADA',
]

/** Códigos tras los cuales hay que volver a leer el estado de la caja (se abrió o se cerró mientras tanto). */
export const CODIGOS_COBRO_REVISAR_CAJA: readonly string[] = ['CAJA_CERRADA', 'CAJA_ABIERTA']

/** Códigos que significan "esto ya estaba cobrado" (otra pestaña, o un reintento cuyo primer intento sí llegó). */
export const CODIGOS_COBRO_YA_PAGADO: readonly string[] = ['ORDEN_YA_PAGADA', 'ITEMS_YA_PAGADOS']
