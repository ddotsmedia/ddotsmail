"""Generated from docs/openapi.json by scripts/gen-sdks.mjs. Do not edit."""
import uuid

from ._runtime import Runtime


class Operations(Runtime):
    def create_domain(self, body):
        """Add a sending domain"""
        return self._request(
            "POST",
            "/domains",
            body=body,
            retry_safe=False,
        )

    def create_template(self, body):
        """Create a template (version 1, unpublished)"""
        return self._request(
            "POST",
            "/templates",
            body=body,
            retry_safe=False,
        )

    def create_template_version(self, template_id, body):
        """Add a template version"""
        return self._request(
            "POST",
            f"/templates/{self._p(template_id)}/versions",
            body=body,
            retry_safe=False,
        )

    def delete_domain(self, domain_id):
        """Remove a domain"""
        return self._request(
            "DELETE",
            f"/domains/{self._p(domain_id)}",
            retry_safe=True,
        )

    def delete_template(self, template_id):
        """Delete a template"""
        return self._request(
            "DELETE",
            f"/templates/{self._p(template_id)}",
            retry_safe=True,
        )

    def get_domain(self, domain_id):
        """Get a domain with its DNS records"""
        return self._request(
            "GET",
            f"/domains/{self._p(domain_id)}",
            retry_safe=True,
        )

    def get_email(self, message_id):
        """Get an email and its recipients"""
        return self._request(
            "GET",
            f"/emails/{self._p(message_id)}",
            retry_safe=True,
        )

    def get_template(self, template_id):
        """Get a template and its versions"""
        return self._request(
            "GET",
            f"/templates/{self._p(template_id)}",
            retry_safe=True,
        )

    def get_usage(self, *, from_=None, to=None, group_by=None):
        """Usage of this key’s project"""
        query = {"from": from_, "to": to, "group_by": group_by}
        return self._request(
            "GET",
            "/usage",
            query=query,
            retry_safe=True,
        )

    def list_domains(self):
        """List sending domains"""
        return self._request(
            "GET",
            "/domains",
            retry_safe=True,
        )

    def list_email_events(self, message_id):
        """List an email’s delivery events"""
        return self._request(
            "GET",
            f"/emails/{self._p(message_id)}/events",
            retry_safe=True,
        )

    def list_emails(self, *, limit=None, cursor=None):
        """List sent emails, newest first"""
        query = {"limit": limit, "cursor": cursor}
        return self._request(
            "GET",
            "/emails",
            query=query,
            retry_safe=True,
        )

    def list_templates(self):
        """List templates"""
        return self._request(
            "GET",
            "/templates",
            retry_safe=True,
        )

    def publish_template_version(self, template_id, version):
        """Publish a template version"""
        return self._request(
            "POST",
            f"/templates/{self._p(template_id)}/versions/{self._p(version)}/publish",
            retry_safe=True,
        )

    def render_template_version(self, template_id, version, body):
        """Render a template version with variables (preview)"""
        return self._request(
            "POST",
            f"/templates/{self._p(template_id)}/versions/{self._p(version)}/render",
            body=body,
            retry_safe=True,
        )

    def resend_verification(self, id, body):
        """Send a new code for a pending verification"""
        return self._request(
            "POST",
            f"/verifications/{self._p(id)}/resend",
            body=body,
            retry_safe=False,
        )

    def send_email(self, body, *, idempotency_key=None):
        """Send an email (queued; returns 202 with the message id)"""
        headers = {"idempotency-key": idempotency_key or str(uuid.uuid4())}
        return self._request(
            "POST",
            "/emails",
            body=body,
            headers=headers,
            retry_safe=True,
        )

    def start_verification(self, body):
        """Start an email verification (sends a code, and a link if link_url is set)"""
        return self._request(
            "POST",
            "/verifications",
            body=body,
            retry_safe=False,
        )

    def verify_domain(self, domain_id):
        """Check the domain’s DNS now"""
        return self._request(
            "POST",
            f"/domains/{self._p(domain_id)}/verify",
            retry_safe=True,
        )

    def verify_verification(self, body):
        """Check a verification code or token (single use)"""
        return self._request(
            "POST",
            "/verifications/verify",
            body=body,
            retry_safe=False,
        )

    def whoami(self):
        """Describe the calling API key"""
        return self._request(
            "GET",
            "/whoami",
            retry_safe=True,
        )
