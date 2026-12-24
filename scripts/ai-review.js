/* IDIMEPS-Santé — client minimal du service d'avis IA local.
   ADVISORY ONLY : cette fonction n'autorise, n'approuve et ne paie rien.
   Retourne null en cas d'indisponibilité : l'application doit continuer sans IA. */
'use strict';

const http = require('http');

const HOST = process.env.IDM_AI_HOST || '127.0.0.1';
const PORT_RAW = Number(process.env.IDM_AI_PORT || 4176);
const PORT = Number.isInteger(PORT_RAW) && PORT_RAW > 0 ? PORT_RAW : 4176;
const TIMEOUT_RAW = Number(process.env.IDM_AI_TIMEOUT_MS || 1500);
const TIMEOUT_MS = Number.isFinite(TIMEOUT_RAW) && TIMEOUT_RAW > 0 ? TIMEOUT_RAW : 1500;
const MAX_RESPONSE_BYTES = 1024 * 1024;

/**
 * Appelle POST /assess sur le service local.
 * @param {Object} request Chargement {requestId, amount, currency, providerId, ...}
 * @returns {Promise<Object|null>} Avis ou null si le service est absent.
 */
function assess(request) {
  return new Promise(function (resolve) {
    let body;
    try {
      body = JSON.stringify(request && typeof request === 'object' ? request : {});
    } catch (err) {
      resolve(null);
      return;
    }

    let settled = false;
    function finish(value) {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    }

    let req;
    try {
      req = http.request({
        host: HOST,
        port: PORT,
        path: '/assess',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: TIMEOUT_MS
      }, function (res) {
        const chunks = [];
        let size = 0;
        res.on('data', function (chunk) {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            res.destroy();
            finish(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', function () {
          if (settled) return;
          if (res.statusCode < 200 || res.statusCode >= 300) {
            finish(null);
            return;
          }
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            finish(parsed && typeof parsed === 'object' ? parsed : null);
          } catch (err) {
            finish(null);
          }
        });
        res.on('error', function () { finish(null); });
      });
    } catch (err) {
      finish(null);
      return;
    }

    req.on('timeout', function () {
      req.destroy();
      finish(null);
    });
    req.on('error', function () { finish(null); });
    req.end(body);
  });
}

module.exports = { assess };
