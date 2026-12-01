/**
 * Métodos de pago (sesión 27, W2 del ROADMAP). Única fuente de verdad: la usan el esquema zod de
 * `POST /api/pagos`, el de `POST /api/perdidas/resolver`, `lib/db.ts`, la pantalla de Pagos, el
 * reporte de métodos y el ticket. Archivo sin dependencias del servidor (también lo importa el navegador).
 *
 *  - `efectivo`: el único que mueve el efectivo de caja (entra a `movimientos_caja`) y admite vuelto.
 *  - `tarjeta`: valor HISTÓRICO (los pagos anteriores a la sesión 27, cobrados con la máquina sin integración).
 *    Sigue siendo válido en la API, pero la pantalla ofrece `tarjeta_manual`, y el reporte los suma en una línea.
 *  - `tarjeta_manual`: tarjeta pasada en una máquina propia; SodaMaster solo registra el método.
 *  - `transferencia`: el dinero llega a la cuenta del local; no pasa por la caja.
 *  - `wibo`: pagado en el tótem de Wibo. SodaMaster NO recibe el dinero: exige una referencia o número de retiro,
 *    solo lo cobra quien tiene el permiso `PERMISO_METODO_WIBO` (`cobrar`, sesión 29), queda en `auditoria_admin` y el reporte lo separa de lo
 *    cobrado en SodaMaster (control de Pedro).
 *
 * Si cambias la lista de `METODOS_PAGO`, cambia también el CHECK `pagos_metodo_check` (en `ensurePagoSchema`
 * de `lib/db.ts` y en `scripts/sql/esquema-base.sql`): la prueba `cobro` compara los dos con esta lista.
 */
import type { Permiso } from '@/lib/permisos-api'

export const METODOS_PAGO = ['efectivo', 'tarjeta', 'tarjeta_manual', 'transferencia', 'wibo'] as const
export type MetodoPago = (typeof METODOS_PAGO)[number]

/** Lo que ofrece la pantalla de cobro, en este orden (`tarjeta` es histórico y no se ofrece). */
export const METODOS_COBRO_PANTALLA = ['efectivo', 'transferencia', 'tarjeta_manual', 'wibo'] as const satisfies readonly MetodoPago[]

/** Cobro retroactivo de una pérdida: no existe "pagado con Wibo" (el cliente vuelve a pagar en el local). */
export const METODOS_PAGO_PERDIDA = ['efectivo', 'tarjeta', 'tarjeta_manual', 'transferencia'] as const satisfies readonly MetodoPago[]

/** Métodos que no reciben efectivo: rechazan `efectivo_recibido`. */
export const METODOS_SIN_EFECTIVO: readonly MetodoPago[] = ['transferencia', 'tarjeta_manual', 'wibo']

/** Quién puede registrar un pago con Wibo (roles efectivos: el principal más los adicionales). Se comprueba en el servidor. */
/** Sesión 29: un permiso (antes los roles admin y cajero, que son los que tienen `cobrar` por defecto). */
export const PERMISO_METODO_WIBO: Permiso = 'cobrar'

export const ETIQUETAS_METODO: Record<string, string> = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  tarjeta_manual: 'Tarjeta manual',
  transferencia: 'Transferencia',
  wibo: 'Pagado con Wibo',
}

export function etiquetaMetodo(metodo: string | null | undefined): string {
  if (!metodo) return ''
  return ETIQUETAS_METODO[metodo] ?? metodo
}

/** Solo el efectivo toca la caja. */
export function mueveCaja(metodo: string): boolean {
  return metodo === 'efectivo'
}

export function esMetodoPago(valor: unknown): valor is MetodoPago {
  return typeof valor === 'string' && (METODOS_PAGO as readonly string[]).includes(valor)
}

/**
 * Referencia de los métodos nuevos (n° de operación, de voucher o de retiro de Wibo): letras, números y
 * `. _ # / -`, de 3 a 40 caracteres, sin espacios (así no cabe un nombre de cliente) y que no sea un número
 * de tarjeta (13 a 19 dígitos seguidos).
 */
export const REGEX_REFERENCIA_PAGO = /^[A-Za-z0-9][A-Za-z0-9._#/-]{2,39}$/

export function referenciaPagoValida(ref: string): boolean {
  return REGEX_REFERENCIA_PAGO.test(ref) && !/^\d{13,19}$/.test(ref)
}

export const MENSAJE_REFERENCIA_PAGO =
  'La referencia debe tener de 3 a 40 caracteres (letras, números y . _ # / -), sin espacios ni números de tarjeta.'
