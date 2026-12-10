/**
 * Scenario Service
 *
 * Escenarios con estado: que una ruta responda distinto según la vez que se
 * llame. Primera `pending`, segunda `processing`, tercera `done`.
 *
 * Es lo que hace falta para simular flujos con sondeo, que es justo donde más
 * duele no tener mocks: las condiciones solo miran la petición, y en un sondeo
 * todas las peticiones son idénticas.
 *
 * ## El contador vive en memoria
 *
 * A propósito. Un escenario es un concepto de sesión de pruebas, no
 * configuración: al reiniciar el servidor se empieza de cero, que es lo que se
 * espera. Guardarlo en la base de datos obligaría a acordarse de reiniciarlo a
 * mano cada vez, y a escribir en disco en cada petición.
 *
 * Va con el proceso: si algún día esto corre en varias instancias, cada una
 * llevaría su cuenta. Con un único proceso, que es como se despliega, no hay
 * diferencia observable.
 */

// route_id -> número de llamadas atendidas
const sessionService = require('./session.service');

function registrarLlamada(routeId, session = sessionService.DEFAULT) {
    return sessionService.registerCall(session, routeId);
}

function llamadas(routeId, session = sessionService.DEFAULT) {
    return sessionService.calls(session, routeId);
}

function reiniciar(routeId, session) {
    return sessionService.resetCounters(session, routeId);
}

function estado(session = sessionService.DEFAULT) {
    return sessionService.counters(session);
}

/**
 * Qué paso toca en esta llamada.
 *
 * Cada paso puede durar varias llamadas (`repeticiones`), que es lo que permite
 * un "processing" que se repite tres veces sin escribirlo tres veces.
 *
 * @param {Array} pasos   pasos activos, en orden
 * @param {number} numero número de llamada, empezando por 1
 * @param {string} modo   'stick' repite el último, 'loop' vuelve al principio
 * @returns {object|null} el paso, con su posición, o null si no hay pasos
 */
function pasoParaLlamada(pasos, numero, modo = 'stick') {
    if (!Array.isArray(pasos) || pasos.length === 0) return null;

    // Cada paso ocupa tantas posiciones como repeticiones tenga
    const tramos = [];
    for (let i = 0; i < pasos.length; i++) {
        const veces = Math.max(1, parseInt(pasos[i].repeticiones) || 1);
        for (let r = 0; r < veces; r++) tramos.push(i);
    }

    const indice = Math.max(0, numero - 1);

    if (indice < tramos.length) {
        const posicion = tramos[indice];
        return { paso: pasos[posicion], posicion, total: pasos.length, agotada: false };
    }

    if (modo === 'loop') {
        const posicion = tramos[indice % tramos.length];
        return { paso: pasos[posicion], posicion, total: pasos.length, agotada: false };
    }

    // 'stick': a partir de aquí se repite el último, que es lo que deja un
    // flujo terminado en su estado final en vez de volver a empezar solo
    const posicion = tramos[tramos.length - 1];
    return { paso: pasos[posicion], posicion, total: pasos.length, agotada: true };
}

module.exports = {
    registrarLlamada,
    llamadas,
    reiniciar,
    estado,
    pasoParaLlamada
};
