<?php
/* IDIMEPS-Santé — Accès MySQL et projection relationnelle de l’état applicatif */
require_once __DIR__ . '/config.php';

function idm_db() {
  static $pdo = null;
  if ($pdo === null) {
    $pdo = new PDO(IDM_DB_DSN, IDM_DB_USER, IDM_DB_PASS, array(
      PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
      PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
      PDO::ATTR_EMULATE_PREPARES => false
    ));
  }
  return $pdo;
}

function idm_value($array, $key, $default = null) {
  return (is_array($array) && array_key_exists($key, $array)) ? $array[$key] : $default;
}

function idm_array($array, $key) {
  $value = idm_value($array, $key, array());
  return is_array($value) ? $value : array();
}

function idm_num($value) {
  return is_numeric($value) ? $value : 0;
}

function idm_dt($value) {
  if (!$value) return null;
  $time = strtotime((string) $value);
  return $time ? date('Y-m-d H:i:s', $time) : null;
}

function idm_json($value) {
  if ($value === null) return null;
  return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

/* JSON canonique : clés triées récursivement afin que le hachage soit reproductible. */
function idm_canonical_json($value) {
  $normalize = function ($v) use (&$normalize) {
    if ($v instanceof stdClass) $v = (array) $v;
    if (!is_array($v)) return $v;
    $keys = array_keys($v);
    $isList = !empty($keys) && $keys === range(0, count($keys) - 1);
    $out = array();
    if ($isList) {
      foreach ($v as $item) $out[] = $normalize($item);
      return $out;
    }
    ksort($v, SORT_STRING);
    foreach ($v as $k => $item) $out[(string) $k] = $normalize($item);
    return $out;
  };
  $json = json_encode($normalize($value), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
  return $json === false ? '' : $json;
}

/* Le journal ne conserve que des métadonnées : identifiants, références, montants,
   empreintes et codes de motif. Tout texte libre (diagnostic, note, description…)
   est volontairement écarté par cette liste blanche. */
function idm_trace_allowed_key($key) {
  if (!is_string($key) || $key === '') return false;
  return (bool) preg_match('/^(?:id|ids|ref|refs|amount|amounts|estimate|estimates|score|scores|hash|hashes|sha256|reasonCode|reasonCodes|code|codes|status|outcome|level|version|count|total|currency|timestamp|createdAt|updatedAt|.*Id|.*Ref|.*Hash)$/i', $key);
}

function idm_trace_redact($value, $key = '') {
  if ($value instanceof stdClass) $value = (array) $value;
  if (is_array($value)) {
    $keys = array_keys($value);
    $isList = !empty($keys) && $keys === range(0, count($keys) - 1);
    $out = array();
    foreach ($value as $k => $v) {
      $childKey = $isList ? $key : (string) $k;
      $clean = idm_trace_redact($v, $childKey);
      if ($clean !== null) $out[$k] = $clean;
    }
    return $out;
  }
  if (!idm_trace_allowed_key($key)) return null;
  if (is_string($value)) return substr(preg_replace('/[\r\n\t]+/', ' ', $value), 0, 120);
  if (is_bool($value) || is_int($value) || is_float($value)) return $value;
  return null;
}

/* Préimage exacte : chain_id|seq|event_id|request_id|event_type|actor_id|payload|prev_hash|created_at */
function idm_trace_hash($chainId, $seq, $eventId, $requestId, $eventType, $actorId, $payloadJson, $prevHash, $createdAt) {
  $preimage = implode('|', array(
    (string) $chainId, (string) $seq, (string) $eventId, (string) $requestId,
    (string) $eventType, (string) $actorId, (string) $payloadJson,
    $prevHash === null ? '' : (string) $prevHash, (string) $createdAt
  ));
  return hash('sha256', $preimage);
}

function idm_payload() {
  $row = idm_db()->query('SELECT payload FROM app_state WHERE id = 1')->fetch();
  if (!$row || !$row['payload']) return array();
  $decoded = json_decode($row['payload'], true);
  return is_array($decoded) ? $decoded : array();
}

function idm_save_payload($payload) {
  if (!is_array($payload)) $payload = array();
  $pdo = idm_db();
  $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  $stmt = $pdo->prepare('INSERT INTO app_state (id, payload) VALUES (1, :p) ON DUPLICATE KEY UPDATE payload = VALUES(payload), updated_at = CURRENT_TIMESTAMP');
  $stmt->execute(array(':p' => $json));
  idm_rebuild($payload, $pdo);
  return $payload;
}

function idm_rebuild($payload, $pdo) {
  $pdo->beginTransaction();
  try {
    // Les tables trace_events / trace_chain_head sont un journal append-only :
    // elles ne sont jamais supprimées ni reconstruites depuis le payload.
    $tables = array('beneficiaries', 'users', 'members', 'providers', 'contributions',
      'care_requests', 'provider_payments', 'notifications', 'audit_log', 'rules',
      'payment_sessions', 'subscriptions', 'webhook_events');
    foreach ($tables as $table) $pdo->exec('DELETE FROM ' . $table);

    $run = function ($sql, $params) use ($pdo) {
      $stmt = $pdo->prepare($sql);
      $stmt->execute($params);
    };

    foreach (idm_array($payload, 'users') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO users (id,name,email,password,role,memberId,providerId) VALUES (:id,:name,:email,:password,:role,:memberId,:providerId)', array(
        ':id' => (string) $row['id'], ':name' => idm_value($row, 'name', ''), ':email' => idm_value($row, 'email', ''),
        ':password' => idm_value($row, 'password', ''), ':role' => idm_value($row, 'role', ''),
        ':memberId' => idm_value($row, 'memberId', null), ':providerId' => idm_value($row, 'providerId', null)
      ));
    }

    foreach (idm_array($payload, 'members') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO members (id,matricule,name,phone,email,locality,country,role,status,plan,joinedAt,wallet,color) VALUES (:id,:matricule,:name,:phone,:email,:locality,:country,:role,:status,:plan,:joinedAt,:wallet,:color)', array(
        ':id' => (string) $row['id'], ':matricule' => idm_value($row, 'matricule', ''), ':name' => idm_value($row, 'name', ''),
        ':phone' => idm_value($row, 'phone', null), ':email' => idm_value($row, 'email', null),
        ':locality' => idm_value($row, 'locality', null), ':country' => idm_value($row, 'country', null),
        ':role' => idm_value($row, 'role', ''), ':status' => idm_value($row, 'status', ''),
        ':plan' => idm_value($row, 'plan', null), ':joinedAt' => idm_dt(idm_value($row, 'joinedAt', null)),
        ':wallet' => idm_num(idm_value($row, 'wallet', 0)), ':color' => idm_value($row, 'color', null)
      ));
      foreach (idm_array($row, 'beneficiaries') as $ben) {
        if (!is_array($ben) || !isset($ben['id'])) continue;
        $run('INSERT INTO beneficiaries (memberId,id,name,relation,age,home,linkedMember) VALUES (:memberId,:id,:name,:relation,:age,:home,:linkedMember)', array(
          ':memberId' => (string) $row['id'], ':id' => (string) $ben['id'], ':name' => idm_value($ben, 'name', ''),
          ':relation' => idm_value($ben, 'relation', null), ':age' => idm_value($ben, 'age', null),
          ':home' => idm_value($ben, 'home', false) ? 1 : 0, ':linkedMember' => idm_value($ben, 'linkedMember', null)
        ));
      }
    }

    foreach (idm_array($payload, 'providers') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO providers (id,name,type,locality,contact,email,status,since) VALUES (:id,:name,:type,:locality,:contact,:email,:status,:since)', array(
        ':id' => (string) $row['id'], ':name' => idm_value($row, 'name', ''), ':type' => idm_value($row, 'type', null),
        ':locality' => idm_value($row, 'locality', null), ':contact' => idm_value($row, 'contact', null),
        ':email' => idm_value($row, 'email', null), ':status' => idm_value($row, 'status', null),
        ':since' => idm_dt(idm_value($row, 'since', null))
      ));
    }

    foreach (idm_array($payload, 'contributions') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO contributions (id,ref,payerId,payerName,beneficiaryId,beneficiaryName,receiverMemberId,amount,currency,fees,received,method,type,date,status,note,paymentSessionId,paymentRef) VALUES (:id,:ref,:payerId,:payerName,:beneficiaryId,:beneficiaryName,:receiverMemberId,:amount,:currency,:fees,:received,:method,:type,:date,:status,:note,:paymentSessionId,:paymentRef)', array(
        ':id' => (string) $row['id'], ':ref' => idm_value($row, 'ref', ''), ':payerId' => idm_value($row, 'payerId', null),
        ':payerName' => idm_value($row, 'payerName', null), ':beneficiaryId' => idm_value($row, 'beneficiaryId', null),
        ':beneficiaryName' => idm_value($row, 'beneficiaryName', null), ':receiverMemberId' => idm_value($row, 'receiverMemberId', null),
        ':amount' => idm_num(idm_value($row, 'amount', 0)), ':currency' => idm_value($row, 'currency', 'XAF'),
        ':fees' => idm_num(idm_value($row, 'fees', 0)), ':received' => idm_num(idm_value($row, 'received', 0)),
        ':method' => idm_value($row, 'method', null), ':type' => idm_value($row, 'type', null),
        ':date' => idm_dt(idm_value($row, 'date', null)), ':status' => idm_value($row, 'status', null),
        ':note' => idm_value($row, 'note', null), ':paymentSessionId' => idm_value($row, 'paymentSessionId', null),
        ':paymentRef' => idm_value($row, 'paymentRef', null)
      ));
    }

    foreach (idm_array($payload, 'requests') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO care_requests (id,ref,memberId,patientName,beneficiaryId,providerId,diagnosis,careType,estimate,creditNeed,documents,status,createdAt,reviewedAt,reviewerId,reviewerName,decisionNote,invoice,aiAssessment,authorizationRef) VALUES (:id,:ref,:memberId,:patientName,:beneficiaryId,:providerId,:diagnosis,:careType,:estimate,:creditNeed,:documents,:status,:createdAt,:reviewedAt,:reviewerId,:reviewerName,:decisionNote,:invoice,:aiAssessment,:authorizationRef)', array(
        ':id' => (string) $row['id'], ':ref' => idm_value($row, 'ref', ''), ':memberId' => idm_value($row, 'memberId', null),
        ':patientName' => idm_value($row, 'patientName', null), ':beneficiaryId' => idm_value($row, 'beneficiaryId', null),
        ':providerId' => idm_value($row, 'providerId', null), ':diagnosis' => idm_value($row, 'diagnosis', null),
        ':careType' => idm_value($row, 'careType', null), ':estimate' => idm_num(idm_value($row, 'estimate', 0)),
        ':creditNeed' => idm_value($row, 'creditNeed', false) ? 1 : 0, ':documents' => idm_json(idm_value($row, 'documents', array())),
        ':status' => idm_value($row, 'status', null), ':createdAt' => idm_dt(idm_value($row, 'createdAt', null)),
        ':reviewedAt' => idm_dt(idm_value($row, 'reviewedAt', null)), ':reviewerId' => idm_value($row, 'reviewerId', null),
        ':reviewerName' => idm_value($row, 'reviewerName', null), ':decisionNote' => idm_value($row, 'decisionNote', null),
        ':invoice' => idm_json(idm_value($row, 'invoice', null)),
        ':aiAssessment' => idm_json(idm_value($row, 'aiAssessment', null)), ':authorizationRef' => idm_value($row, 'authorizationRef', null)
      ));
    }

    foreach (idm_array($payload, 'payments') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO provider_payments (id,ref,requestId,providerId,amount,date,method,authorizerId,executorId,status,note) VALUES (:id,:ref,:requestId,:providerId,:amount,:date,:method,:authorizerId,:executorId,:status,:note)', array(
        ':id' => (string) $row['id'], ':ref' => idm_value($row, 'ref', ''), ':requestId' => idm_value($row, 'requestId', null),
        ':providerId' => idm_value($row, 'providerId', null), ':amount' => idm_num(idm_value($row, 'amount', 0)),
        ':date' => idm_dt(idm_value($row, 'date', null)), ':method' => idm_value($row, 'method', null),
        ':authorizerId' => idm_value($row, 'authorizerId', null), ':executorId' => idm_value($row, 'executorId', null),
        ':status' => idm_value($row, 'status', null), ':note' => idm_value($row, 'note', null)
      ));
    }

    foreach (idm_array($payload, 'notifications') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO notifications (id,userId,title,body,date,isRead,type) VALUES (:id,:userId,:title,:body,:date,:isRead,:type)', array(
        ':id' => (string) $row['id'], ':userId' => idm_value($row, 'userId', ''), ':title' => idm_value($row, 'title', null),
        ':body' => idm_value($row, 'body', null), ':date' => idm_dt(idm_value($row, 'date', null)),
        ':isRead' => idm_value($row, 'read', false) ? 1 : 0, ':type' => idm_value($row, 'type', null)
      ));
    }

    foreach (idm_array($payload, 'audit') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO audit_log (id,ref,actor,action,detail,date) VALUES (:id,:ref,:actor,:action,:detail,:date)', array(
        ':id' => (string) $row['id'], ':ref' => idm_value($row, 'ref', ''), ':actor' => idm_value($row, 'actor', null),
        ':action' => idm_value($row, 'action', null), ':detail' => idm_value($row, 'detail', null),
        ':date' => idm_dt(idm_value($row, 'date', null))
      ));
    }

    $rules = idm_value($payload, 'rules', array());
    if (!is_array($rules)) $rules = array();
    $run('INSERT INTO rules (id,ceilings,waitingDays,exclusions,directPayment,diasporaFees,exchangeRate) VALUES (1,:ceilings,:waitingDays,:exclusions,:directPayment,:diasporaFees,:exchangeRate)', array(
      ':ceilings' => idm_json(idm_value($rules, 'ceilings', array())),
      ':waitingDays' => idm_num(idm_value($rules, 'waitingDays', 0)),
      ':exclusions' => idm_json(idm_value($rules, 'exclusions', array())),
      ':directPayment' => idm_value($rules, 'directPayment', true) ? 1 : 0,
      ':diasporaFees' => idm_num(idm_value($rules, 'diasporaFees', 0)),
      ':exchangeRate' => idm_num(idm_value($rules, 'exchangeRate', 0))
    ));

    foreach (idm_array($payload, 'paymentSessions') as $row) {
      if (!is_array($row) || !isset($row['id'])) continue;
      $run('INSERT INTO payment_sessions (id,ref,kind,provider,status,amount,currency,total,fees,rate,netAmount,premiumApplied,planId,userId,memberId,customer,description,metadata,createdAt,paidAt,expiresAt,checkoutUrl,providerRef,sandbox,local) VALUES (:id,:ref,:kind,:provider,:status,:amount,:currency,:total,:fees,:rate,:netAmount,:premiumApplied,:planId,:userId,:memberId,:customer,:description,:metadata,:createdAt,:paidAt,:expiresAt,:checkoutUrl,:providerRef,:sandbox,:local)', array(
        ':id' => (string) $row['id'], ':ref' => idm_value($row, 'ref', ''), ':kind' => idm_value($row, 'kind', 'contribution'),
        ':provider' => idm_value($row, 'provider', 'sandbox'), ':status' => idm_value($row, 'status', 'pending'),
        ':amount' => idm_num(idm_value($row, 'amount', 0)), ':currency' => idm_value($row, 'currency', 'XAF'),
        ':total' => idm_num(idm_value($row, 'total', 0)), ':fees' => idm_num(idm_value($row, 'fees', 0)),
        ':rate' => idm_num(idm_value($row, 'rate', 0)), ':netAmount' => idm_num(idm_value($row, 'netAmount', 0)),
        ':premiumApplied' => idm_value($row, 'premiumApplied', false) ? 1 : 0,
        ':planId' => idm_value($row, 'planId', null), ':userId' => idm_value($row, 'userId', null),
        ':memberId' => idm_value($row, 'memberId', null), ':customer' => idm_json(idm_value($row, 'customer', array())),
        ':description' => idm_value($row, 'description', null), ':metadata' => idm_json(idm_value($row, 'metadata', array())),
        ':createdAt' => idm_dt(idm_value($row, 'createdAt', null)), ':paidAt' => idm_dt(idm_value($row, 'paidAt', null)),
        ':expiresAt' => idm_dt(idm_value($row, 'expiresAt', null)), ':checkoutUrl' => idm_value($row, 'checkoutUrl', null),
        ':providerRef' => idm_value($row, 'providerRef', null), ':sandbox' => idm_value($row, 'sandbox', false) ? 1 : 0,
        ':local' => idm_value($row, 'local', false) ? 1 : 0
      ));
    }

    foreach (idm_array($payload, 'subscriptions') as $list) {
      if (!is_array($list)) continue;
      foreach ($list as $row) {
        if (!is_array($row) || !isset($row['id'])) continue;
        $run('INSERT INTO subscriptions (id,userId,planId,planName,status,startedAt,expiresAt,sessionId,amount,currency) VALUES (:id,:userId,:planId,:planName,:status,:startedAt,:expiresAt,:sessionId,:amount,:currency)', array(
          ':id' => (string) $row['id'], ':userId' => idm_value($row, 'userId', ''), ':planId' => idm_value($row, 'planId', null),
          ':planName' => idm_value($row, 'planName', null), ':status' => idm_value($row, 'status', null),
          ':startedAt' => idm_dt(idm_value($row, 'startedAt', null)), ':expiresAt' => idm_dt(idm_value($row, 'expiresAt', null)),
          ':sessionId' => idm_value($row, 'sessionId', null), ':amount' => idm_num(idm_value($row, 'amount', 0)),
          ':currency' => idm_value($row, 'currency', null)
        ));
      }
    }

    foreach (idm_array($payload, 'webhookEvents') as $row) {
      if (!is_array($row)) continue;
      $run('INSERT INTO webhook_events (provider,event,receivedAt,rawLength) VALUES (:provider,:event,:receivedAt,:rawLength)', array(
        ':provider' => idm_value($row, 'provider', null), ':event' => idm_json(idm_value($row, 'event', null)),
        ':receivedAt' => idm_dt(idm_value($row, 'receivedAt', null)), ':rawLength' => idm_num(idm_value($row, 'rawLength', 0))
      ));
    }

    $pdo->commit();
  } catch (Exception $e) {
    $pdo->rollBack();
    throw $e;
  }
}

