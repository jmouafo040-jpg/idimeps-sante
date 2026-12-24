<?php
/* Répare les textes doublement encodés (UTF-8 -> CP850 -> UTF-8) dans les
 * tables applicatives NON-TRACE. La trace est append-only et n'est jamais
 * modifiée par ce script. */
require_once __DIR__ . '/../api/app-db.php';

function idm_repair_text($value) {
  if (!is_string($value) || $value === '') return $value;
  $candidate = @iconv('UTF-8', 'CP850', $value);
  if ($candidate === false || $candidate === '') return $value;
  /* Le résultat doit être lui-même un UTF-8 valide et contenir un caractère
   * non-ASCII : on évite ainsi de toucher aux textes déjà corrects. */
  if (!preg_match('//u', $candidate)) return $value;
  if (!preg_match('/[\x80-\xFF]/', $value)) return $value;
  if ($candidate === $value) return $value;
  return $candidate;
}

$pdo = new PDO(IDM_DB_DSN, IDM_DB_USER, IDM_DB_PASS, array(
  PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
  PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
  PDO::ATTR_EMULATE_PREPARES => false,
));

/* Seules les colonnes de noms libres sont concernées dans la démo. */
$targets = array(
  array('users', 'name'),
  array('members', 'name'),
  array('providers', 'name'),
);

/* Source de vérité : le payload JSON de app_state (state.php le lit directement). */
function idm_repair_walk(&$value) {
  if (is_array($value)) {
    foreach ($value as $key => $child) idm_repair_walk($value[$key]);
    return;
  }
  $value = idm_repair_text($value);
}

$payload = idm_payload();
$before = json_encode($payload, JSON_UNESCAPED_UNICODE);
idm_repair_walk($payload);
$after = json_encode($payload, JSON_UNESCAPED_UNICODE);
if ($before !== $after) {
  idm_save_payload($payload); // reconstruit les tables relationnelles, jamais la trace
  echo "fixed app_state.payload\n";
}

foreach ($targets as $target) {
  $table = $target[0];
  $column = $target[1];
  try { $rows = $pdo->query('SELECT id, ' . $column . ' FROM ' . $table)->fetchAll(); }
  catch (PDOException $e) { echo "skip $table.$column: " . $e->getMessage() . "\n"; continue; }
  foreach ($rows as $row) {
    $fixed = idm_repair_text($row[$column]);
    if ($fixed === $row[$column]) continue;
    $stmt = $pdo->prepare('UPDATE ' . $table . ' SET ' . $column . ' = :v WHERE id = :id');
    $stmt->execute(array(':v' => $fixed, ':id' => $row['id']));
    echo "fixed $table id=" . $row['id'] . ": " . $fixed . "\n";
  }
}
echo "Terminé (trace non modifiée).\n";
