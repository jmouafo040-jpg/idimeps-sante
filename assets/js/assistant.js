/* IDIMEPS-Santé — assistant documentaire local (RAG + LLM), purement consultatif.
 * Aucune question n'est envoyée à un service externe : le navigateur appelle
 * uniquement le service IA local sur 127.0.0.1:4176. */
(function () {
  'use strict';
  var IDM = window.IDM = window.IDM || {};
  var TIMEOUT_MS = 240000; /* génération LLM locale sur CPU : peut dépasser 60 s */
  function defaultHost() {
    /* Le service IA tourne sur la même machine que la page. On utilise le
     * hostname courant (127.0.0.1, localhost ou IP LAN) plutôt qu'une valeur
     * figée, pour rester joignable depuis un autre poste du réseau local. */
    if (location && location.protocol !== 'file:' && location.hostname) return location.hostname;
    return '127.0.0.1';
  }
  var ENDPOINT = (function () {
    if (window.IDM_AI_ASK_URL) return String(window.IDM_AI_ASK_URL);
    if (window.IDM_AI_API_BASE) return String(window.IDM_AI_API_BASE).replace(/\/$/, '') + '/ask';
    if (window.IDM_DEPLOY_HOSTED) return location.origin + '/api/ai/ask';
    if (location && /\.github\.io$/i.test(location.hostname)) return location.origin + '/api/ai/ask';
    return 'http://' + defaultHost() + ':4176/ask';
  })();

  function t(key, fallback, vars) {
    return (IDM.tr && typeof IDM.tr === 'function') ? IDM.tr(key, fallback, vars) : fallback;
  }
  function esc(value) {
    return (IDM.esc && typeof IDM.esc === 'function') ? IDM.esc(value) : String(value == null ? '' : value);
  }
  function language() {
    try {
      if (IDM.i18n && typeof IDM.i18n.getLanguage === 'function') return IDM.i18n.getLanguage() || 'fr';
    } catch (e) { /* langue par défaut */ }
    return 'fr';
  }
  function fetchJson(url, options) {
    if (!window.fetch) return Promise.reject(new Error('fetch indisponible'));
    var controller = null, timer = null;
    var opts = options || {};
    if (typeof AbortController !== 'undefined') {
      try { controller = new AbortController(); opts.signal = controller.signal; }
      catch (e) { controller = null; }
    }
    var promise = fetch(url, opts).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
    if (!controller) return promise;
    timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
    return promise.then(function (value) { clearTimeout(timer); return value; }, function (err) { clearTimeout(timer); throw err; });
  }

  function ask(question, lang) {
    var text = String(question == null ? '' : question).trim().slice(0, 800);
    if (!text) return Promise.resolve({ answer: '', sources: [], available: false, error: 'empty' });
    return fetchJson(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: text, lang: lang || language(), requestId: 'assistant' })
    }).then(function (data) {
      return {
        answer: String((data && data.answer) || ''),
        sources: Array.isArray(data && data.sources) ? data.sources : [],
        available: !!(data && data.available),
        advisoryOnly: !data || data.advisoryOnly !== false,
        model: (data && data.model) || null,
        training: (data && data.training) || null
      };
    }).catch(function (err) {
      return { answer: '', sources: [], available: false, error: (err && err.message) || 'unavailable' };
    });
  }

  function modelHtml(result) {
    var model = result && result.model;
    if (!model) return '';
    var adapter = model.adapter || {};
    var mode = String(model.mode || '');
    var status = adapter.active
      ? 'RAG + LoRA actif'
      : (mode.indexOf('local-llm-rag') === 0 ? 'RAG actif — modèle de base' : 'RAG');
    return '<div class="tiny muted mt-1"><strong>IA locale :</strong> ' + esc(status) +
      (adapter.active && adapter.examples ? ' · ' + esc(String(adapter.examples)) + ' exemples entraînés' : '') + '</div>';
  }

  function sourcesHtml(sources) {
    var list = Array.isArray(sources) ? sources : [];
    if (!list.length) return '<div class="tiny muted">' + esc(t('ai.assistantNoSources', 'Aucune source locale citée.')) + '</div>';
    return '<div class="tiny muted mt-1"><strong>' + esc(t('ai.assistantSources', 'Sources locales :')) + '</strong> ' +
      list.map(function (s) {
        var item = s && typeof s === 'object' ? s : { id: s, source: s };
        return '<code>' + esc(String(item.id || 'S')) + ' · ' + esc(String(item.source || '—').slice(0, 120)) + '</code>';
      }).join(' ') + '</div>';
  }

  function answerHtml(result) {
    if (!result || !result.available) {
      /* Le service renvoie parfois un message explicite (modèle non installé,
       * service indisponible). On l'affiche plutôt que de masquer l'information. */
      var reason = (result && result.answer) ? String(result.answer).trim() : '';
      if (reason) {
        return '<div class="notice notice-info"><span class="notice-icon">i</span><div>' +
          '<div style="white-space:normal">' + esc(reason).replace(/\n/g, '<br>') + '</div>' +
          '</div></div>';
      }
      return '<div class="notice notice-warn"><span class="notice-icon">⚠</span><div>' +
        esc(t('ai.assistantUnavailable', 'Assistant indisponible : modèle local absent ou service IA arrêté.')) + '</div></div>';
    }
    return '<div class="notice notice-info"><span class="notice-icon">i</span><div>' +
      '<div style="white-space:normal">' + esc(result.answer).replace(/\n/g, '<br>') + '</div>' +
      '</div></div>';
  }

  function open() {
    if (!IDM.ui || typeof IDM.ui.modal !== 'function') return;
    IDM.ui.modal({
      title: t('ai.assistantTitle', 'Assistant documentaire local'),
      subtitle: t('ai.assistantSubtitle', 'Réponses ancrées sur la documentation du projet'),
      size: 'wide',
      hideConfirm: true,
      cancelText: t('action.close', 'Fermer'),
            content: '<div class="field mt-1"><label for="assistantQuestion">' + esc(t('ai.assistantQuestion', 'Votre question sur la plateforme')) + '</label>' +
          '<textarea class="textarea" id="assistantQuestion" rows="3" placeholder="' +
          esc(t('ai.assistantPlaceholder', 'Ex. : que dit la règle de paiement direct ?')) + '"></textarea></div>' +
        '<div class="toolbar mt-2"><button type="button" class="btn btn-primary" id="assistantSend">' +
          esc(t('ai.assistantSend', 'Interroger l’assistant')) + '</button></div>' +
        '<div id="assistantAnswer" class="mt-3">' + VEMPTY() + '</div>',
      onOpen: function (root) {
        var input = root.querySelector('#assistantQuestion');
        var send = root.querySelector('#assistantSend');
        var out = root.querySelector('#assistantAnswer');
        var busy = false;
        function submit() {
          if (busy || !input || !out) return;
          var question = input.value.trim();
          if (!question) { if (IDM.ui.toast) IDM.ui.toast(t('ai.assistantQuestionRequired', 'Saisissez une question.'), 'info'); return; }
          busy = true; send.disabled = true;
          out.innerHTML = '<div class="notice notice-info"><span class="notice-icon">◌</span><div>' +
            esc(t('ai.assistantThinking', 'Recherche dans la documentation locale…')) + '</div></div>';
          ask(question).then(function (result) {
            out.innerHTML = answerHtml(result);
            busy = false; send.disabled = false;
          });
        }
        if (send) send.addEventListener('click', submit);
        if (input) input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
        });
        if (input) input.focus();
      }
    });
  }

  function VEMPTY() {
    return '<div class="tiny muted">' + esc(t('ai.assistantIntro', 'L’assistant répond uniquement à partir des documents locaux indexés.')) + '</div>';
  }

  IDM.assistant = { ask: ask, open: open, endpoint: ENDPOINT, timeoutMs: TIMEOUT_MS };
})();
