<?php
declare(strict_types=1);

namespace DdotMail;

final class DdotMailException extends \RuntimeException
{
    public function __construct(string $message, public readonly int $status = 0, public readonly string $errorCode = 'error', public readonly mixed $body = null)
    {
        parent::__construct($message);
    }
}

/** HTTP runtime shared by the generated operations. Needs only ext-json and allow_url_fopen (or a custom transport). */
abstract class Runtime
{
    private string $base;
    /** @var callable(string,string,array<string,string>,?string,float):array{0:int,1:array<string,string>,2:string} */
    private $transport;

    public function __construct(private string $apiKey, string $baseUrl = 'https://api.ddotsmail.com', private float $timeout = 30.0, private int $maxRetries = 2, ?callable $transport = null)
    {
        if ($apiKey === '') {
            throw new \InvalidArgumentException('DdotMail: an API key is required');
        }
        $this->base = rtrim($baseUrl, '/') . '/v1';
        $this->transport = $transport ?? [self::class, 'defaultTransport'];
    }

    /** @return array{0:int,1:array<string,string>,2:string} */
    public static function defaultTransport(string $method, string $url, array $headers, ?string $body, float $timeout): array
    {
        $lines = [];
        foreach ($headers as $k => $v) {
            $lines[] = "$k: $v";
        }
        $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $lines), 'content' => $body ?? '', 'timeout' => $timeout, 'ignore_errors' => true]]);
        $raw = @file_get_contents($url, false, $ctx);
        if ($raw === false || !isset($http_response_header)) {
            throw new \RuntimeException('network error');
        }
        $status = 0;
        $out = [];
        foreach ($http_response_header as $line) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) {
                $status = (int) $m[1];
            } elseif (str_contains($line, ':')) {
                [$k, $v] = explode(':', $line, 2);
                $out[strtolower(trim($k))] = trim($v);
            }
        }
        return [$status, $out, $raw];
    }

    protected function p(string|int $value): string
    {
        return rawurlencode((string) $value);
    }

    protected static function uuid(): string
    {
        $b = random_bytes(16);
        $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
        $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
    }

    /**
     * @param array<string,mixed> $query
     * @param array<string,string> $headers
     * @return array<string,mixed>
     */
    protected function request(string $method, string $path, array $query = [], ?array $body = null, array $headers = [], bool $retrySafe = false): array
    {
        $query = array_filter($query, static fn ($v) => $v !== null);
        $url = $this->base . $path . ($query ? '?' . http_build_query($query) : '');
        $hdrs = ['authorization' => 'Bearer ' . $this->apiKey, 'accept' => 'application/json'] + $headers;
        $data = null;
        if ($body !== null) {
            $data = json_encode($body === [] ? new \stdClass() : $body, JSON_THROW_ON_ERROR);
            $hdrs['content-type'] = 'application/json';
        }
        $attempts = $retrySafe ? $this->maxRetries + 1 : 1;
        for ($i = 1; $i <= $attempts; $i++) {
            try {
                [$status, $rh, $raw] = ($this->transport)($method, $url, $hdrs, $data, $this->timeout);
            } catch (\Throwable) {
                if ($i < $attempts) {
                    usleep((int) (200000 * 2 ** ($i - 1)));
                    continue;
                }
                throw new DdotMailException('network error', 0, 'network_error');
            }
            $parsed = $raw !== '' ? json_decode($raw, true) : [];
            $parsed = is_array($parsed) ? $parsed : [];
            if ($status >= 200 && $status < 300) {
                return $parsed;
            }
            if ($i < $attempts && ($status === 409 || $status === 429 || $status >= 500)) {
                $ra = isset($rh['retry-after']) ? (float) $rh['retry-after'] : 0.0;
                usleep((int) (($ra > 0 ? min($ra, 10.0) : 0.2 * 2 ** ($i - 1)) * 1000000));
                continue;
            }
            throw new DdotMailException((string) ($parsed['message'] ?? $parsed['title'] ?? "HTTP $status"), $status, (string) ($parsed['code'] ?? "http_$status"), $parsed);
        }
        throw new DdotMailException('unreachable', 0, 'error');
    }
}
