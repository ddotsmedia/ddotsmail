<?php
// Generated from docs/openapi.json by scripts/gen-sdks.mjs. Do not edit.
declare(strict_types=1);

namespace DdotMail;

abstract class Operations extends Runtime
{
    /** Add a sending domain */
    public function createDomain(array $body): array
    {
        return $this->request('POST', "/domains", [], $body, [], false);
    }

    /** Create a template (version 1, unpublished) */
    public function createTemplate(array $body): array
    {
        return $this->request('POST', "/templates", [], $body, [], false);
    }

    /** Add a template version */
    public function createTemplateVersion(string|int $templateId, array $body): array
    {
        return $this->request('POST', "/templates/{$this->p($templateId)}/versions", [], $body, [], false);
    }

    /** Remove a domain */
    public function deleteDomain(string|int $domainId): array
    {
        return $this->request('DELETE', "/domains/{$this->p($domainId)}", [], null, [], true);
    }

    /** Delete a template */
    public function deleteTemplate(string|int $templateId): array
    {
        return $this->request('DELETE', "/templates/{$this->p($templateId)}", [], null, [], true);
    }

    /** Get a domain with its DNS records */
    public function getDomain(string|int $domainId): array
    {
        return $this->request('GET', "/domains/{$this->p($domainId)}", [], null, [], true);
    }

    /** Get an email and its recipients */
    public function getEmail(string|int $messageId): array
    {
        return $this->request('GET', "/emails/{$this->p($messageId)}", [], null, [], true);
    }

    /** Get a template and its versions */
    public function getTemplate(string|int $templateId): array
    {
        return $this->request('GET', "/templates/{$this->p($templateId)}", [], null, [], true);
    }

    /** Usage of this key’s project */
    public function getUsage(array $query = []): array
    {
        return $this->request('GET', "/usage", $query, null, [], true);
    }

    /** List sending domains */
    public function listDomains(): array
    {
        return $this->request('GET', "/domains", [], null, [], true);
    }

    /** List an email’s delivery events */
    public function listEmailEvents(string|int $messageId): array
    {
        return $this->request('GET', "/emails/{$this->p($messageId)}/events", [], null, [], true);
    }

    /** List sent emails, newest first */
    public function listEmails(array $query = []): array
    {
        return $this->request('GET', "/emails", $query, null, [], true);
    }

    /** List templates */
    public function listTemplates(): array
    {
        return $this->request('GET', "/templates", [], null, [], true);
    }

    /** Publish a template version */
    public function publishTemplateVersion(string|int $templateId, string|int $version): array
    {
        return $this->request('POST', "/templates/{$this->p($templateId)}/versions/{$this->p($version)}/publish", [], null, [], true);
    }

    /** Render a template version with variables (preview) */
    public function renderTemplateVersion(string|int $templateId, string|int $version, array $body): array
    {
        return $this->request('POST', "/templates/{$this->p($templateId)}/versions/{$this->p($version)}/render", [], $body, [], true);
    }

    /** Send a new code for a pending verification */
    public function resendVerification(string|int $id, array $body): array
    {
        return $this->request('POST', "/verifications/{$this->p($id)}/resend", [], $body, [], false);
    }

    /** Send an email (queued; returns 202 with the message id) */
    public function sendEmail(array $body, ?string $idempotencyKey = null): array
    {
        return $this->request('POST', "/emails", [], $body, ['idempotency-key' => $idempotencyKey ?? self::uuid()], true);
    }

    /** Start an email verification (sends a code, and a link if link_url is set) */
    public function startVerification(array $body): array
    {
        return $this->request('POST', "/verifications", [], $body, [], false);
    }

    /** Check the domain’s DNS now */
    public function verifyDomain(string|int $domainId): array
    {
        return $this->request('POST', "/domains/{$this->p($domainId)}/verify", [], null, [], true);
    }

    /** Check a verification code or token (single use) */
    public function verifyVerification(array $body): array
    {
        return $this->request('POST', "/verifications/verify", [], $body, [], false);
    }

    /** Describe the calling API key */
    public function whoami(): array
    {
        return $this->request('GET', "/whoami", [], null, [], true);
    }
}
