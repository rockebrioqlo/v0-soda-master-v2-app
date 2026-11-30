# Preguntas enviadas a Wibo (por correo)

Estado: **enviadas por el usuario, sin respuesta** (registrado el 30-11-2026; el usuario no indicó la fecha de envío). Cuando Wibo responda, la respuesta se guarda en esta carpeta y se marca el insumo en la sección 7 de `ROADMAP.md`. Lo que no llegue por escrito no se da por entregado.

Contexto del correo: se revisó la documentación pública (v2.2.2, `openapi.json`); se prefiere avanzar por escrito y, si queda algo abierto, una llamada de 15 minutos solo para eso (por ejemplo la entrega del token de pruebas), con lo acordado confirmado por escrito.

| N.º | Pregunta | Insumo del ROADMAP | Qué desbloquea |
|---|---|---|---|
| 1 | JSON de ejemplo de un pedido real (con modificadores y pago) y significado de los estados 1, 2, 2.5, 3, 4, -6 y -8 | I2 (a), (b) | W1 y W4: mapeo y pruebas |
| 2 | Si el pedido trae método y estado de pago, propina, descuentos, totales, número de retiro visible y canal (tótem o tablet) | I2 (a), (g) | W1, W4 y la conciliación de W6 |
| 3 | Si hay webhooks u otra forma de recibir pedidos nuevos sin consultar; si es solo consulta, filtro por fecha de actualización o estado, y límite de consultas por minuto | I2 (c), (e) | Diseño de W4 (frecuencia y forma de consulta) |
| 4 | Cómo se cobra el acceso (por consulta, por pedido o plan mensual) y el valor para unas 250 consultas al día | I9 | Viabilidad económica de W4 |
| 5 | Sandbox o tienda de prueba, y cómo se obtiene el token (`POST /v1/consumers/auth`) | I1 | Probar W4 contra Wibo real |
| 6 | Si el pedido trae el `code` del producto y el id de cada opción de modificador; si tótem y tablet se identifican igual | I10 | Enlace de productos y descuento de stock en W4 |
| 7 | Cómo se informan una anulación o un reembolso y cómo se reflejan en el estado | I2 (b), (g) | Devolución de stock en W4 |
| 8 | Si los insumos y recetas propios de Wibo se pueden dejar desactivados sin afectar la venta del tótem | I10 | Un solo inventario en SodaMaster (W7) |
| 9 | Si los `PATCH` preparing, done y delivered se ven en el tótem o en la pantalla del cliente | I10 | Si vale la pena devolver los estados de la cocina |
| 10 | Quién emite la boleta de un pedido pagado con tarjeta en el tótem | I3 | Boleta electrónica (22b a 22e) |

No se preguntó: comisión y plazo de liquidación de Wibo (I6), volumen por hora e IP de origen (parte de I2 (f)) ni para qué sirven `POST /v1/cart` y `POST /v1/consumers/auth` más allá de cómo obtener el token (I2 (d)).