/* ---------------------------------------------------------------------------
   Journal de traçabilité (append-only) des décisions IA.
   seq / prev_hash / hash / created_at sont toujours déterminés par le serveur.
   --------------------------------------------------------------------------- */

function idm_trace_row($row) {
  if (!$row) return null;
  $payload = json_decode($row['payload'], true);
  return array(
    'seq' => (int) $row['seq'],
    'chainId' => $row['chain_id'],
    'eventId' => $row['event_id'],
    'requestId' => $row['request_id'],
    'eventType' => $row['event_type'],
    'actorId' => $row['actor_id'],
    'actorName' => $row['actor_name'],
    'actorRole' => $row['actor_role'],
    'payload' => is_array($payload) ? $payload : array(),
    'prevHash' => $row['prev_hash'],
    'hash' => $row['hash'],
    'createdAt' => $row['created_at']
  );
}

function idm_trace_head($pdo = null) {
  if (!$pdo) $pdo = idm_db();
  $stmt = $pdo->prepare("SELECT chain_id, seq, hash, updated_at FROM trace_chain_head WHERE chain_id = 'idimeps-main' LIMIT 1");
  $stmt->execute();
  $row = $stmt->fetch();
  if (!$row) return null;
  return array(
    'chainId' => $row['chain_id'],
    'seq' => (int) $row['seq'],
    'hash' => $row['hash'],
    'updatedAt' => $row['updated_at']
  );
}

