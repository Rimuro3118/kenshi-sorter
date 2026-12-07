import test from 'node:test';
import assert from 'node:assert/strict';
import { comparar } from '../scripts/evaluar-sin-decisiones.js';

test('comparar: aciertos, fallos en la misma macrosección y motivo con la evidencia de ambas secciones', () => {
  const detalle = [
    { archivo: 'A.mod', workshopId: '1', seccion: '7.1', evidencia: [] },
    { archivo: 'B.mod', workshopId: '2', seccion: '10.1', confianza: 'alta', evidencia: [{ seccion: '10.1', total: 18, motivos: ['firma'] }, { seccion: '10', total: 9, motivos: ['texto'] }] },
    { archivo: 'C.mod', workshopId: '3', seccion: '3.1', evidencia: [] },
    { archivo: 'Sin.mod', seccion: '1' },
  ];
  const r = comparar(detalle, { 1: '7.1', 2: '10', 3: '8.2' });
  assert.deepEqual([r.comparados, r.aciertos, r.mismaMacro], [3, 1, 1]);
  assert.equal(r.fallos[0].motivo, 'eligió 10.1 por 18 pts (firma); 10: 9 pts (texto)');
  assert.match(r.fallos[1].motivo, /8\.2: sin evidencia/);
});
