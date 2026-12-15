/** Public guides: quickstarts and email-authentication basics. Plain data so pages stay static. */
export type Block =
  | { t: 'p'; text: string }
  | { t: 'h'; text: string }
  | { t: 'code'; name: string; text: string }
  | { t: 'ul'; items: string[] };

export type Guide = {
  slug: string;
  title: string;
  summary: string;
  group: 'Quickstarts' | 'Email basics';
  blocks: (api: string, smtp: string) => Block[];
};

const KEY_NOTE =
  'Create an API key in the dashboard (it is shown once) and keep it in an environment variable, never in source control. Send from an address on a domain you have verified.';

export const GUIDES: Guide[] = [
  {
    slug: 'send-with-curl',
    title: 'Send your first email with curl',
    summary: 'One HTTP request, no SDK needed.',
    group: 'Quickstarts',
    blocks: (api) => [
      { t: 'p', text: KEY_NOTE },
      {
        t: 'code',
        name: 'send.sh',
        text: `curl -X POST ${api}/v1/emails \\
  -H "Authorization: Bearer $DDOTMAIL_KEY" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{
    "from": "Acme <hello@yourdomain.com>",
    "to": ["user@example.com"],
    "subject": "Welcome",
    "html": "<p>Thanks for signing up.</p>",
    "text": "Thanks for signing up."
  }'`,
      },
      {
        t: 'p',
        text: 'The Idempotency-Key header makes retries safe: sending the same key twice returns the first result instead of a second email.',
      },
    ],
  },
  {
    slug: 'nodejs',
    title: 'Send email from Node.js',
    summary: 'Use fetch on Node 18 or newer.',
    group: 'Quickstarts',
    blocks: (api) => [
      { t: 'p', text: KEY_NOTE },
      {
        t: 'code',
        name: 'send.mjs',
        text: `const res = await fetch('${api}/v1/emails', {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${process.env.DDOTMAIL_KEY}\`,
    'Idempotency-Key': crypto.randomUUID(),
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    from: 'Acme <hello@yourdomain.com>',
    to: ['user@example.com'],
    subject: 'Welcome',
    html: '<p>Thanks for signing up.</p>',
  }),
});
if (!res.ok) throw new Error(await res.text());
console.log(await res.json());`,
      },
    ],
  },
  {
    slug: 'python',
    title: 'Send email from Python',
    summary: 'Standard library only, or with requests.',
    group: 'Quickstarts',
    blocks: (api) => [
      { t: 'p', text: KEY_NOTE },
      {
        t: 'code',
        name: 'send.py',
        text: `import os, uuid, requests

r = requests.post(
    "${api}/v1/emails",
    headers={
        "Authorization": f"Bearer {os.environ['DDOTMAIL_KEY']}",
        "Idempotency-Key": str(uuid.uuid4()),
    },
    json={
        "from": "Acme <hello@yourdomain.com>",
        "to": ["user@example.com"],
        "subject": "Welcome",
        "html": "<p>Thanks for signing up.</p>",
    },
    timeout=30,
)
r.raise_for_status()
print(r.json())`,
      },
    ],
  },
  {
    slug: 'php',
    title: 'Send email from PHP',
    summary: 'Plain cURL, works on any PHP 8 host.',
    group: 'Quickstarts',
    blocks: (api) => [
      { t: 'p', text: KEY_NOTE },
      {
        t: 'code',
        name: 'send.php',
        text: `<?php
$ch = curl_init('${api}/v1/emails');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Authorization: Bearer ' . getenv('DDOTMAIL_KEY'),
        'Idempotency-Key: ' . bin2hex(random_bytes(16)),
        'Content-Type: application/json',
    ],
    CURLOPT_POSTFIELDS => json_encode([
        'from' => 'Acme <hello@yourdomain.com>',
        'to' => ['user@example.com'],
        'subject' => 'Welcome',
        'html' => '<p>Thanks for signing up.</p>',
    ]),
]);
echo curl_exec($ch);`,
      },
    ],
  },
  {
    slug: 'smtp',
    title: 'Connect any app over SMTP',
    summary: 'Host, ports and credentials for WordPress, Laravel, Django and more.',
    group: 'Quickstarts',
    blocks: (_api, smtp) => [
      {
        t: 'p',
        text: 'Any software that can send through an SMTP server can send through DdotsMail. Create SMTP credentials for an environment in the dashboard; the password is shown once.',
      },
      {
        t: 'ul',
        items: [
          `Host: ${smtp}`,
          'Port 587 with STARTTLS, or port 465 with TLS',
          'Username and password: the SMTP credential from the dashboard',
          'Authentication is only offered after TLS is established',
          'The From address must be on a domain you have verified',
        ],
      },
      { t: 'h', text: 'Laravel (.env)' },
      {
        t: 'code',
        name: '.env',
        text: `MAIL_MAILER=smtp
MAIL_HOST=${smtp}
MAIL_PORT=587
MAIL_USERNAME=your-smtp-username
MAIL_PASSWORD=your-smtp-password
MAIL_ENCRYPTION=tls
MAIL_FROM_ADDRESS=hello@yourdomain.com`,
      },
      { t: 'h', text: 'Django (settings.py)' },
      {
        t: 'code',
        name: 'settings.py',
        text: `EMAIL_HOST = "${smtp}"
EMAIL_PORT = 587
EMAIL_USE_TLS = True
EMAIL_HOST_USER = "your-smtp-username"
EMAIL_HOST_PASSWORD = "your-smtp-password"
DEFAULT_FROM_EMAIL = "hello@yourdomain.com"`,
      },
      { t: 'h', text: 'Nodemailer' },
      {
        t: 'code',
        name: 'mail.js',
        text: `const transport = nodemailer.createTransport({
  host: '${smtp}',
  port: 587,
  secure: false, // STARTTLS; use port 465 with secure: true for TLS
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});`,
      },
      {
        t: 'p',
        text: 'WordPress: use any SMTP plugin and enter the same host, port, encryption and credentials.',
      },
    ],
  },
  {
    slug: 'email-authentication',
    title: 'SPF, DKIM and DMARC explained',
    summary: 'What each record does and how to set them up for your domain.',
    group: 'Email basics',
    blocks: () => [
      {
        t: 'p',
        text: 'Mailbox providers check whether a message really comes from the domain in its From address. Three DNS records do that work. When you add a domain in DdotsMail, the dashboard shows the exact records to publish.',
      },
      { t: 'h', text: 'SPF' },
      {
        t: 'p',
        text: 'A TXT record that lists the servers allowed to send for your domain. A domain may have only one SPF record, so merge entries rather than adding a second record.',
      },
      { t: 'h', text: 'DKIM' },
      {
        t: 'p',
        text: 'Each message is signed with a private key. You publish the matching public key in DNS so receivers can check the signature and know the message was not changed in transit.',
      },
      { t: 'h', text: 'DMARC' },
      {
        t: 'p',
        text: 'A TXT record at _dmarc.yourdomain.com that tells receivers what to do when SPF and DKIM do not line up with the From domain, and where to send reports. A cautious start is a monitoring policy:',
      },
      { t: 'code', name: '_dmarc TXT', text: 'v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.com' },
      {
        t: 'p',
        text: 'Once reports show only legitimate mail passing, tighten the policy to quarantine and then reject.',
      },
    ],
  },
  {
    slug: 'deliverability-basics',
    title: 'Deliverability basics for transactional email',
    summary: 'Habits that keep your mail out of the spam folder.',
    group: 'Email basics',
    blocks: () => [
      {
        t: 'ul',
        items: [
          'Send only to people who asked for the message: sign-ups, resets, receipts and notifications. DdotsMail is not for bulk mail to lists collected without consent.',
          'Authenticate your domain with SPF, DKIM and DMARC before sending.',
          'Use a real, monitored Reply-To or From address so people can answer.',
          'Always include a plain-text part alongside HTML.',
          'Remove addresses that bounce. DdotsMail adds hard bounces and complaints to your suppression list automatically.',
          'Ramp up gradually on a new domain instead of sending a large volume on day one.',
          'Keep subjects honest and avoid link shorteners and mismatched link domains.',
          'Watch your message logs and webhooks for bounces and complaints, and fix the cause quickly.',
        ],
      },
      {
        t: 'p',
        text: 'No sender can promise inbox placement, because the final decision belongs to each mailbox provider. These habits improve your odds and protect your reputation.',
      },
    ],
  },
];

export const guideBySlug = (slug: string) => GUIDES.find((g) => g.slug === slug);