/* Ajout idempotent : un event_id déjà présent renvoie l’événement existant. */
function idm_trace_append($event) {
  if (!is_array($event)) return array('ok' => false, 'error' => 'Événement de traçabilité invalide');

  $eventId = idm_value($event, 'event_id', idm_value($event, 'eventId', null));
  $eventId = is_scalar($eventId) ? trim((string) $eventId) : '';
  if ($eventId === '') return array('ok' => false, 'error' => 'Identifiant d’événement requis');
  $eventId = substr($eventId, 0, 120);

  $eventType = idm_value($event, 'event_type', idm_value($event, 'eventType', null));
  $eventType = is_scalar($eventType) ? trim((string) $eventType) : '';
  if ($eventType === '') return array('ok' => false, 'error' => 'Type d’événement requis');
  $eventType = substr($eventType, 0, 60);

  $chainId = idm_value($event, 'chain_id', idm_value($event, 'chainId', 'idimeps-main'));
  $chainId = is_scalar($chainId) ? trim((string) $chainId) : '';
  if ($chainId === '') $chainId = 'idimeps-main';
  $chainId = substr($chainId, 0, 60);

  $requestId = idm_value($event, 'request_id', idm_value($event, 'requestId', null));
  $requestId = is_scalar($requestId) ? substr(trim((string) $requestId), 0, 120) : '';
  $actorId = idm_value($event, 'actor_id', idm_value($event, 'actorId', null));
  $actorId = is_scalar($actorId) ? substr(trim((string) $actorId), 0, 60) : '';
  $actorName = idm_value($event, 'actor_name', idm_value($event, 'actorName', null));
  $actorName = is_scalar($actorName) ? substr(trim((string) $actorName), 0, 150) : '';
  $actorRole = idm_value($event, 'actor_role', idm_value($event, 'actorRole', null));
  $actorRole = is_scalar($actorRole) ? substr(trim((string) $actorRole), 0, 60) : '';

  // Valeurs client ignorées : seq, prev_hash, hash, created_at.
  $payloadJson = idm_canonical_json(idm_trace_redact(idm_value($event, 'payload', array())));

  $pdo = idm_db();
  try {
    $pdo->beginTransaction();

    $stmt = $pdo->prepare('INSERT IGNORE INTO trace_chain_head (chain_id, seq, hash) VALUES (:c, 0, NULL)');
    $stmt->execute(array(':c' => $chainId));

    $stmt = $pdo->prepare('SELECT seq, hash FROM trace_chain_head WHERE chain_id = :c FOR UPDATE');
    $stmt->execute(array(':c' => $chainId));
    $head = $stmt->fetch();
    if (!$head) throw new Exception('Tête de chaîne de traçabilité introuvable');

    $stmt = $pdo->prepare('SELECT * FROM trace_events WHERE event_id = :e LIMIT 1');
    $stmt->execute(array(':e' => $eventId));
    $existing = $stmt->fetch();
    if ($existing) {
      $pdo->commit();
      return array('ok' => true, 'duplicate' => true, 'event' => idm_trace_row($existing));
    }

    $seq = (int) $head['seq'] + 1;
    $prevHash = $head['hash'];
    $createdAt = date('Y-m-d H:i:s');
    $hash = idm_trace_hash($chainId, $seq, $eventId, $requestId, $eventType, $actorId, $payloadJson, $prevHash, $createdAt);

    $stmt = $pdo->prepare('INSERT INTO trace_events (chain_id,seq,event_id,request_id,event_type,actor_id,actor_name,actor_role,payload,prev_hash,hash,created_at) VALUES (:chainId,:seq,:eventId,:requestId,:eventType,:actorId,:actorName,:actorRole,:payload,:prevHash,:hash,:createdAt)');
    $stmt->execute(array(
      ':chainId' => $chainId, ':seq' => $seq, ':eventId' => $eventId,
      ':requestId' => $requestId === '' ? null : $requestId,
      ':eventType' => $eventType,
      ':actorId' => $actorId === '' ? null : $actorId,
      ':actorName' => $actorName === '' ? null : $actorName,
      ':actorRole' => $actorRole === '' ? null : $actorRole,
      ':payload' => $payloadJson,
      ':prevHash' => $prevHash,
      ':hash' => $hash,
      ':createdAt' => $createdAt
    ));

    $stmt = $pdo->prepare('UPDATE trace_chain_head SET seq = :seq, hash = :hash, updated_at = CURRENT_TIMESTAMP WHERE chain_id = :chainId');
    $stmt->execute(array(':seq' => $seq, ':hash' => $hash, ':chainId' => $chainId));
    $pdo->commit();
  } catch (Exception $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    try {
      $stmt = $pdo->prepare('SELECT * FROM trace_events WHERE event_id = :e LIMIT 1');
      $stmt->execute(array(':e' => $eventId));
      $existing = $stmt->fetch();
      if ($existing) return array('ok' => true, 'duplicate' => true, 'event' => idm_trace_row($existing));
    } catch (Exception $ignored) {}
    return array('ok' => false, 'error' => 'Ajout à la chaîne de traçabilité impossible : ' . $e->getMessage());
  }

  $stmt = $pdo->prepare('SELECT * FROM trace_events WHERE event_id = :e LIMIT 1');
  $stmt->execute(array(':e' => $eventId));
  return array('ok' => true, 'duplicate' => false, 'event' => idm_trace_row($stmt->fetch()));
}

