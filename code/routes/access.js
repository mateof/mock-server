const express = require('express');
const access = require('../services/access.service');

const router = express.Router();

const esFormulario = (req) => Boolean(req.is('application/x-www-form-urlencoded'));

router.post('/login', (req, res) => {
    const { key, next: siguiente } = req.body || {};
    const destino = access.destinoSeguro(siguiente);

    const espera = access.bloqueado(req);
    if (espera > 0) {
        res.set('Retry-After', String(espera));
        if (esFormulario(req)) {
            res.status(429).render('access', { layout: false, siguiente: destino, error: false, bloqueado: Math.ceil(espera / 60) });
            return;
        }
        res.status(429).json({ error: `Too many wrong keys from this address: try again in ${espera} s`, code: 'too_many_attempts', retry_after: espera });
        return;
    }

    if (!access.esClave(key)) {
        access.anotarFallo(req);
        if (esFormulario(req)) {
            res.status(401).render('access', { layout: false, siguiente: destino, error: true, bloqueado: 0 });
            return;
        }
        res.status(401).json({ error: 'Wrong access key', code: 'access_key_rejected' });
        return;
    }

    access.olvidarFallos(req);
    res.cookie(access.COOKIE, access.valorCookie(), access.opcionesCookie());
    if (esFormulario(req)) {
        res.redirect(303, destino);
        return;
    }
    res.status(204).end();
});

router.post('/logout', (req, res) => {
    res.clearCookie(access.COOKIE, { path: '/' });
    if (esFormulario(req)) {
        res.redirect(303, '/');
        return;
    }
    res.status(204).end();
});

module.exports = router;
