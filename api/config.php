<?php
/* IDIMEPS-Santé — Configuration MySQL locale (WampServer) */

if (!defined('IDM_DB_HOST')) define('IDM_DB_HOST', getenv('IDM_DB_HOST') ?: '127.0.0.1');
if (!defined('IDM_DB_NAME')) define('IDM_DB_NAME', getenv('IDM_DB_NAME') ?: 'idimeps_sante');
if (!defined('IDM_DB_USER')) define('IDM_DB_USER', getenv('IDM_DB_USER') ?: 'idimeps_user');
/* Aucun mot de passe codé en dur : défini via l'environnement (voir .env.example). */
if (!defined('IDM_DB_PASS')) define('IDM_DB_PASS', getenv('IDM_DB_PASS') !== false ? getenv('IDM_DB_PASS') : '');

define('IDM_DB_DSN', 'mysql:host=' . IDM_DB_HOST . ';dbname=' . IDM_DB_NAME . ';charset=utf8mb4');
