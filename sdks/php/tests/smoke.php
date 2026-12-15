<?php
declare(strict_types=1);

require __DIR__ . '/../src/Runtime.php';
require __DIR__ . '/../src/Operations.php';
require __DIR__ . '/../src/Client.php';

use DdotMail\Client;
use DdotMail\DdotMailException;

$failures = 0;
function check(string $name, bool $ok): void
{
    global $failures;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    if (!$ok) {
        $failures++;
    }
}

$seen = [];
$replies = [];
$transport = function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$seen, &$replies): array {
    $seen[] = [$method, $url, $headers, $body];
    $r = array_shift($replies) ?? [200, ['data' => new stdClass()]];
    return [$r[0], $r[2] ?? [], json_encode($r[1])];
};
$c = new Client('ddm_test', 'http://api.test/', 5.0, 2, $transport);

$replies = [[202, ['data' => ['id' => 'm1']]]];
$r = $c->sendEmail(['from' => 'a@b.dev', 'to' => ['c@d.com'], 'subject' => 's', 'text' => 't']);
check('send returns data', $r['data']['id'] === 'm1');
check('send url and auth', $seen[0][0] === 'POST' && $seen[0][1] === 'http://api.test/v1/emails' && $seen[0][2]['authorization'] === 'Bearer ddm_test');
check('send has idempotency key', !empty($seen[0][2]['idempotency-key']));
check('send body is json', json_decode($seen[0][3], true)['to'] === ['c@d.com']);

$seen = [];
$replies = [[503, []], [202, ['data' => ['id' => 'm2']]]];
$c->sendEmail(['from' => 'a@b.dev', 'to' => ['c@d.com'], 'text' => 't'], 'k1');
check('retry keeps the same key', count($seen) === 2 && $seen[0][2]['idempotency-key'] === 'k1' && $seen[1][2]['idempotency-key'] === 'k1');

$seen = [];
$replies = [[500, []], [200, []]];
try {
    $c->createDomain(['name' => 'acme.dev']);
    check('create not retried', false);
} catch (DdotMailException $e) {
    check('create not retried', count($seen) === 1 && $e->status === 500);
}

$seen = [];
$replies = [[422, ['code' => 'validation_error', 'message' => 'bad from']]];
try {
    $c->getEmail('x/y');
    check('error thrown', false);
} catch (DdotMailException $e) {
    check('error carries code and message', $e->status === 422 && $e->errorCode === 'validation_error' && $e->getMessage() === 'bad from');
    check('path id encoded', str_ends_with($seen[0][1], '/v1/emails/x%2Fy'));
}

$seen = [];
$c->getUsage(['from' => '2026-01-01', 'group_by' => 'day']);
check('query string', str_ends_with($seen[0][1], '/v1/usage?from=2026-01-01&group_by=day'));
$c->publishTemplateVersion('t1', 2);
check('template publish path', str_ends_with($seen[1][1], '/v1/templates/t1/versions/2/publish'));
check('empty body encodes as object', $seen[1][3] === '{}' || $seen[1][3] === null);

// Real HTTP through PHP's default transport against the built-in server.
$port = random_int(20000, 40000);
$router = tempnam(sys_get_temp_dir(), 'router') . '.php';
file_put_contents($router, '<?php header("content-type: application/json"); echo json_encode(["data" => ["path" => $_SERVER["REQUEST_URI"], "auth" => $_SERVER["HTTP_AUTHORIZATION"] ?? ""]]);');
$proc = proc_open(['php', '-S', "127.0.0.1:$port", $router], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
usleep(500000);
try {
    $live = new Client('ddm_live', "http://127.0.0.1:$port");
    $out = $live->whoami();
    check('default transport works over real HTTP', $out['data']['path'] === '/v1/whoami' && $out['data']['auth'] === 'Bearer ddm_live');
} finally {
    proc_terminate($proc);
    unlink($router);
}

exit($failures === 0 ? 0 : 1);
