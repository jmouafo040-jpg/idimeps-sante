/* IDIMEPS-Santé — Internationalisation runtime (sans réseau)
 *
 * Dépendance optionnelle : IDM_I18N_DICTIONARIES (i18n.dictionaries.js).
 * Ce fichier peut être chargé avant ou après le dictionnaire, avant ou après
 * DOMContentLoaded : les traductions sont résolues paresseusement et un
 * nouvel `apply()` est effectué au chargement de la fenêtre.
 *
 * Usage DOM (les attributs sont appliqués par `apply()`) :
 *   data-i18n="key"             -> textContent
 *   data-i18n-title="key"       -> attribut title
 *   data-i18n-placeholder="key" -> attribut placeholder
 *   data-i18n-html="key"        -> innerHTML, UNIQUEMENT pour les clés de
 *                                  TRUSTED_HTML_KEYS ; sinon textContent.
 *   data-i18n-vars='{"count":3}' -> variables {count} (JSON, optionnel)
 */
(function () {
  'use strict';

  var win = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
  if (!win) return;

  /* IDM peut déjà exister (core.js, data.js, ...) : on complète, on ne remplace pas. */
  var IDM = win.IDM = win.IDM || {};

  var STORAGE_KEY = 'idimeps_lang_v1';
  var DEFAULT_LANG = 'fr';
  var FALLBACKS = ['en', 'fr'];
  var EVENT_NAME = 'idm:languagechange';

  /* Allow-list explicite : aucune clé arbitraire ne doit être injectée en HTML. */
  var TRUSTED_HTML_KEYS = {
    'ai.disclaimer': true,
    'ai.notMedicalAdvice': true,
    'msg.demoNotice': true,
    'msg.directPaymentNotice': true
  };

  var state = {
    lang: DEFAULT_LANG,
    initialized: false,
    listeners: [],
    flatSource: null,
    flat: null,
    raw: null,
    sources: null
  };

  /* ---------- Accès aux données (paresseux, tolère un chargement tardif) ---------- */
  function bundles() {
    return win.IDM_I18N_DICTIONARIES || { meta: {}, dictionaries: {} };
  }

  function normalize(code) {
    return String(code == null ? '' : code).trim().toLowerCase().replace(/_/g, '-').split('-')[0];
  }

  function flattenInto(source, prefix, out) {
    Object.keys(source || {}).forEach(function (name) {
      var value = source[name];
      var key = prefix ? prefix + '.' + name : name;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        flattenInto(value, key, out);
      } else if (value != null) {
        out[key] = String(value);
      }
    });
    return out;
  }

  function isUnvalidated(lang) {
    var meta = metaFor(lang);
    return !!(meta && meta.validation === 'unvalidated');
  }

  function catalog() {
    var source = bundles().dictionaries || {};
    if (state.flatSource !== source || !state.flat) {
      var out = {}, raw = {}, sources = {};
      var fr = flattenInto(source.fr || {}, '', {});
      Object.keys(source).forEach(function (lang) {
        var authored = flattenInto(source[lang], '', {});
        var merged = {}, keySources = {};

        /* Les locales non validées n'ont pas de traduction vérifiée : leur
         * couche « langue demandée » est pré-remplie avec le français, puis
         * surchargée par leurs éventuels jetons neutres. La chaîne de repli
         * demandée -> en -> fr -> clé reste inchangée pour toutes les langues.
         * `raw` conserve les clés réellement écrites, pour missingKeys(). */
        if (isUnvalidated(lang)) {
          Object.keys(fr).forEach(function (key) {
            merged[key] = fr[key];
            keySources[key] = 'fr';
          });
        }
        Object.keys(authored).forEach(function (key) {
          merged[key] = authored[key];
          keySources[key] = lang;
        });

        out[lang] = merged;
        raw[lang] = authored;
        sources[lang] = keySources;
      });
      state.flat = out;
      state.raw = raw;
      state.sources = sources;
      state.flatSource = source;
    }
    return state.flat;
  }

  function codes() {
    return Object.keys(bundles().dictionaries || {});
  }

  function metaFor(lang) {
    return (bundles().meta || {})[normalize(lang)] || null;
  }

  /* Chaîne de repli : langue demandée -> en -> fr -> clé elle-même. */
  function resolve(lang, key) {
    var cat = catalog();
    var chain = [normalize(lang)];
    FALLBACKS.forEach(function (fallback) {
      if (chain.indexOf(fallback) < 0) chain.push(fallback);
    });
    for (var i = 0; i < chain.length; i++) {
      var dict = cat[chain[i]];
      if (dict && Object.prototype.hasOwnProperty.call(dict, key) && dict[key] != null) {
        var origin = state.sources && state.sources[chain[i]] && state.sources[chain[i]][key];
        return { value: String(dict[key]), source: origin || chain[i], key: key };
      }
    }
    return { value: String(key), source: 'key', key: key };
  }

  function applyVars(text, vars) {
    if (!vars || typeof vars !== 'object') return text;
    return String(text).replace(/\{([A-Za-z0-9_.-]+)\}/g, function (match, name) {
      return Object.prototype.hasOwnProperty.call(vars, name) && vars[name] != null ? String(vars[name]) : match;
    });
  }

  function varsFor(node) {
    var raw = node.getAttribute && node.getAttribute('data-i18n-vars');
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  /* ---------- API publique ---------- */
  /* t(key, vars) est la signature de référence. La forme t(key, fallback, vars)
   * est aussi acceptée (core.js l'utilise) : le fallback n'est employé que si
   * la clé est réellement absente de toutes les langues. */
  function t(key, varsOrFallback, maybeVars) {
    if (key == null) return '';
    var vars = varsOrFallback;
    var fallback = null;
    if (varsOrFallback != null && typeof varsOrFallback !== 'object') {
      fallback = String(varsOrFallback);
      vars = maybeVars;
    }
    var result = resolve(state.lang, String(key));
    var value = result.source === 'key' && fallback != null ? fallback : result.value;
    return applyVars(value, vars);
  }

  /* Diagnostic public : resolve(key) ou resolve(lang, key). */
  function resolveFor(keyOrLang, maybeKey) {
    if (maybeKey == null) return resolve(state.lang, String(keyOrLang == null ? '' : keyOrLang));
    return resolve(keyOrLang, maybeKey);
  }

  function getLanguage() { return state.lang; }

  /* Objets {code,label,dir,validation} pour un sélecteur lisible. Les pages
   * qui attendent uniquement des codes peuvent utiliser availableLanguageCodes(). */
  function availableLanguages() {
    var meta = bundles().meta || {};
    return codes().map(function (code) {
      var info = meta[code] || {};
      return {
        code: code,
        label: info.label || code,
        dir: info.dir || 'ltr',
        validation: info.validation || 'unknown'
      };
    });
  }

  function availableLanguageCodes() { return codes(); }

  function languageDetails() {
    var meta = bundles().meta || {};
    var out = {};
    codes().forEach(function (code) { out[code] = meta[code] || null; });
    return out;
  }

  function validation(lang) {
    var meta = metaFor(lang);
    return meta && meta.validation ? meta.validation : 'unknown';
  }

  function setLanguage(code) {
    var next = normalize(code);
    if (codes().indexOf(next) < 0) return state.lang; /* langue inconnue : on ignore */
    state.lang = next;
    try { win.localStorage.setItem(STORAGE_KEY, next); } catch (e) { /* mode privé */ }
    updateDocument();
    apply();
    var detail = { language: next, meta: metaFor(next) };
    emit(detail);
    return next;
  }

  function emit(detail) {
    var target = typeof document !== 'undefined' ? document : win;
    try {
      if (typeof win.CustomEvent === 'function' && target.dispatchEvent) {
        target.dispatchEvent(new win.CustomEvent(EVENT_NAME, { detail: detail, bubbles: true }));
      }
    } catch (e) { /* CustomEvent non disponible */ }
    state.listeners.slice().forEach(function (cb) {
      try { cb(detail); } catch (e) { /* un auditeur ne doit pas en bloquer un autre */ }
    });
  }

  function onLanguageChange(cb) {
    if (typeof cb !== 'function') return function () {};
    state.listeners.push(cb);
    return function () {
      var i = state.listeners.indexOf(cb);
      if (i >= 0) state.listeners.splice(i, 1);
    };
  }

  function updateDocument() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    var root = document.documentElement;
    root.setAttribute('lang', state.lang);
    var meta = metaFor(state.lang);
    root.setAttribute('dir', (meta && meta.dir) || 'ltr');
  }

  function applyNode(node) {
    var get = node.getAttribute ? function (name) { return node.getAttribute(name); } : function () { return null; };

    var textKey = get('data-i18n');
    if (textKey != null) node.textContent = t(textKey, varsFor(node));

    var titleKey = get('data-i18n-title');
    if (titleKey != null) node.setAttribute('title', t(titleKey, varsFor(node)));

    var placeholderKey = get('data-i18n-placeholder');
    if (placeholderKey != null && 'placeholder' in node) {
      node.setAttribute('placeholder', t(placeholderKey, varsFor(node)));
    }

    var htmlKey = get('data-i18n-html');
    if (htmlKey != null) {
      var result = resolve(state.lang, htmlKey);
      /* Injection HTML uniquement pour une clé interne connue et réellement traduite. */
      if (TRUSTED_HTML_KEYS[htmlKey] && result.source !== 'key') {
        node.innerHTML = applyVars(result.value, varsFor(node));
      } else {
        node.textContent = result.value;
      }
    }
  }

  function apply(root) {
    if (typeof document === 'undefined') return root;
    var scope = root || document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return scope;

    var nodes = [];
    if (scope.nodeType === 1) nodes.push(scope);
    Array.prototype.push.apply(nodes, scope.querySelectorAll(
      '[data-i18n], [data-i18n-title], [data-i18n-placeholder], [data-i18n-html]'
    ));
    nodes.forEach(applyNode);
    return scope;
  }

  /* Keys présentes dans la référence (fr/en) mais absentes du dictionnaire cible.
   * Outil de validation / d'administration : les locales non validées renvoient
   * la liste des chaînes qui reposent sur le repli. */
  function missingKeys(lang) {
    var target = normalize(lang == null ? state.lang : lang);
    catalog(); /* construit `raw` (dictionnaires tels qu'écrits dans le fichier) */
    var reference = {};
    FALLBACKS.forEach(function (code) {
      Object.keys(state.raw[code] || {}).forEach(function (key) { reference[key] = true; });
    });
    var all = Object.keys(reference).sort();
    var dict = state.raw[target];
    if (!dict) return all;
    return all.filter(function (key) {
      return !(Object.prototype.hasOwnProperty.call(dict, key) && dict[key] != null);
    });
  }

  function init(options) {
    options = options || {};
    if (state.initialized && options.force !== true) {
      apply();
      return api;
    }
    state.initialized = true;

    var stored = null;
    try { stored = win.localStorage.getItem(STORAGE_KEY); } catch (e) { /* mode privé */ }

    var requested = normalize(options.language || stored || DEFAULT_LANG);
    var available = codes();
    /* Si les dictionnaires arrivent plus tard, on conserve le code demandé. */
    state.lang = available.length === 0 || available.indexOf(requested) >= 0 ? requested : DEFAULT_LANG;
    try { win.localStorage.setItem(STORAGE_KEY, state.lang); } catch (e) { /* mode privé */ }

    updateDocument();

    if (typeof document !== 'undefined') {
      var ready = function () { apply(); };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', ready, { once: true });
      } else {
        ready();
      }
      /* Repasse après chargement complet (utile si les dictionnaires sont chargés tard). */
      win.addEventListener('load', function onLoad() {
        win.removeEventListener('load', onLoad);
        updateDocument();
        ready();
      });
    }
    return api;
  }

  var api = {
    init: init,
    t: t,
    translate: t,
    setLanguage: setLanguage,
    getLanguage: getLanguage,
    availableLanguages: availableLanguages,
    availableLanguageCodes: availableLanguageCodes,
    languageDetails: languageDetails,
    validation: validation,
    resolve: resolveFor,
    apply: apply,
    onLanguageChange: onLanguageChange,
    missingKeys: missingKeys,
    EVENT_NAME: EVENT_NAME,
    STORAGE_KEY: STORAGE_KEY
  };

  IDM.i18n = api;
  win.IDMI18n = api; /* alias global pour les pages qui ne créent pas encore IDM */

  /* Auto-amorçage : il suffit d'inclure le script ; init() reste idempotent. */
  init();

})();