/* Événements d’une demande (du plus ancien au plus récent) ou derniers événements. */
function idm_trace_list($requestId, $limit) {
  $limit = (int) $limit;
  if ($limit < 1) $limit = 50;
  if ($limit > 200) $limit = 200;
  $requestId = is_scalar($requestId) ? trim((string) $requestId) : '';

  $pdo = idm_db();
  if ($requestId !== '') {
    $stmt = $pdo->prepare('SELECT * FROM trace_events WHERE request_id = :r ORDER BY seq ASC LIMIT ' . $limit);
    $stmt->execute(array(':r' => $requestId));
  } else {
    $stmt = $pdo->query('SELECT * FROM trace_events ORDER BY seq DESC LIMIT ' . $limit);
  }

  $events = array();
  while ($row = $stmt->fetch()) $events[] = idm_trace_row($row);
  return array('ok' => true, 'events' => $events, 'count' => count($events), 'head' => idm_trace_head($pdo));
}

/* Recalcule toute la chaîne depuis la séquence 1 et la compare à la tête. */
function idm_trace_verify($pdo) {
  if (!$pdo) $pdo = idm_db();
  $chainId = 'idimeps-main';
  $stmt = $pdo->prepare("SELECT chain_id, seq, hash FROM trace_chain_head WHERE chain_id = 'idimeps-main' LIMIT 1");
  $stmt->execute();
  $head = $stmt->fetch();
  if (!$head) {
    return array('ok' => false, 'valid' => false, 'checked' => 0, 'lastSeq' => 0,
      'chainId' => $chainId, 'error' => 'Chaîne de traçabilité introuvable');
  }

  $stmt = $pdo->prepare('SELECT * FROM trace_events WHERE chain_id = :c ORDER BY seq ASC');
  $stmt->execute(array(':c' => $chainId));

  $prevHash = null;
  $checked = 0;
  $lastSeq = 0;
  while ($row = $stmt->fetch()) {
    $seq = (int) $row['seq'];
    if ($seq !== $checked + 1) {
      return array('ok' => false, 'valid' => false, 'checked' => $checked, 'lastSeq' => $lastSeq,
        'chainId' => $chainId, 'error' => 'Séquence de traçabilité discontinue à ' . $seq);
    }
    $decoded = json_decode($row['payload'], true);
    $payloadJson = idm_canonical_json(is_array($decoded) ? $decoded : array());
    $expected = idm_trace_hash($chainId, $seq, $row['event_id'], (string) $row['request_id'],
      $row['event_type'], (string) $row['actor_id'], $payloadJson, $prevHash, $row['created_at']);
    if ($expected !== $row['hash'] || $row['prev_hash'] !== $prevHash) {
      return array('ok' => false, 'valid' => false, 'checked' => $checked, 'lastSeq' => $lastSeq,
        'chainId' => $chainId, 'error' => 'Chaîne de traçabilité altérée à la séquence ' . $seq);
    }
    $prevHash = $row['hash'];
    $checked++;
    $lastSeq = $seq;
  }

  if ((int) $head['seq'] !== $lastSeq || $head['hash'] !== $prevHash) {
    return array('ok' => false, 'valid' => false, 'checked' => $checked, 'lastSeq' => $lastSeq,
      'chainId' => $chainId, 'headSeq' => (int) $head['seq'],
      'error' => 'La tête de chaîne ne correspond pas aux événements enregistrés');
  }

  return array('ok' => true, 'valid' => true, 'checked' => $checked, 'lastSeq' => $lastSeq,
    'chainId' => $chainId, 'headSeq' => (int) $head['seq']);
}
