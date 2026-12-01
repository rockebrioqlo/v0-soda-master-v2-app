/**
 * Cobro en efectivo con la caja cerrada (sesión 29, W6b): constantes que comparten el servidor y las pantallas.
 *
 * En el cambio de cajero, o mientras se cuenta el dinero, se sigue atendiendo. Con la caja cerrada el efectivo
 * se puede registrar «sin caja»: el pago queda pendiente en `cobros_sin_caja` y la PRÓXIMA caja que se abra lo
 * suma a su esperado (con la misma transacción de la apertura). El dinero NO forma parte del fondo inicial.
 *
 * Nada de esto decide dinero en el navegador: el servidor comprueba el rol, que no haya caja abierta y el motivo.
 */

import type { Permiso } from '@/lib/permisos-api'

/** Por qué se cobra sin caja (lista cerrada: nada de texto libre ni datos personales). */
export const MOTIVOS_SIN_CAJA = ['cambio_cajero', 'conteo_dinero', 'otro'] as const
export type MotivoSinCaja = (typeof MOTIVOS_SIN_CAJA)[number]

export const ETIQUETAS_MOTIVO_SIN_CAJA: Record<MotivoSinCaja, string> = {
  cambio_cajero: 'Cambio de cajero',
  conteo_dinero: 'Contando el dinero',
  otro: 'Otro motivo',
}

/** Roles efectivos (principal o adicionales) que pueden cobrar sin caja: los mismos que cobran. Se comprueba en el servidor. */
/** Sesión 29: quien cobra (antes los roles admin y cajero, que son los que tienen `cobrar` por defecto). */
export const PERMISO_COBRO_SIN_CAJA: Permiso = 'cobrar'

/** Lo que `GET /api/caja` informa de los cobros sin caja pendientes (solo con la caja cerrada). */
export interface ResumenSinCaja {
  cantidad: number
  /** Efectivo que quedó en el cajón: lo recibido menos el vuelto, de todos los pendientes. */
  monto_neto: number
  /** Fecha del más antiguo (ISO). */
  desde: string | null
  items: Array<{
    pago_id: string
    monto_neto: number
    motivo: MotivoSinCaja
    created_at: string
    cobrado_por_nombre: string | null
    mesa_nombre: string | null
  }>
}
