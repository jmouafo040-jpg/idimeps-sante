<?php
/* IDIMEPS-Santé — Configuration MySQL locale (WampServer) */

/* Lecture locale de .env (non versionné) : aucun secret codé en dur dans le code. */
function idm_env($key, $default = '') {
  $value = getenv($key);
  if ($value !== false && $value !== '') return $value;
  static $local = null;
  if ($local === null) {
    $local = array();
    $file = dirname(__DIR__) . '/.env';
    if (is_file($file)) {
      foreach (file($file, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#' || strpos($line, '=') === false) continue;
        list($k, $v) = explode('=', $line, 2);
        $local[trim($k)] = trim($v, " \t\r\n\"'");
      }
    }
  }
  return array_key_exists($key, $local) ? $local[$key] : $default;
}

if (!defined('IDM_DB_HOST')) define('IDM_DB_HOST', idm_env('IDM_DB_HOST', '127.0.0.1'));
if (!defined('IDM_DB_NAME')) define('IDM_DB_NAME', idm_env('IDM_DB_NAME', 'idimeps_sante'));
if (!defined('IDM_DB_USER')) define('IDM_DB_USER', idm_env('IDM_DB_USER', 'idimeps_user'));
if (!defined('IDM_DB_PASS')) define('IDM_DB_PASS', idm_env('IDM_DB_PASS', ''));

define('IDM_DB_DSN', 'mysql:host=' . IDM_DB_HOST . ';dbname=' . IDM_DB_NAME . ';charset=utf8mb4');
