<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/bootstrap.php';

$email = trim((string) ($argv[1] ?? readline('Administrator email: ')));
if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 254) {
    fwrite(STDERR, "A valid email address is required.\n");
    exit(1);
}
fwrite(STDOUT, 'Password (minimum 12 characters): ');
if (PHP_OS_FAMILY !== 'Windows' && function_exists('stream_isatty') && stream_isatty(STDIN)) {
    exec('stty -echo', $output, $status);
    if ($status === 0) {
        try {
            $password = rtrim((string) fgets(STDIN), "\r\n");
        } finally {
            exec('stty echo');
            fwrite(STDOUT, "\n");
        }
    } else {
        $password = rtrim((string) fgets(STDIN), "\r\n");
    }
} else {
    $password = rtrim((string) fgets(STDIN), "\r\n");
}
if (strlen($password) < 12 || strlen($password) > 1024) {
    fwrite(STDERR, "Password must be between 12 and 1024 characters.\n");
    exit(1);
}
try {
    $statement = database()->prepare('INSERT INTO admins (email, password_hash) VALUES (:email, :hash)');
    $statement->execute(['email' => strtolower($email), 'hash' => password_hash($password, PASSWORD_DEFAULT)]);
    fwrite(STDOUT, "Administrator account created for {$email}.\n");
} catch (PDOException $error) {
    if (str_contains($error->getMessage(), 'UNIQUE constraint failed')) {
        fwrite(STDERR, "An administrator with that email already exists.\n");
        exit(1);
    }
    throw $error;
}
