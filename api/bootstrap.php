<?php
declare(strict_types=1);

ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

function jsonResponse(array $body, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function database(): PDO
{
    static $pdo;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $dataDirectory = getenv('FIELDWISE_DATA_DIR') ?: dirname(__DIR__) . '/../smart-weather-advisor-data';
    if (!is_dir($dataDirectory) && !mkdir($dataDirectory, 0700, true) && !is_dir($dataDirectory)) {
        throw new RuntimeException('Unable to create the private data directory.');
    }
    $databasePath = rtrim($dataDirectory, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'fieldwise.sqlite';
    $pdo = new PDO('sqlite:' . $databasePath, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    $pdo->exec('PRAGMA foreign_keys = ON');
    $pdo->exec('PRAGMA journal_mode = WAL');
    $pdo->exec('CREATE TABLE IF NOT EXISTS admins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )');
    $pdo->exec('CREATE TABLE IF NOT EXISTS fields (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        location TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS fields_admin_id ON fields(admin_id)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS contact_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )');
    $pdo->exec('CREATE TABLE IF NOT EXISTS login_attempts (
        ip_hash TEXT NOT NULL,
        attempted_at INTEGER NOT NULL
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS login_attempts_time ON login_attempts(ip_hash, attempted_at)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS contact_attempts (
        ip_hash TEXT NOT NULL,
        attempted_at INTEGER NOT NULL
    )');
    return $pdo;
}

function startAppSession(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    session_name('fieldwise_session');
    ini_set('session.gc_maxlifetime', (string) (60 * 60 * 24 * 30));
    session_set_cookie_params([
        'lifetime' => $remember ? 60 * 60 * 24 * 30 : 0,
        'path' => '/',
        'secure' => $https,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    if (!session_start()) {
        throw new RuntimeException('Unable to start a session.');
    }
    if (isset($_SESSION['admin_id'])) {
        $timeout = !empty($_SESSION['remembered']) ? 60 * 60 * 24 * 30 : 60 * 60 * 12;
        if (time() - (int) ($_SESSION['last_activity'] ?? 0) > $timeout) {
            unset($_SESSION['admin_id'], $_SESSION['admin_email'], $_SESSION['remembered'], $_SESSION['last_activity']);
            session_regenerate_id(true);
            $_SESSION['csrf'] = bin2hex(random_bytes(32));
        } else {
            $_SESSION['last_activity'] = time();
        }
    }
    if (!isset($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
}

function requireCsrf(): void
{
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    $expected = $_SESSION['csrf'] ?? '';
    if (!is_string($provided) || !is_string($expected) || $expected === '' || !hash_equals($expected, $provided)) {
        jsonResponse(['error' => 'Your session has expired. Refresh the page and try again.'], 419);
    }
}

function requireAdmin(): int
{
    $adminId = $_SESSION['admin_id'] ?? null;
    if (!is_int($adminId) || $adminId < 1) {
        jsonResponse(['error' => 'Please sign in to continue.'], 401);
    }
    return $adminId;
}

function requestJson(): array
{
    $body = file_get_contents('php://input');
    if (!is_string($body) || strlen($body) > 16000) {
        jsonResponse(['error' => 'The request is too large.'], 413);
    }
    try {
        $decoded = json_decode($body, true, 16, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        jsonResponse(['error' => 'The request body must be valid JSON.'], 400);
    }
    if (!is_array($decoded)) {
        jsonResponse(['error' => 'The request body must be a JSON object.'], 400);
    }
    return $decoded;
}

function clientIpHash(): string
{
    $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    return hash_hmac('sha256', $ip, getenv('FIELDWISE_IP_SALT') ?: 'fieldwise-rate-limit');
}

function limitExceeded(PDO $pdo, string $table, int $window, int $maximum): bool
{
    if (!in_array($table, ['login_attempts', 'contact_attempts'], true)) {
        throw new LogicException('Unsupported rate-limit table.');
    }
    $hash = clientIpHash();
    $cutoff = time() - $window;
    $pdo->prepare("DELETE FROM {$table} WHERE attempted_at < :cutoff")->execute(['cutoff' => $cutoff]);
    $query = $pdo->prepare("SELECT COUNT(*) FROM {$table} WHERE ip_hash = :hash AND attempted_at >= :cutoff");
    $query->execute(['hash' => $hash, 'cutoff' => $cutoff]);
    return (int) $query->fetchColumn() >= $maximum;
}

function recordAttempt(PDO $pdo, string $table): void
{
    if (!in_array($table, ['login_attempts', 'contact_attempts'], true)) {
        throw new LogicException('Unsupported rate-limit table.');
    }
    $pdo->prepare("INSERT INTO {$table} (ip_hash, attempted_at) VALUES (:hash, :time)")
        ->execute(['hash' => clientIpHash(), 'time' => time()]);
}
