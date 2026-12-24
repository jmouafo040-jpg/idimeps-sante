<?php
/* IDIMEPS-Santé — API HTTP de l’état applicatif (navigateur / serveur Node ↔ MySQL) */
require_once __DIR__ . '/app-db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, X-IDM-Server-Key');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');

$method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET';
if ($method === 'OPTIONS') {
  http_response_code(204);
  exit;
}

function idm_send($data, $status = 200) {
  http_response_code($status);
  echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  exit;
}

function idm_protected_merge($current, $incoming) {
  $protected = array('paymentSessions', 'subscriptions', 'webhookEvents', 'paymentCounters');
  foreach ($protected as $key) {
    if (array_key_exists($key, $current)) $incoming[$key] = $current[$key];
    else unset($incoming[$key]);
  }
  return $incoming;
}

function idm_store_view($payload) {
  $counters = idm_array($payload, 'paymentCounters');
  if (!array_key_exists('session', $counters)) $counters['session'] = 0;
  return array(
    'version' => 1,
    'sessions' => idm_array($payload, 'paymentSessions'),
    'subscriptions' => idm_array($payload, 'subscriptions'),
    'webhookEvents' => idm_array($payload, 'webhookEvents'),
    'counters' => $counters
  );
}

function idm_store_merge($payload, $store) {
  $payload['paymentSessions'] = is_array(idm_value($store, 'sessions', array())) ? idm_value($store, 'sessions', array()) : array();
  $payload['subscriptions'] = is_array(idm_value($store, 'subscriptions', array())) ? idm_value($store, 'subscriptions', array()) : array();
  $payload['webhookEvents'] = is_array(idm_value($store, 'webhookEvents', array())) ? idm_value($store, 'webhookEvents', array()) : array();
  $counters = idm_value($store, 'counters', array());
  $payload['paymentCounters'] = is_array($counters) ? $counters : array('session' => 0);
  return $payload;
}

try {
  $scope = isset($_GET['scope']) ? $_GET['scope'] : 'app';

  /* Canal réservé au serveur de paiement Node : clés protégées du navigateur. */
  if ($scope === 'payments') {
    $key = isset($_SERVER['HTTP_X_IDM_SERVER_KEY']) ? $_SERVER['HTTP_X_IDM_SERVER_KEY'] : '';
    $expected = getenv('IDM_DB_KEY');
    if (!$expected) $expected = 'idimeps-node-bridge';
    if ($key !== $expected) idm_send(array('ok' => false, 'error' => 'Clé serveur invalide'), 401);

    if ($method === 'GET') {
      idm_send(array('ok' => true, 'store' => idm_store_view(idm_payload())));
    }

    if ($method === 'POST') {
      $incoming = json_decode(file_get_contents('php://input'), true);
      if (!is_array($incoming)) idm_send(array('ok' => false, 'error' => 'JSON invalide'), 400);
      idm_save_payload(idm_store_merge(idm_payload(), $incoming));
      idm_send(array('ok' => true));
    }

    idm_send(array('ok' => false, 'error' => 'Méthode non autorisée'), 405);
  }

  /* Traçabilité des décisions IA : journal append-only accessible au navigateur,
     sans clé Node requise. L’identité de l’acteur est fournie par le client car
     cette démo ne dispose pas d’authentification de session PHP ; le serveur
     ignore seq/hash/prev_hash/created_at reçus et signe chaque événement. */
  if ($scope === 'trace') {
    if ($method === 'GET') {
      if (!empty($_GET['verify'])) {
        idm_send(idm_trace_verify(idm_db()));
      }
      $requestId = isset($_GET['requestId']) ? $_GET['requestId'] : '';
      $limit = isset($_GET['limit']) ? (int) $_GET['limit'] : 50;
      idm_send(idm_trace_list($requestId, $limit));
    }

    if ($method === 'POST') {
      $incoming = json_decode(file_get_contents('php://input'), true);
      if (!is_array($incoming)) idm_send(array('ok' => false, 'error' => 'JSON invalide'), 400);
      $result = idm_trace_append($incoming);
      idm_send($result, !empty($result['ok']) ? 200 : 400);
    }

    idm_send(array('ok' => false, 'error' => 'Méthode non autorisée'), 405);
  }

  if ($method === 'GET') {
    $payload = idm_payload();
    $row = idm_db()->query('SELECT updated_at FROM app_state WHERE id = 1')->fetch();
    idm_send(array('ok' => true, 'state' => $payload, 'updatedAt' => $row ? $row['updated_at'] : null));
  }

  if ($method === 'POST') {
    $incoming = json_decode(file_get_contents('php://input'), true);
    if (!is_array($incoming)) idm_send(array('ok' => false, 'error' => 'JSON invalide'), 400);

    $current = idm_payload();
    $incoming = idm_protected_merge($current, $incoming);
    idm_save_payload($incoming);
    $row = idm_db()->query('SELECT updated_at FROM app_state WHERE id = 1')->fetch();
    idm_send(array('ok' => true, 'updatedAt' => $row ? $row['updated_at'] : null));
  }

  idm_send(array('ok' => false, 'error' => 'Méthode non autorisée'), 405);
} catch (Exception $e) {
  idm_send(array('ok' => false, 'error' => $e->getMessage()), 500);
}
