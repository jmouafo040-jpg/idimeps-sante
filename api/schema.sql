-- IDIMEPS-Santé — Schéma MySQL pour WampServer
-- Base : idimeps_sante / Utilisateur : idimeps_user / Mot de passe : idimeps2026

CREATE DATABASE IF NOT EXISTS idimeps_sante
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'idimeps_user'@'localhost' IDENTIFIED BY 'idimeps2026';
GRANT ALL PRIVILEGES ON idimeps_sante.* TO 'idimeps_user'@'localhost';
FLUSH PRIVILEGES;

USE idimeps_sante;

-- Document source utilisé par l’application. Les tables ci-dessous en sont
-- une projection relationnelle consultable dans phpMyAdmin.
CREATE TABLE IF NOT EXISTS app_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  payload JSON NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO app_state (id, payload)
  VALUES (1, JSON_OBJECT('version', 1, 'users', JSON_ARRAY(), 'members', JSON_ARRAY(),
    'providers', JSON_ARRAY(), 'contributions', JSON_ARRAY(), 'requests', JSON_ARRAY(),
    'payments', JSON_ARRAY(), 'notifications', JSON_ARRAY(), 'audit', JSON_ARRAY(),
    'rules', JSON_OBJECT(), 'paymentSessions', JSON_OBJECT(), 'subscriptions', JSON_OBJECT(),
    'webhookEvents', JSON_ARRAY(), 'paymentCounters', JSON_OBJECT('session', 0)))
  ON DUPLICATE KEY UPDATE id = id;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(30) NOT NULL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password VARCHAR(100) NOT NULL,
  role VARCHAR(30) NOT NULL,
  memberId VARCHAR(30) NULL,
  providerId VARCHAR(30) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS members (
  id VARCHAR(30) NOT NULL PRIMARY KEY,
  matricule VARCHAR(40) NOT NULL,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(40) NULL,
  email VARCHAR(190) NULL,
  locality VARCHAR(100) NULL,
  country VARCHAR(100) NULL,
  role VARCHAR(30) NOT NULL,
  status VARCHAR(30) NOT NULL,
  plan VARCHAR(50) NULL,
  joinedAt DATETIME NULL,
  wallet DECIMAL(15,2) NOT NULL DEFAULT 0,
  color VARCHAR(20) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS beneficiaries (
  memberId VARCHAR(30) NOT NULL,
  id VARCHAR(30) NOT NULL,
  name VARCHAR(150) NOT NULL,
  relation VARCHAR(80) NULL,
  age INT NULL,
  home TINYINT(1) NOT NULL DEFAULT 0,
  linkedMember VARCHAR(30) NULL,
  PRIMARY KEY (memberId, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS providers (
  id VARCHAR(30) NOT NULL PRIMARY KEY,
  name VARCHAR(180) NOT NULL,
  type VARCHAR(80) NULL,
  locality VARCHAR(100) NULL,
  contact VARCHAR(80) NULL,
  email VARCHAR(190) NULL,
  status VARCHAR(30) NULL,
  since DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contributions (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  ref VARCHAR(40) NOT NULL,
  payerId VARCHAR(30) NULL,
  payerName VARCHAR(150) NULL,
  beneficiaryId VARCHAR(30) NULL,
  beneficiaryName VARCHAR(150) NULL,
  receiverMemberId VARCHAR(30) NULL,
  amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  currency VARCHAR(10) NOT NULL DEFAULT 'XAF',
  fees DECIMAL(15,2) NOT NULL DEFAULT 0,
  received DECIMAL(15,2) NOT NULL DEFAULT 0,
  method VARCHAR(120) NULL,
  type VARCHAR(40) NULL,
  date DATETIME NULL,
  status VARCHAR(30) NULL,
  note TEXT NULL,
  paymentSessionId VARCHAR(40) NULL,
  paymentRef VARCHAR(40) NULL,
  INDEX idx_contrib_ref (ref),
  INDEX idx_contrib_receiver (receiverMemberId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS care_requests (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  ref VARCHAR(40) NOT NULL,
  memberId VARCHAR(30) NULL,
  patientName VARCHAR(150) NULL,
  beneficiaryId VARCHAR(30) NULL,
  providerId VARCHAR(30) NULL,
  diagnosis VARCHAR(255) NULL,
  careType VARCHAR(80) NULL,
  estimate DECIMAL(15,2) NOT NULL DEFAULT 0,
  creditNeed TINYINT(1) NOT NULL DEFAULT 0,
  documents JSON NULL,
  status VARCHAR(30) NULL,
  createdAt DATETIME NULL,
  reviewedAt DATETIME NULL,
  reviewerId VARCHAR(30) NULL,
  reviewerName VARCHAR(150) NULL,
  decisionNote TEXT NULL,
  invoice JSON NULL,
  aiAssessment JSON NULL,
  authorizationRef VARCHAR(50) NULL,
  INDEX idx_request_status (status),
  INDEX idx_request_member (memberId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Migration idempotente pour une base déjà existante (MySQL 8 n’a pas ADD COLUMN IF NOT EXISTS).
SET @idm_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'care_requests' AND COLUMN_NAME = 'aiAssessment'
);
SET @idm_sql := IF(@idm_col = 0,
  'ALTER TABLE care_requests ADD COLUMN aiAssessment JSON NULL AFTER invoice',
  'SELECT 1');
PREPARE idm_stmt FROM @idm_sql;
EXECUTE idm_stmt;
DEALLOCATE PREPARE idm_stmt;

CREATE TABLE IF NOT EXISTS provider_payments (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  ref VARCHAR(40) NOT NULL,
  requestId VARCHAR(40) NULL,
  providerId VARCHAR(30) NULL,
  amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  date DATETIME NULL,
  method VARCHAR(80) NULL,
  authorizerId VARCHAR(30) NULL,
  executorId VARCHAR(30) NULL,
  status VARCHAR(30) NULL,
  note TEXT NULL,
  INDEX idx_provider_payment_ref (ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  userId VARCHAR(30) NOT NULL,
  title VARCHAR(180) NULL,
  body TEXT NULL,
  date DATETIME NULL,
  isRead TINYINT(1) NOT NULL DEFAULT 0,
  type VARCHAR(40) NULL,
  INDEX idx_notification_user (userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_log (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  ref VARCHAR(40) NOT NULL,
  actor VARCHAR(150) NULL,
  action VARCHAR(180) NULL,
  detail TEXT NULL,
  date DATETIME NULL,
  INDEX idx_audit_ref (ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rules (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  ceilings JSON NULL,
  waitingDays INT NOT NULL DEFAULT 0,
  exclusions JSON NULL,
  directPayment TINYINT(1) NOT NULL DEFAULT 1,
  diasporaFees DECIMAL(5,2) NOT NULL DEFAULT 0,
  exchangeRate DECIMAL(12,2) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payment_sessions (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  ref VARCHAR(40) NOT NULL,
  kind VARCHAR(30) NOT NULL,
  provider VARCHAR(40) NOT NULL,
  status VARCHAR(30) NOT NULL,
  amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  currency VARCHAR(10) NOT NULL DEFAULT 'XAF',
  total DECIMAL(15,2) NOT NULL DEFAULT 0,
  fees DECIMAL(15,2) NOT NULL DEFAULT 0,
  rate DECIMAL(8,5) NOT NULL DEFAULT 0,
  netAmount DECIMAL(15,2) NOT NULL DEFAULT 0,
  premiumApplied TINYINT(1) NOT NULL DEFAULT 0,
  planId VARCHAR(60) NULL,
  userId VARCHAR(30) NULL,
  memberId VARCHAR(30) NULL,
  customer JSON NULL,
  description TEXT NULL,
  metadata JSON NULL,
  createdAt DATETIME NULL,
  paidAt DATETIME NULL,
  expiresAt DATETIME NULL,
  checkoutUrl TEXT NULL,
  providerRef VARCHAR(100) NULL,
  sandbox TINYINT(1) NOT NULL DEFAULT 0,
  local TINYINT(1) NOT NULL DEFAULT 0,
  INDEX idx_session_ref (ref),
  INDEX idx_session_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS subscriptions (
  id VARCHAR(40) NOT NULL PRIMARY KEY,
  userId VARCHAR(30) NOT NULL,
  planId VARCHAR(60) NULL,
  planName VARCHAR(120) NULL,
  status VARCHAR(30) NULL,
  startedAt DATETIME NULL,
  expiresAt DATETIME NULL,
  sessionId VARCHAR(40) NULL,
  amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  currency VARCHAR(10) NULL,
  INDEX idx_subscription_user (userId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS webhook_events (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  provider VARCHAR(40) NULL,
  event JSON NULL,
  receivedAt DATETIME NULL,
  rawLength INT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Journal de traçabilité des décisions IA : tables append-only.
-- Elles ne font PAS partie de la projection reconstruite par idm_rebuild().
CREATE TABLE IF NOT EXISTS trace_chain_head (
  chain_id VARCHAR(60) NOT NULL PRIMARY KEY,
  seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
  hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS trace_events (
  seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  chain_id VARCHAR(60) NOT NULL,
  event_id VARCHAR(120) NOT NULL UNIQUE,
  request_id VARCHAR(120) NULL,
  event_type VARCHAR(60) NOT NULL,
  actor_id VARCHAR(60) NULL,
  actor_name VARCHAR(150) NULL,
  actor_role VARCHAR(60) NULL,
  payload JSON NULL,
  prev_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_trace_chain_seq (chain_id, seq),
  INDEX idx_trace_request (request_id, seq),
  INDEX idx_trace_type (event_type),
  INDEX idx_trace_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO trace_chain_head (chain_id, seq, hash) VALUES ('idimeps-main', 0, NULL)
  ON DUPLICATE KEY UPDATE chain_id = chain_id;
