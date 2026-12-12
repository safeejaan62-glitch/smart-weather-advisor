<?php
declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

try {
    $pdo = database();
    $action = (string) ($_GET['action'] ?? '');
    $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));

    if ($action === 'session' && $method === 'GET') {
        startAppSession();
        $adminId = $_SESSION['admin_id'] ?? null;
        $email = $_SESSION['admin_email'] ?? null;
        jsonResponse([
            'authenticated' => is_int($adminId) && is_string($email),
            'user' => is_string($email) ? ['email' => $email] : null,
            'csrfToken' => $_SESSION['csrf'],
        ]);
    }

    startAppSession();
    if ($method !== 'GET') {
        requireCsrf();
    }

    if ($action === 'login' && $method === 'POST') {
        if (limitExceeded($pdo, 'login_attempts', 900, 8)) {
            jsonResponse(['error' => 'Too many sign-in attempts. Please wait 15 minutes before trying again.'], 429);
        }
        $input = requestJson();
        $email = strtolower(trim((string) ($input['email'] ?? '')));
        $password = (string) ($input['password'] ?? '');
        if (strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($password) > 1024) {
            recordAttempt($pdo, 'login_attempts');
            jsonResponse(['error' => 'Email or password is incorrect.'], 401);
        }
        $query = $pdo->prepare('SELECT id, email, password_hash FROM admins WHERE email = :email');
        $query->execute(['email' => $email]);
        $admin = $query->fetch();
        if (!is_array($admin) || !password_verify($password, $admin['password_hash'])) {
            recordAttempt($pdo, 'login_attempts');
            jsonResponse(['error' => 'Email or password is incorrect.'], 401);
        }
        if (password_needs_rehash($admin['password_hash'], PASSWORD_DEFAULT)) {
            $update = $pdo->prepare('UPDATE admins SET password_hash = :hash WHERE id = :id');
            $update->execute(['hash' => password_hash($password, PASSWORD_DEFAULT), 'id' => $admin['id']]);
        }
        session_regenerate_id(true);
        $_SESSION['admin_id'] = (int) $admin['id'];
        $_SESSION['admin_email'] = (string) $admin['email'];
        $_SESSION['remembered'] = !empty($input['remember']);
        $_SESSION['last_activity'] = time();
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
        if (!empty($input['remember'])) {
            setcookie(session_name(), session_id(), [
                'expires' => time() + 60 * 60 * 24 * 30,
                'path' => '/',
                'secure' => session_get_cookie_params()['secure'],
                'httponly' => true,
                'samesite' => 'Lax',
            ]);
        }
        $pdo->prepare('DELETE FROM login_attempts WHERE ip_hash = :hash')->execute(['hash' => clientIpHash()]);
        jsonResponse(['ok' => true, 'user' => ['email' => $admin['email']], 'csrfToken' => $_SESSION['csrf']]);
    }

    if ($action === 'logout' && $method === 'POST') {
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(session_name(), '', [
                'expires' => time() - 42000,
                'path' => $params['path'],
                'domain' => $params['domain'],
                'secure' => $params['secure'],
                'httponly' => $params['httponly'],
                'samesite' => $params['samesite'] ?? 'Lax',
            ]);
        }
        session_destroy();
        jsonResponse(['ok' => true]);
    }

    if ($action === 'fields' && $method === 'GET') {
        $adminId = requireAdmin();
        $query = $pdo->prepare('SELECT id, name, location, latitude, longitude, created_at FROM fields WHERE admin_id = :admin_id ORDER BY id DESC');
        $query->execute(['admin_id' => $adminId]);
        jsonResponse(['fields' => $query->fetchAll()]);
    }

    if ($action === 'fields' && $method === 'POST') {
        $adminId = requireAdmin();
        $input = requestJson();
        $name = trim((string) ($input['name'] ?? ''));
        $location = trim((string) ($input['location'] ?? ''));
        $latitude = filter_var($input['latitude'] ?? null, FILTER_VALIDATE_FLOAT);
        $longitude = filter_var($input['longitude'] ?? null, FILTER_VALIDATE_FLOAT);
        if ($name === '' || mb_strlen($name) > 80 || $location === '' || mb_strlen($location) > 160
            || $latitude === false || $longitude === false
            || $latitude < -90 || $latitude > 90 || $longitude < -180 || $longitude > 180) {
            jsonResponse(['error' => 'Enter a field name and a valid location.'], 422);
        }
        $id = filter_var($input['id'] ?? null, FILTER_VALIDATE_INT);
        if ($id !== false && $id !== null) {
            $update = $pdo->prepare('UPDATE fields SET name = :name, location = :location, latitude = :latitude, longitude = :longitude, updated_at = CURRENT_TIMESTAMP WHERE id = :id AND admin_id = :admin_id');
            $update->execute(['name' => $name, 'location' => $location, 'latitude' => $latitude, 'longitude' => $longitude, 'id' => $id, 'admin_id' => $adminId]);
            if ($update->rowCount() === 0) {
                $exists = $pdo->prepare('SELECT 1 FROM fields WHERE id = :id AND admin_id = :admin_id');
                $exists->execute(['id' => $id, 'admin_id' => $adminId]);
                if (!$exists->fetchColumn()) {
                    jsonResponse(['error' => 'That field could not be found.'], 404);
                }
            }
        } else {
            $insert = $pdo->prepare('INSERT INTO fields (admin_id, name, location, latitude, longitude) VALUES (:admin_id, :name, :location, :latitude, :longitude)');
            $insert->execute(['admin_id' => $adminId, 'name' => $name, 'location' => $location, 'latitude' => $latitude, 'longitude' => $longitude]);
            $id = (int) $pdo->lastInsertId();
        }
        $query = $pdo->prepare('SELECT id, name, location, latitude, longitude, created_at FROM fields WHERE id = :id AND admin_id = :admin_id');
        $query->execute(['id' => $id, 'admin_id' => $adminId]);
        jsonResponse(['field' => $query->fetch()], $input['id'] ?? null ? 200 : 201);
    }

    if ($action === 'fields' && $method === 'DELETE') {
        $adminId = requireAdmin();
        $id = filter_var($_GET['id'] ?? null, FILTER_VALIDATE_INT);
        if (!$id || $id < 1) {
            jsonResponse(['error' => 'A valid field ID is required.'], 400);
        }
        $delete = $pdo->prepare('DELETE FROM fields WHERE id = :id AND admin_id = :admin_id');
        $delete->execute(['id' => $id, 'admin_id' => $adminId]);
        if ($delete->rowCount() < 1) {
            jsonResponse(['error' => 'That field could not be found.'], 404);
        }
        jsonResponse(['ok' => true]);
    }

    if ($action === 'contact' && $method === 'POST') {
        if (limitExceeded($pdo, 'contact_attempts', 86400, 5)) {
            jsonResponse(['error' => 'Please wait before sending another message.'], 429);
        }
        $input = requestJson();
        $name = trim((string) ($input['name'] ?? ''));
        $email = trim((string) ($input['email'] ?? ''));
        $message = trim((string) ($input['message'] ?? ''));
        if ($name === '' || mb_strlen($name) > 100 || !filter_var($email, FILTER_VALIDATE_EMAIL)
            || strlen($email) > 254 || $message === '' || mb_strlen($message) > 3000) {
            jsonResponse(['error' => 'Please check your name, email, and message.'], 422);
        }
        $insert = $pdo->prepare('INSERT INTO contact_messages (name, email, message) VALUES (:name, :email, :message)');
        $insert->execute(['name' => $name, 'email' => $email, 'message' => $message]);
        recordAttempt($pdo, 'contact_attempts');
        jsonResponse(['ok' => true, 'message' => 'Thanks — your message has been received.']);
    }

    jsonResponse(['error' => 'This API endpoint was not found.'], 404);
} catch (Throwable $error) {
    error_log('Fieldwise API error: ' . $error->getMessage());
    jsonResponse(['error' => 'The service could not complete that request. Please try again.'], 500);
}
