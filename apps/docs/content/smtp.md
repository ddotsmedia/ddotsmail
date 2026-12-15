# SMTP

If your application already speaks SMTP, point it at the DdotsMail gateway.

| Setting             | Value                                            |
| ------------------- | ------------------------------------------------ |
| Host                | your gateway host (`smtp.` plus your domain)     |
| Ports               | 587 with STARTTLS, or 465 with implicit TLS      |
| Username / password | an SMTP credential created for an environment    |
| Encryption          | required: login is only offered after TLS starts |

Create a credential on the environment page of the dashboard. The password is shown once. Messages sent over SMTP follow the same rules as the API: verified sender domain, suppressions, limits, and the same message log. Repeated failed logins are throttled.
